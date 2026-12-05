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
    iiextmetadatafilter: 'Artist|LicenseShortName',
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
