// Free, key-less data from Wikipedia, Wikimedia Commons and Wikidata.
// Responses are cached, and at most three requests run at once (Wikimedia etiquette).

const WIKI = 'https://en.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';
const cache = new Map();
const queue = [];
let active = 0;

function slot() {
  if (active < 3) { active++; return Promise.resolve(); }
  return new Promise(resolve => queue.push(resolve));
}
function done() {
  const next = queue.shift();
  if (next) next(); else active--;
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function getJSON(url) {
  if (!cache.has(url)) {
    const request = (async () => {
      await slot();
      try {
        for (let attempt = 0; ; attempt++) {
          const abort = new AbortController();
          const timer = setTimeout(() => abort.abort(), 15000);
          try {
            const r = await fetch(url, { signal: abort.signal });
            if (r.ok) return await r.json();
            if (attempt || (r.status !== 429 && r.status !== 503)) throw new Error(`${r.status} ${url}`);
            await wait(Math.min(10, Number(r.headers.get('retry-after')) || 5) * 1000);
          } finally {
            clearTimeout(timer);
          }
        }
      } finally {
        done();
      }
    })();
    cache.set(url, request);
    request.catch(() => cache.delete(url));     // failures can be retried
  }
  return cache.get(url);
}

const api = (base, params) => getJSON(`${base}?${new URLSearchParams({
  action: 'query', format: 'json', formatversion: '2', origin: '*', ...params,
})}`);

const PAGE = {
  prop: 'extracts|pageimages|coordinates|info|pageprops',
  exintro: '1', explaintext: '1', exlimit: 'max', colimit: 'max',
  piprop: 'thumbnail|name', pithumbsize: '960', pilimit: 'max', inprop: 'url',
};

function toArticle(p) {
  return {
    title: p.title,
    text: (p.extract || '').split(/\n+/).map(s => s.trim()).filter(Boolean),
    url: p.fullurl,
    image: p.thumbnail?.source || null,
    imagePage: p.pageimage ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(p.pageimage)}` : null,
    lat: p.coordinates?.[0]?.lat ?? null,
    lon: p.coordinates?.[0]?.lon ?? null,
    qid: p.pageprops?.wikibase_item || null,
  };
}
const usable = p => !p.missing && p.extract && p.pageprops?.disambiguation === undefined;

// First of the given titles that exists, or null.
export async function article(titles) {
  for (const title of [...new Set(titles)]) {
    const json = await api(WIKI, { ...PAGE, titles: title, redirects: '1' });
    const page = json.query?.pages?.[0];
    if (page && usable(page)) return toArticle(page);
  }
  return null;
}

export async function search(query, limit = 10) {
  const json = await api(WIKI, { ...PAGE, generator: 'search', gsrsearch: query, gsrlimit: String(limit) });
  return (json.query?.pages || []).sort((a, b) => a.index - b.index).filter(usable).map(toArticle);
}

const textOf = html => new DOMParser().parseFromString(html || '', 'text/html').body.textContent.trim();

export async function photos(query, limit = 16) {
  const json = await api(COMMONS, {
    generator: 'search', gsrsearch: `${query} filetype:bitmap`, gsrnamespace: '6', gsrlimit: String(limit),
    prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '500',
    iiextmetadatafilter: 'Artist|LicenseShortName|ImageDescription|Categories',
  });
  return (json.query?.pages || [])
    .sort((a, b) => a.index - b.index)
    .map(p => ({ p, i: p.imageinfo?.[0] }))
    // JPEG only: leaves out most maps, flags and diagrams.
    .filter(({ i }) => i && i.mime === 'image/jpeg' && i.width >= 1000)
    .map(({ p, i }) => ({
      title: p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
      thumb: i.thumburl,
      large: i.width > 1280 ? i.thumburl.replace(/\/\d+px-/, '/1280px-') : i.url,
      wide: i.width >= i.height * 1.2,
      page: i.descriptionurl,
      author: textOf(i.extmetadata?.Artist?.value) || 'Unknown author',
      license: textOf(i.extmetadata?.LicenseShortName?.value) || 'See file page',
      about: `${p.title} ${textOf(i.extmetadata?.ImageDescription?.value)} ${i.extmetadata?.Categories?.value || ''}`,
    }));
}

async function sparql(query) {
  const json = await getJSON(`${SPARQL}?${new URLSearchParams({ format: 'json', query })}`);
  return json.results.bindings;
}

export async function population(cca3) {
  if (!/^[A-Z]{3}$/.test(cca3 || '')) return null;
  const rows = await sparql(`SELECT ?p WHERE { ?c wdt:P298 "${cca3}"; wdt:P1082 ?p. } ORDER BY DESC(?p) LIMIT 1`);
  return rows[0] ? Number(rows[0].p.value) : null;
}

// UNESCO World Heritage Sites that have an English Wikipedia article.
export async function heritage(cca3) {
  if (!/^[A-Z]{3}$/.test(cca3 || '')) return [];
  const rows = await sparql(`SELECT ?title ?coord WHERE {
    ?c wdt:P298 "${cca3}".
    ?site wdt:P1435 wd:Q9259; wdt:P17 ?c; wdt:P625 ?coord.
    ?a schema:about ?site; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title.
  } LIMIT 100`);
  const seen = new Map();
  for (const row of rows) {
    const point = /Point\((\S+) (\S+)\)/.exec(row.coord.value);
    if (point) seen.set(row.title.value, { name: row.title.value, lon: Number(point[1]), lat: Number(point[2]) });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Several searches merged in turn, without duplicates. `words` keeps results on topic.
export async function photoSet(queries, words, max = 36) {
  const results = await Promise.allSettled(queries.map(q => photos(q, 20)));
  const lists = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!lists.length) throw results[0].reason;
  const seen = new Map();
  for (let i = 0; i < 20; i++) {
    for (const list of lists) if (list[i] && !seen.has(list[i].page)) seen.set(list[i].page, list[i]);
  }
  const all = [...seen.values()];
  const relevant = all.filter(p => words.some(w => p.about.toLowerCase().includes(w.toLowerCase())));
  return (relevant.length ? relevant : all).slice(0, max);
}

// Whole article as plain text, for the Geography and History parts of a place page.
export async function fullText(title) {
  const json = await api(WIKI, { prop: 'extracts', explaintext: '1', titles: title, redirects: '1' });
  return json.query?.pages?.[0]?.extract || '';
}

// Summaries and pictures for up to 20 titles in a single request.
export async function summaries(titles) {
  if (!titles.length) return [];
  const json = await api(WIKI, { ...PAGE, titles: titles.slice(0, 20).join('|') });
  return (json.query?.pages || []).filter(usable).map(toArticle);
}

const isQid = id => /^Q\d+$/.test(id || '');
const point = value => {
  const m = /Point\((\S+) (\S+)\)/.exec(value || '');
  return m ? { lon: Number(m[1]), lat: Number(m[2]) } : { lon: null, lat: null };
};

const TYPES = {
  // mountain, volcano, stratovolcano, waterfall, lake, national park, glacier, cave, canyon, desert, island
  nature: ['Q8502', 'Q8072', 'Q169358', 'Q34038', 'Q23397', 'Q46169', 'Q35666', 'Q35509', 'Q150784', 'Q8514', 'Q23442'],
  // castle, museum, art museum, monument, temple, cathedral, mosque, palace, archaeological site, tower, bridge, attraction
  landmarks: ['Q23413', 'Q33506', 'Q207694', 'Q4989906', 'Q44539', 'Q2977', 'Q32815', 'Q16560', 'Q839954', 'Q12518', 'Q12280', 'Q570116'],
};

// Well-known places of one kind in a country, most widely covered first.
export async function famous(qid, kind) {
  if (!isQid(qid)) return [];
  const found = await api('https://www.wikidata.org/w/api.php', {
    list: 'search', srlimit: '50', srsort: 'incoming_links_desc', srprop: '',
    srsearch: `haswbstatement:P17=${qid} haswbstatement:${TYPES[kind].map(t => `P31=${t}`).join('|')}`,
  });
  const ids = (found.query?.search || []).map(r => r.title).filter(isQid);
  if (!ids.length) return [];
  const rows = await sparql(`SELECT ?title ?coord ?links WHERE {
    VALUES ?item { ${ids.map(id => `wd:${id}`).join(' ')} }
    ?item wikibase:sitelinks ?links.
    ?a schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title.
    OPTIONAL { ?item wdt:P625 ?coord. }
  }`);
  const seen = new Map();
  for (const row of rows.sort((a, b) => Number(b.links.value) - Number(a.links.value))) {
    if (!seen.has(row.title.value)) seen.set(row.title.value, { name: row.title.value, ...point(row.coord?.value) });
  }
  return [...seen.values()].slice(0, 18);
}

// Backup city list, used only if the Natural Earth file cannot be downloaded.
export async function wikidataCities(qid) {
  if (!isQid(qid)) return [];
  const rows = await sparql(`SELECT ?title ?coord (MAX(?p) AS ?pop) WHERE {
    VALUES ?class { wd:Q515 wd:Q1549591 wd:Q1637706 wd:Q5119 wd:Q3957 }
    ?city wdt:P31 ?class; wdt:P17 wd:${qid}; wdt:P625 ?coord.
    ?a schema:about ?city; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title.
    OPTIONAL { ?city wdt:P1082 ?p. }
  } GROUP BY ?title ?coord ORDER BY DESC(?pop) LIMIT 150`);
  return rows.map(r => ({ name: r.title.value, region: '', capital: false, population: Number(r.pop?.value || 0), ...point(r.coord.value) }));
}

// Author and licence for a Commons file page URL; null if the file is not a Commons photo.
export async function fileInfo(pageUrl) {
  const name = decodeURIComponent((pageUrl || '').split('/File:')[1] || '');
  if (!/\.jpe?g$/i.test(name)) return null;      // skips maps, diagrams and montage graphics
  const json = await api(COMMONS, {
    titles: `File:${name}`, prop: 'imageinfo', iiprop: 'url|extmetadata',
    iiextmetadatafilter: 'Artist|LicenseShortName',
  });
  const info = json.query?.pages?.[0]?.imageinfo?.[0];
  return info ? {
    author: textOf(info.extmetadata?.Artist?.value) || 'Unknown author',
    license: textOf(info.extmetadata?.LicenseShortName?.value) || 'See file page',
    page: info.descriptionurl,
  } : null;
}
