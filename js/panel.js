// The glass side panel: country overview, expandable sections, city and landmark pages.
import * as wiki from './wiki.js';
import { formatCoords, distanceKm } from './geo.js';
import { quickFacts, discoveries, citiesOf, wikiTitle, photoTerm, titleVariants, number } from './country.js';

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

function gallery(list) {
  return list.length && el('div', { className: 'gallery' }, ...list.map(photo =>
    el('button', { type: 'button', ariaLabel: `View photo: ${photo.title}`, onclick: () => openPhoto(photo) },
      picture(photo.thumb, photo.title, ''))));
}

function openPhoto(photo) {
  const box = $('lightbox');
  box.querySelector('figure').replaceChildren(el('img', { src: photo.large, alt: photo.title }), credit(photo));
  box.querySelector('img').onerror = e => { e.target.onerror = null; e.target.src = photo.thumb; };
  box.showModal();
}

function accordion(title, build) {
  const body = el('div', { className: 'body' });
  const details = el('details', {}, el('summary', { textContent: title }), body);
  let built = false;
  details.addEventListener('toggle', () => {
    if (details.open && !built) { built = true; build(body); }
  });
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

    const neighbours = (meta?.borders || []).map(code => all.find(c => c.cca3 === code)).filter(Boolean);

    const sections = el('div', { className: 'sections' },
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
      accordion('Cities & Landmarks', body => {
        body.append(el('h4', { textContent: 'Cities' }), part(
          async () => {
            const places = await actions.places();
            if (!places) throw new Error('City list unavailable');
            return citiesOf(info, feature, places);
          },
          cities => cities.length && el('div', { className: 'list' }, ...cities.map(c => row(
            c.name, [c.capital ? 'Capital' : '', c.region].filter(Boolean).join(' · '), () => openPlace(c, 'city'))))));
        body.append(el('h4', { textContent: 'Landmarks' }), part(
          async () => {
            const sites = await wiki.heritage(info.cca3).catch(error => { console.warn(error); return []; });
            if (sites.length) return { note: 'UNESCO World Heritage Sites listed on Wikidata', sites };
            const found = await mentioning(`landmark monument ${title}`, info);
            return { note: 'Found by Wikipedia search', sites: found.map(a => ({ name: a.title, lat: a.lat, lon: a.lon })) };
          },
          ({ note, sites }) => sites.length && [
            el('p', { className: 'muted', textContent: note }),
            el('div', { className: 'list' }, ...sites.map(s => row(s.name, '', () => openPlace(s, 'landmark')))),
          ]));
      }),
      accordion('Photography', body => body.append(
        el('p', { className: 'muted', textContent: 'From Wikimedia Commons. Tap a photo for its author and licence.' }),
        part(() => wiki.photos(`${photoTerm(info)} landscape`, 24), gallery))),
    );

    countryView.replaceChildren(
      hero, heroCredit,
      el('p', { className: 'coords', textContent: `Selected point ${formatCoords(point.lat, point.lon)}` }),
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

  // City names repeat around the world, so a result must be near the right spot.
  async function placeArticle(place, kind, info) {
    const near = a => a && a.lat !== null && distanceKm(place.lat, place.lon, a.lat, a.lon) < 120;
    const exact = await wiki.article([place.name]);
    if (kind === 'landmark') return exact;
    if (near(exact)) return exact;
    const found = await wiki.search(`${place.name} ${place.region} ${info.name}`, 8);
    return found.find(near) || null;
  }

  function openPlace(place, kind) {
    const info = country;
    savedScroll = scroll.scrollTop;
    const body = el('div', { className: 'place-body' });
    const photoBox = el('div');
    const located = Number.isFinite(place.lat) && Number.isFinite(place.lon);
    placeView.replaceChildren(
      el('h2', { textContent: place.name }),
      el('p', { className: 'coords', textContent: [
        kind === 'city' ? place.region : 'Landmark', info.name,
        located ? formatCoords(place.lat, place.lon) : '',
      ].filter(Boolean).join(' · ') }),
      kind === 'city' && place.population > 0 && el('p', { className: 'muted', textContent: `Population about ${number(place.population)} (Natural Earth estimate, may cover the metro area)` }),
      body,
      el('h3', { textContent: 'Photos' }), photoBox,
    );
    fill(body, () => placeArticle(place, kind, info), a => a && [figure(a), ...prose(a, 4)]);
    fill(photoBox, () => wiki.photos(`${place.name} ${kind === 'city' ? info.name : ''}`, 12), gallery);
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
