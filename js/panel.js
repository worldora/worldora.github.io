// The glass side panel: country overview, expandable sections, city and landmark pages.
import * as wiki from './wiki.js';
import { formatCoords, distanceKm } from './geo.js';
import {
  quickFacts, discoveries, citiesOf, wikiTitle, photoTerm, titleVariants, number,
  fold, splitSections, findSection,
} from './country.js';

const $ = id => document.getElementById(id);

// All remote text goes in through textContent, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}
const link = (href, text, className = '') =>
  el('a', { href, textContent: text, className, target: '_blank', rel: 'noopener noreferrer' });

// Shows a spinner, then the result, or an error with a retry button.
function fill(box, work, render) {
  box.replaceChildren(el('p', { className: 'loading', textContent: 'Loading…' }));
  work().then(result => {
    const nodes = [render(result)].flat().filter(Boolean);
    box.replaceChildren(...(nodes.length ? nodes : [el('p', { className: 'muted', textContent: 'Nothing was found for this yet.' })]));
  }).catch(error => {
    console.warn(error);
    box.replaceChildren(
      el('p', { className: 'muted', textContent: 'This could not load. Check your connection.' }),
      el('button', { type: 'button', className: 'chip', textContent: 'Try again', onclick: () => fill(box, work, render) }),
    );
  });
}

function picture(src, alt, className) {
  const img = el('img', { src, alt, className, loading: 'lazy', decoding: 'async' });
  img.onerror = () => img.remove();
  return img;
}

function prose(article, paragraphs = 3) {
  if (!article) return null;
  return [
    ...article.text.slice(0, paragraphs).map(t => el('p', { textContent: t })),
    el('p', { className: 'source' }, link(article.url, `Read “${article.title}” on Wikipedia`), ' · CC BY-SA 4.0'),
  ];
}

function figure(article) {
  if (!article?.image) return null;
  return el('figure', {}, picture(article.image, article.title, 'wide'),
    article.imagePage && el('figcaption', {}, link(article.imagePage, 'Image credit and licence')));
}

const cards = (articles) => articles.map(a => el('a', { className: 'card', href: a.url, target: '_blank', rel: 'noopener noreferrer' },
  a.image && picture(a.image, '', 'thumb'),
  el('span', {}, el('strong', { textContent: a.title }), el('small', { textContent: a.text[0] || '' }))));

const credit = p => el('figcaption', {}, `${p.title} · ${p.author} · ${p.license} · `, link(p.page, 'source'));

// Thumbnails, 12 at a time.
function gallery(list) {
  if (!list.length) return null;
  const grid = el('div', { className: 'gallery' });
  const more = el('button', { type: 'button', className: 'chip more', textContent: 'Show more photos' });
  const add = () => {
    const from = grid.childElementCount;
    grid.append(...list.slice(from, from + 12).map((photo, i) =>
      el('button', { type: 'button', ariaLabel: `View photo: ${photo.title}`, onclick: () => openPhoto(list, from + i) },
        picture(photo.thumb, photo.title, ''))));
    more.hidden = grid.childElementCount >= list.length;
  };
  more.onclick = add;
  add();
  return [el('p', { className: 'muted', textContent: `${list.length} photo${list.length === 1 ? '' : 's'} from Wikimedia Commons. Tap one to enlarge and see its credit.` }), grid, more];
}

let viewing = { list: [], index: 0 };
function showPhoto(index) {
  const { list } = viewing;
  viewing.index = (index + list.length) % list.length;
  const photo = list[viewing.index];
  const img = el('img', { src: photo.large, alt: photo.title });
  img.onerror = () => { img.onerror = null; img.src = photo.thumb; };
  $('lightbox').querySelector('figure').replaceChildren(img, credit(photo));
  $('lightbox-count').textContent = `${viewing.index + 1} / ${list.length}`;
}
function openPhoto(list, index) {
  viewing = { list, index };
  showPhoto(index);
  $('lightbox').showModal();
}

function accordion(title, build, open = false) {
  const body = el('div', { className: 'body' });
  const details = el('details', {}, el('summary', { textContent: title }), body);
  let built = false;
  const start = () => { if (!built) { built = true; build(body); } };
  details.addEventListener('toggle', () => { if (details.open) start(); });
  if (open) { details.open = true; start(); }
  return details;
}

// A box inside a section that loads on its own.
function part(work, render) {
  const box = el('div', { className: 'part' });
  fill(box, work, render);
  return box;
}

