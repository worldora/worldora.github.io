// Pure country maths and wording: no DOM, no network.
import { FOV, MIN_DIST, clamp, wrapLon, toVector, toLatLon, contains, distanceKm } from './geo.js';

const RAD = Math.PI / 180;

const polygonsOf = geometry => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

function angle(a, b) {
  const u = toVector(a.lat, a.lon), v = toVector(b.lat, b.lon);
  return Math.acos(clamp(u[0] * v[0] + u[1] * v[1] + u[2] * v[2], -1, 1)) / RAD;
}

// Bounding box that copes with shapes crossing the date line.
function bounds(rings) {
  const ref = rings[0][0][0];
  let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
  for (const ring of rings) for (const [lon, lat] of ring) {
    const x = ref + wrapLon(lon - ref);
    w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  const center = { lat: (s + n) / 2, lon: wrapLon((w + e) / 2) };
  let radius = 0;
  for (const ring of rings) for (const [lon, lat] of ring) radius = Math.max(radius, angle(center, { lat, lon }));
  return { center, radius, south: s, north: n };
}

// The part of a country worth framing: its main landmass and nearby islands,
// or the clicked piece when that is somewhere far away (Hawaii, French Guiana).
export function framing(geometry, lat, lon) {
  const parts = polygonsOf(geometry).map(rings => {
    const b = bounds([rings[0]]);
    return { rings, ...b, size: (b.north - b.south) * b.radius };
  });
  const main = parts.reduce((a, b) => b.size > a.size ? b : a);
  const cluster = parts.filter(p => p === main || angle(p.center, main.center) < main.radius + 10);
  const clicked = parts.find(p => contains({ type: 'Polygon', coordinates: p.rings }, lat, lon));
  const chosen = clicked && !cluster.includes(clicked) ? [clicked] : cluster;
  return bounds(chosen.map(p => p.rings[0]));
}

// Camera distance that fits an angular radius into the visible part of the screen.
export function fitDistance(radius, availWidth, availHeight, height, home) {
  const r = clamp(radius, 0.5, 70) * RAD;
  const t = Math.tan(FOV * RAD / 2) * Math.min(availWidth, availHeight) / height;
  return clamp(Math.cos(r) + 1.15 * Math.sin(r) / t, MIN_DIST, home);
}

export function outlines(geometry) {
  return polygonsOf(geometry).flat();
}

// Wikipedia titles that differ from the short country name.
const TITLES = {
  GEO: 'Georgia (country)', IRL: 'Republic of Ireland', COD: 'Democratic Republic of the Congo',
  COG: 'Republic of the Congo', FSM: 'Federated States of Micronesia', MKD: 'North Macedonia',
  MAF: 'Collectivity of Saint Martin', SGS: 'South Georgia and the South Sandwich Islands',
};
const PHOTO_TERMS = { GEO: 'Georgia Caucasus', TCD: 'Chad Africa', JOR: 'Jordan Petra Amman', TUR: 'Turkey Türkiye' };

export const wikiTitle = c => TITLES[c.cca3] || c.name;
export const photoTerm = c => PHOTO_TERMS[c.cca3] || wikiTitle(c);
const plainName = c => wikiTitle(c).replace(/ \(country\)$/, '');
export const titleVariants = (prefix, c) =>
  [`${prefix} ${plainName(c)}`, `${prefix} the ${plainName(c)}`, `${prefix} ${wikiTitle(c)}`];

// feature: a world-atlas country; list: the world-countries dataset (may be null).
export function describe(feature, list) {
  const mapName = feature.properties.name;
  const m = list?.find(c => feature.id && c.ccn3 === String(feature.id)) ||
    list?.find(c => c.name.common === mapName);
  if (!m) return { name: mapName, cca3: null, meta: null };
  return { name: m.name.common, cca3: m.cca3, meta: m };
}

export const number = n => Math.round(n).toLocaleString('en-AU');
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 >> 3) ^ 1 && n % 10] || 'th');
const list = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export function quickFacts({ meta }) {
  if (!meta) return [];
  const idd = meta.idd?.root ? meta.idd.root + (meta.idd.suffixes?.length === 1 ? meta.idd.suffixes[0] : '') : '';
  return [
    ['Capital', list(meta.capital || [])],
    ['Area', meta.area > 0 ? `${number(meta.area)} km²` : ''],
    ['Region', meta.subregion || meta.region],
    ['Languages', list(Object.values(meta.languages || {}).slice(0, 5))],
    ['Currency', list(Object.values(meta.currencies || {}).map(c => c.name))],
    ['Calling code', idd],
    ['Web domain', meta.tld?.[0]],
  ].filter(([, value]) => value);
}