// actions: { back(), place(point), country(cca3), places(): Promise<features|null> }
export function createPanel(actions) {
  const panel = $('panel'), scroll = $('panel-scroll');
  const countryView = $('country-view'), placeView = $('place-view');
  let country = null;
  let savedScroll = 0;

  $('lightbox-close').onclick = () => $('lightbox').close();
  $('lightbox-prev').onclick = () => showPhoto(viewing.index - 1);
  $('lightbox-next').onclick = () => showPhoto(viewing.index + 1);
  $('lightbox').addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') showPhoto(viewing.index - 1);
    if (e.key === 'ArrowRight') showPhoto(viewing.index + 1);
  });
  $('lightbox').addEventListener('click', e => { if (e.target === $('lightbox')) $('lightbox').close(); });
  $('panel-back').onclick = back;
  $('panel-expand').onclick = () => {
    const tall = panel.classList.toggle('tall');
    $('panel-expand').textContent = tall ? 'Show globe' : 'Expand';
  };

  function back() {
    if (placeView.hidden) return actions.back();
    placeView.hidden = true;
    countryView.hidden = false;
    $('panel-back').textContent = '← Back to globe';
    scroll.scrollTop = savedScroll;
    actions.place(null);              // frame the whole country again
  }

  function show(info) {
    country = info;
    const { feature, frame, point, all } = info;
    const title = wikiTitle(info);
    const meta = info.meta;

    const hero = el('div', { className: 'hero' });
    const heroCredit = el('div', { className: 'hero-credit' });
    const intro = el('div', { className: 'intro' });
    const facts = el('dl', { className: 'facts' }, ...quickFacts(info).map(([k, v]) =>
      el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
    const did = el('ul', { className: 'did' });
    const drawFacts = pop => did.replaceChildren(...discoveries(info, all || [], frame, pop).map(t => el('li', { textContent: t })));
    drawFacts(null);
    wiki.population(info.cca3).then(pop => {
      if (!pop) return;
      facts.prepend(el('div', {}, el('dt', { textContent: 'Population' }), el('dd', { textContent: number(pop) })));
      drawFacts(pop);
    }).catch(console.warn);

    // Cinematic photo: a Commons featured picture first, then any wide photo.
    (async () => {
      const term = photoTerm(info);
      let found = (await wiki.photos(`${term} incategory:"Featured pictures on Wikimedia Commons"`).catch(() => [])).filter(p => p.wide);
      if (!found.length) found = (await wiki.photos(`${term} landscape`)).filter(p => p.wide);
      const photo = found[0];
      if (!photo || country !== info) return;
      const img = el('img', { src: photo.large, alt: photo.title });
      img.onload = () => img.classList.add('ready');
      img.onerror = () => { img.onerror = null; img.src = photo.thumb; };
      hero.prepend(img);
      heroCredit.replaceChildren(credit(photo));
    })().catch(console.warn);

    hero.append(el('div', { className: 'hero-title' },
      el('h2', { textContent: info.name }),
      el('p', { textContent: meta?.name.official && meta.name.official !== info.name ? meta.name.official : '' })));

    fill(intro, () => wiki.article([title]), a => prose(a, 2));
    const countryId = async () => (await wiki.article([title]))?.qid;

    // The three things people explore most are open from the start.
    const gallerySection = accordion('Photo gallery', body => body.append(part(
      () => {
        const term = photoTerm(info);
        return wiki.photoSet([
          `${term} incategory:"Featured pictures on Wikimedia Commons"`,
          `${term} landscape incategory:"Quality images"`,
          `${term} city incategory:"Quality images"`,
          `${term} landscape`,
          `${term} architecture`,
        ], [info.name, meta?.demonyms?.eng?.m].filter(Boolean));
      }, gallery)), true);
    const citySection = accordion('Major cities', body => body.append(part(
      async () => {
        const places = await actions.places();
        const local = places ? citiesOf(info, feature, places) : [];
        if (local.length) return { list: local };
        const backup = await wiki.wikidataCities(await countryId());
        if (!backup.length && !places) throw new Error('City list unavailable');
        return { list: backup };
      }, cityList)), true);
    const wonderSection = accordion('Landmarks & natural wonders', body => {
      body.append(el('p', { className: 'muted', textContent: 'Ordered by how many Wikipedia languages cover each place.' }));
      for (const [heading, kind, query] of [
        ['Natural wonders', 'nature', 'national park mountain waterfall'],
        ['Famous landmarks', 'landmarks', 'landmark monument'],
      ]) {
        body.append(el('h4', { textContent: heading }), part(async () => {
          let sites = await countryId().then(id => wiki.famous(id, kind)).catch(error => { console.warn(error); return []; });
          if (!sites.length) {
            sites = (await mentioning(`${query} ${title}`, info)).map(a => ({ name: a.title, lat: a.lat, lon: a.lon }));
          }
          return placeCards(sites);
        }, nodes => nodes));
      }
      body.append(el('h4', { textContent: 'World Heritage Sites' }), part(
        async () => (await wiki.heritage(info.cca3)),
        sites => sites.length && el('div', { className: 'list' }, ...sites.map(s => row(s.name, '', () => openPlace(s, 'landmark'))))));
    }, true);

    const jump = el('nav', { className: 'chips jump', ariaLabel: 'Jump to' },
      ...[['Photos', gallerySection], ['Cities', citySection], ['Landmarks', wonderSection]].map(([label, target]) =>
        el('button', { type: 'button', className: 'chip', textContent: label, onclick: () => {
          target.open = true;
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } })));

    const neighbours = (meta?.borders || []).map(code => all.find(c => c.cca3 === code)).filter(Boolean);

    const sections = el('div', { className: 'sections' },
      gallerySection, citySection, wonderSection,
      accordion('Geography', body => {
        if (neighbours.length) {
          body.append(el('h4', { textContent: 'Neighbours' }), el('div', { className: 'chips' }, ...neighbours.map(n =>
            el('button', { type: 'button', className: 'chip', textContent: n.name.common, onclick: () => actions.country(n.cca3) }))));
        }
        body.append(part(() => wiki.article(titleVariants('Geography of', info)), a => a && [figure(a), ...prose(a)]));
      }),
      accordion('History', body => body.append(
        part(() => wiki.article(titleVariants('History of', info)), a => a && [figure(a), ...prose(a, 4)]))),
      accordion('Science', body => body.append(part(
        async () => {
          const main = await wiki.article([...titleVariants('Science and technology in', info), ...titleVariants('Science in', info)]);
          return { main, more: main ? [] : await mentioning(`science research ${title}`, info) };
        },
        ({ main, more }) => main ? [figure(main), ...prose(main)] : cards(more)))),
      accordion('Mysteries & Discoveries', body => body.append(
        el('p', { className: 'muted', textContent: 'Wikipedia articles found by search. Read each one to see what is established and what is still debated.' }),
        el('h4', { textContent: 'Discoveries' }),
        part(() => mentioning(`archaeological site discovered ${title}`, info), cards),
        el('h4', { textContent: 'Mysteries' }),
        part(() => mentioning(`unsolved mystery ${title}`, info), cards))),
    );

    countryView.replaceChildren(
      hero, heroCredit,
      el('p', { className: 'coords', textContent: `Selected point ${formatCoords(point.lat, point.lon)}` }),
      jump,
      intro,
      facts.childElementCount || info.cca3 ? facts : '',
      el('h3', { textContent: 'Interesting facts' }), did,
      sections,
    );
    countryView.hidden = false;
    placeView.hidden = true;
    $('panel-back').textContent = '← Back to globe';
    panel.setAttribute('aria-label', `About ${info.name}`);
    scroll.scrollTop = 0;
    panel.inert = false;
    panel.classList.add('open');
  }

  const row = (name, note, onclick) => el('button', { type: 'button', className: 'row', onclick },
    el('span', {}, el('strong', { textContent: name }), note && el('small', { textContent: note })),
    el('span', { className: 'chev', textContent: '›', ariaHidden: 'true' }));

  // Search results whose summary actually mentions this country.
  async function mentioning(query, info) {
    const words = [info.name, info.meta?.demonyms?.eng?.m].filter(Boolean).map(w => w.toLowerCase());
    const results = await wiki.search(query, 20);
    return results.filter(a => {
      const text = `${a.title} ${a.text.join(' ')}`.toLowerCase();
      return !/^(list|lists|outline|index) of /i.test(a.title) && words.some(w => text.includes(w));
    }).slice(0, 6);
  }

  // Searchable city list; shows 15 at a time until you type.
  function cityList({ list }) {
    if (!list.length) return null;
    let limit = 15;
    const input = el('input', { type: 'search', className: 'search', placeholder: `Search ${list.length} cities and towns`, ariaLabel: 'Search cities' });
    const results = el('div', { className: 'list' });
    const note = el('p', { className: 'muted' });
    const more = el('button', { type: 'button', className: 'chip more', textContent: 'Show more' });
    const draw = () => {
      const q = fold(input.value.trim());
      const matches = q ? list.filter(c => fold(`${c.name} ${c.region}`).includes(q)) : list;
      results.replaceChildren(...matches.slice(0, limit).map(c => row(c.name,
        [c.capital ? 'Capital' : '', c.region, c.population > 0 ? `pop. ${number(c.population)}` : ''].filter(Boolean).join(' · '),
        () => openPlace(c, 'city'))));
      note.textContent = matches.length ? '' : 'No city matches that search.';
      more.hidden = matches.length <= limit;
    };
    input.oninput = () => { limit = 15; draw(); };
    input.onkeydown = e => {
      // Escape clears the search without closing the whole panel.
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); e.preventDefault(); input.value = ''; draw(); }
    };
    more.onclick = () => { limit += 30; draw(); };
    draw();
    return [input, results, note, more];
  }

  // Picture cards that open a page inside the panel.
  async function placeCards(sites) {
    const shown = sites.slice(0, 18);
    const info = await wiki.summaries(shown.map(s => s.name)).catch(() => []);
    return shown.length && el('div', { className: 'list' }, ...shown.map(s => {
      const a = info.find(x => x.title === s.name);
      return el('button', { type: 'button', className: 'card', onclick: () => openPlace(s, 'landmark') },
        a?.image && picture(a.image, '', 'thumb'),
        el('span', {}, el('strong', { textContent: s.name }), el('small', { textContent: a?.text[0] || '' })));
    }));
  }

  // City names repeat around the world, so a result must be near the right spot.
  async function placeArticle(place, kind, info) {
    const near = a => a && a.lat !== null && distanceKm(place.lat, place.lon, a.lat, a.lon) < 120;
    if (kind === 'landmark') return wiki.article([place.name]);
    for (const name of [place.name, place.region && `${place.name}, ${place.region}`, `${place.name}, ${info.name}`]) {
      const found = name && await wiki.article([name]);
      if (near(found)) return found;
    }
    return (await wiki.search(`${place.name} ${place.region} ${info.name}`, 8)).find(near) || null;
  }

  const paragraphs = list => list.slice(0, 4).map(t => el('p', { textContent: t }));

  function openPlace(place, kind) {
    const info = country;
    if (!info) return;
    if (!countryView.hidden) savedScroll = scroll.scrollTop;
    const about = el('div'), geography = el('div'), history = el('div'), photoBox = el('div');
    const located = Number.isFinite(place.lat) && Number.isFinite(place.lon);
    const coords = el('p', { className: 'coords', textContent: [
      kind === 'city' ? place.region : 'Landmark or natural site', info.name,
      located ? formatCoords(place.lat, place.lon) : '',
    ].filter(Boolean).join(' · ') });
    placeView.replaceChildren(
      el('h2', { textContent: place.name }),
      coords,
      kind === 'city' && place.population > 0 && el('p', { className: 'muted', textContent: `Population about ${number(place.population)} (dataset estimate, may cover the metro area)` }),
      about,
      el('h3', { textContent: 'Photos' }), photoBox,
      el('h3', { textContent: 'Geography' }), geography,
      el('h3', { textContent: 'History' }), history,
      el('button', { type: 'button', className: 'chip more', textContent: `← Back to ${info.name}`, onclick: back }),
    );

    // One lookup shared by every part of the page.
    const lookup = () => placeArticle(place, kind, info);
    const sections = async () => {
      const a = await lookup();
      return { a, s: a ? splitSections(await wiki.fullText(a.title)) : {} };
    };
    const source = a => el('p', { className: 'source' }, link(a.url, `From “${a.title}” on Wikipedia`), ' · CC BY-SA 4.0');

    fill(about, lookup, a => a && [figure(a), ...prose(a, 3)]);
    fill(geography, sections, ({ a, s }) => {
      const text = findSection(s, /geograph|location|setting|topograph|geology|landscape|climate/);
      return text.length && [...paragraphs(text), source(a)];
    });
    fill(history, async () => {
      const { a, s } = await sections();
      const text = findSection(s, /histor|origin|background|construction/);
      if (text.length) return { a, text };
      const separate = a && await wiki.article([`History of ${a.title}`]);
      return { a: separate, text: separate ? separate.text : [] };
    }, ({ a, text }) => text.length && [...paragraphs(text), source(a)]);
    fill(photoBox, async () => {
      const a = await lookup().catch(() => null);
      const name = (a?.title || place.name).split(',')[0];
      return wiki.photoSet(
        [`${name} ${info.name}`, kind === 'city' ? `${name} skyline` : `${name}`],
        [name, place.name], 24);
    }, gallery);

    countryView.hidden = true;
    placeView.hidden = false;
    $('panel-back').textContent = `← Back to ${info.name}`;
    scroll.scrollTop = 0;
    if (located) actions.place(place);
  }

  return {
    show,
    back,
    close() {
      country = null;
      panel.classList.remove('open', 'tall');
      $('panel-expand').textContent = 'Expand';
      panel.inert = true;
      if ($('lightbox').open) $('lightbox').close();
    },
    get isOpen() { return panel.classList.contains('open'); },
  };
}