// Every statement here is calculated from the datasets, so none of it is invented.
export function discoveries(country, all, frame, population) {
  const m = country.meta, out = [];
  if (m && m.area > 0 && m.independent) {
    const ranked = all.filter(c => c.independent).sort((a, b) => b.area - a.area);
    const rank = ranked.findIndex(c => c.cca3 === m.cca3) + 1;
    out.push(`By area it ranks ${rank === 1 ? 'first' : ordinal(rank)} of ${ranked.length} independent states in this dataset.`);
  }
  if (m) {
    const n = m.borders?.length || 0;
    if (n) out.push(`It shares land borders with ${n} ${n === 1 ? 'neighbour' : 'neighbours'}.`);
    else out.push('It has no land borders with any other country.');
    if (m.landlocked) out.push('It is landlocked, with no ocean coastline.');
  }
  if (frame) {
    const km = distanceKm(frame.south, 0, frame.north, 0);
    if (km > 100) out.push(`The area framed on the globe stretches about ${number(km)} km from south to north.`);
    if (frame.south < 0 && frame.north > 0) out.push('The Equator passes through its latitude range.');
    const c = frame.center;
    out.push(`Directly through the Earth from its centre lies a point near ${Math.abs(c.lat).toFixed(0)}° ${c.lat >= 0 ? 'S' : 'N'}, ${Math.abs(wrapLon(c.lon + 180)).toFixed(0)}° ${wrapLon(c.lon + 180) >= 0 ? 'E' : 'W'}.`);
  }
  if (population && m?.area > 0) {
    const d = population / m.area;
    out.push(`On average there are about ${d < 10 ? d.toFixed(1) : number(d)} people per square kilometre.`);
  }
  return out;
}

// Largest towns inside the country, capital first.
export function citiesOf(country, feature, places) {
  const capitals = country.meta?.capital || [];
  return (places || [])
    .filter(f => {
      const [lon, lat] = f.geometry.coordinates;
      return (country.cca3 && f.properties.adm0_a3 === country.cca3) || contains(feature.geometry, lat, lon);
    })
    .map(f => ({
      name: f.properties.name,
      region: f.properties.adm1name || '',
      population: f.properties.pop_max || 0,
      capital: capitals.includes(f.properties.name),
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
    }))
    .sort((a, b) => (b.capital - a.capital) || (b.population - a.population));
}

// Lower case without accents, so "sao" finds "São Paulo".
export const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Splits a plain-text Wikipedia article ("== Heading ==" lines) into its main sections.
export function splitSections(text) {
  const out = { lead: [] };
  let key = 'lead';
  for (const line of (text || '').split('\n').map(s => s.trim()).filter(Boolean)) {
    const heading = /^(=+)\s*(.*?)\s*=+$/.exec(line);
    if (!heading) out[key]?.push(line);
    else if (heading[1].length === 2) {
      key = heading[2].toLowerCase();
      out[key] = [];
    }
  }
  return out;
}

export function findSection(sections, pattern) {
  const key = Object.keys(sections).find(k => pattern.test(k) && sections[k].length);
  return key ? sections[key] : [];
}
