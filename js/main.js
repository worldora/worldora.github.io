// Interaction: dragging, zooming, clicking, flying and the on-screen controls.
import { feature, mesh } from 'topojson-client';
import { createScene } from './scene.js';
import {
  MIN_DIST, MAX_LAT, clamp, wrapLon, homeDistance, pick, project,
  degreesPerPixel, identify, formatCoords, contains,
} from './geo.js';
import { describe, framing, fitDistance, outlines } from './country.js';
import { createPanel } from './panel.js';
import { createGame } from './game.js';
import { getJSON as getCached } from './wiki.js';

// Two hosts for the same Natural Earth files, so one failing does not remove cities.
const NE = [
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/',
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/',
];
const DATA = {
  world: 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json',
  places: NE.map(host => host + 'ne_10m_populated_places_simple.geojson'),
  seas: NE.map(host => host + 'ne_10m_geography_marine_polys.geojson'),
  countries: 'https://cdn.jsdelivr.net/npm/world-countries@5.1.0/countries.json',
};
const START = { lat: 15, lon: 20 };

window.worldoraStarted = true;
const $ = id => document.getElementById(id);
const canvas = $('globe');

let width = window.innerWidth, height = window.innerHeight;
let home = homeDistance(width, height);
const view = { ...START, dist: home };
let selected = null;       // { lat, lon } of the marker
let flight = null;         // active animation
let frame = 0;
let scene;
const shift = { x: 0, y: 0 };   // how far the globe is moved aside for the panel
let current = null;             // country shown in the panel: { feature, point, frame }
let previousView = null;        // where "Back to globe" returns to
let game = null;                // the guessing game
let answer = null;              // the real location, shown after a guess

function fail(message) {
  $('loader').hidden = false;
  $('loader').classList.add('failed');
  $('loader-text').textContent = message;
}

try {
  scene = createScene(canvas, requestRender);
} catch (error) {
  fail('This browser could not start 3D graphics (WebGL). Try updating it or enabling hardware acceleration.');
  throw error;
}

// Frames are drawn only when something changes: the Earth stays still and saves battery.
function requestRender() {
  if (!frame) frame = requestAnimationFrame(draw);
}

function draw(now) {
  frame = 0;
  if (flight) stepFlight(now);
  scene.render(view, home, shift, width, height);
  placeMarker();
  $('zoom-in').disabled = view.dist <= MIN_DIST + 0.001;
  $('zoom-out').disabled = view.dist >= maxDist() - 0.001;
  if (flight) requestRender();
}

const maxDist = () => home * 1.5;

function placeMarker() {
  for (const [marker, point] of [[$('marker'), selected], [$('answer'), answer]]) {
    if (!point) { marker.hidden = true; continue; }
    const p = project(point.lat, point.lon, width, height, view);
    marker.hidden = !p.visible;
    marker.style.transform = `translate(${p.x - shift.x}px, ${p.y - shift.y}px)`;
  }
}

// ---------- Camera movement ----------
function flyTo(target, duration = 1300) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) duration = 0;
  const from = { ...view };
  flight = {
    from,
    dLat: clamp(target.lat, -MAX_LAT, MAX_LAT) - from.lat,
    dLon: wrapLon(target.lon - from.lon),   // always the short way round
    dDist: target.dist - from.dist,
    shiftFrom: { ...shift },
    shiftTo: panelShift(),
    start: performance.now(),
    duration,
  };
  requestRender();
}

function stepFlight(now) {
  const { from, dLat, dLon, dDist, shiftFrom, shiftTo, start, duration } = flight;
  const t = duration ? clamp((now - start) / duration, 0, 1) : 1;
  const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  view.lat = from.lat + dLat * e;
  view.lon = wrapLon(from.lon + dLon * e);
  view.dist = from.dist + dDist * e;
  shift.x = shiftFrom.x + (shiftTo.x - shiftFrom.x) * e;
  shift.y = shiftFrom.y + (shiftTo.y - shiftFrom.y) * e;
  if (t === 1) flight = null;
}

function rotate(dx, dy) {
  settleShift();
  const k = degreesPerPixel(view.dist, height);
  view.lon = wrapLon(view.lon - dx * k);
  view.lat = clamp(view.lat + dy * k, -MAX_LAT, MAX_LAT);
  requestRender();
}

// Zoom on altitude (distance above the surface) so steps feel even near and far.
function zoom(factor) {
  flight = null;
  settleShift();
  view.dist = clamp(1 + (view.dist - 1) * factor, MIN_DIST, maxDist());
  requestRender();
}

// ---------- Selecting a place ----------
const data = { countries: null, places: null, seas: null };
const pending = {};

const getJSON = url => fetch(url, { signal: AbortSignal.timeout?.(45000) }).then(r => {
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
});

const worldRequest = getJSON(DATA.world).then(topology => {
  const countries = topology.objects.countries;
  data.countries = feature(topology, countries).features;
  scene.setBorders(mesh(topology, countries).coordinates);
}).catch(error => {
  console.warn(error);
  toast('Borders and place names could not load. Refresh to try again.');
});

// Town and sea names are larger files, so they are fetched after the first view.
// Each loads on its own: the city list never waits for the sea names.
function loadFile(key) {
  pending[key] ||= (async () => {
    for (const url of DATA[key]) {
      try {
        data[key] = (await getJSON(url)).features;
        return data[key];
      } catch (error) {
        console.warn(error);
      }
    }
    delete pending[key];          // allow a retry
    return null;
  })();
  return pending[key];
}
const loadDetail = () => Promise.all([loadFile('places'), loadFile('seas')]);

let selection = 0;
async function select(point) {
  if (game?.active) return game.press(point);
  const id = ++selection;
  selected = point;
  showLocation('Identifying…', formatCoords(point.lat, point.lon));
  await worldRequest;
  if (id !== selection) return;          // a newer click or a reset replaced this one
  const country = data.countries?.find(f => contains(f.geometry, point.lat, point.lon));

  if (country) {
    await openCountry(country, point, id);
  } else {
    closePanel();
    flyTo({ ...point, dist: Math.min(view.dist, Math.max(MIN_DIST, 1 + (home - 1) * 0.28)) });
  }
  await loadDetail();
  if (id !== selection) return;
  const place = identify(point.lat, point.lon, data);
  showLocation(place.title, place.detail);
}

function showLocation(title, detail) {
  $('location-name').textContent = title;
  $('location-detail').textContent = detail;
  $('location').hidden = false;
  hideHint();
}

function clearSelection() {
  selection++;
  selected = null;
  $('location').hidden = true;
  closePanel();
  requestRender();
}

// ---------- Country panel ----------
let countryList = null;
const loadCountryList = () => getCached(DATA.countries)
  .then(list => { countryList = list; })
  .catch(console.warn);        // the panel still works, with fewer facts

// Screen space the panel covers. Must match the layout in css/panel.css.
function panelInsets() {
  if (width <= 700 && height > width) return { right: 0, bottom: height * 0.62 };
  const w = height <= 460 && width > height ? width * 0.55 : clamp(width * 0.36, 360, 480);
  return { right: Math.min(w, width), bottom: 0 };
}
// Screen space the game card covers. Must match css/game.css.
function gameInsets() {
  if (width <= 700 && height > width) return { left: 0, bottom: height * 0.54 };
  const w = height <= 460 && width > height ? width * 0.44 + 8 : 384;
  return { left: w, bottom: 0 };
}
function panelShift() {
  if (game?.active) {
    const { left, bottom } = gameInsets();
    return { x: -left / 2, y: bottom / 2 };
  }
  if (!current) return { x: 0, y: 0 };
  const { right, bottom } = panelInsets();
  return { x: right / 2, y: bottom / 2 };
}
function settleShift() { Object.assign(shift, panelShift()); }

function frameCountry(duration) {
  const { right, bottom } = panelInsets();
  const { center, radius } = current.frame;
  flyTo({ ...center, dist: fitDistance(radius, width - right, height - bottom, height, home) }, duration);
}

async function openCountry(feature, point, id) {
  await loadCountryList();
  if (id !== selection) return;
  previousView ||= { ...view };
  current = { feature, point, frame: framing(feature.geometry, point.lat, point.lon) };
  document.body.classList.add('panel-open');
  scene.setHighlight(outlines(feature.geometry));
  panel.show({ ...describe(feature, countryList), ...current, all: countryList });
  frameCountry();
}

function closePanel() {
  if (!current) return;
  current = null;
  previousView = null;
  document.body.classList.remove('panel-open');
  scene.setHighlight(null);
  panel.close();
  flyTo({ ...view }, 450);        // glide back to the middle of the screen
}

const panel = createPanel({
  back() {
    const target = previousView;
    clearSelection();
    if (target) flyTo(target);
    canvas.focus({ preventScroll: true });
  },
  place(place) {
    if (!current) return;
    selected = place ? { lat: place.lat, lon: place.lon } : current.point;
    if (!place) return frameCountry();
    flyTo({ lat: place.lat, lon: place.lon, dist: Math.max(MIN_DIST, Math.min(view.dist, 1.4)) });
  },
  country(cca3) {
    const meta = countryList?.find(c => c.cca3 === cca3);
    const feature = meta && data.countries?.find(f => String(f.id) === meta.ccn3 || f.properties.name === meta.name.common);
    if (!feature) return toast('That country is too small to show on this map.');
    const [lat, lon] = meta.latlng;
    const point = { lat, lon };
    selected = point;
    const id = ++selection;
    openCountry(feature, point, id);
  },
  places: () => loadFile('places'),
});

// ---------- Guessing game ----------
game = createGame({
  mark(guess, real) {
    selected = guess;
    answer = real;
    requestRender();
  },
  reveal(line, middle, degrees) {
    scene.setHighlight([line]);
    const { left, bottom } = gameInsets();
    flyTo({ ...middle, dist: fitDistance(degrees / 2 + 2, width - left, height - bottom, height, home) });
  },
  clear() {
    selected = null;
    answer = null;
    scene.setHighlight(null);
    requestRender();
  },
  explore() {
    game.stop();
    this.clear();
    document.body.classList.remove('game-on');
    flyTo({ ...view, dist: Math.min(view.dist, home) }, 450);
    canvas.focus({ preventScroll: true });
  },
});

function startGame() {
  clearSelection();               // closes any open country panel
  document.body.classList.add('game-on');
  game.start();
  flyTo({ ...START, dist: height > width && width <= 700 ? home * 1.25 : home });
}
$('play').addEventListener('click', startGame);

// ---------- Pointer input (mouse, pen, touch) ----------
const pointers = new Map();
let press = null;          // candidate click
let pinch = 0;             // finger spacing during a pinch

const spacing = () => {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};

canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  flight = null;
  if (pointers.size === 1) press = { x: e.clientX, y: e.clientY };
  else { press = null; pinch = spacing(); }
});

canvas.addEventListener('pointermove', e => {
  const last = pointers.get(e.pointerId);
  if (!last) return;
  const dx = e.clientX - last.x, dy = e.clientY - last.y;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size >= 2) {
    const next = spacing();
    if (pinch && next) zoom(pinch / next);
    pinch = next;
    return;
  }
  if (press) {
    const slop = e.pointerType === 'touch' ? 10 : 5;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= slop) return;
    press = null;
    canvas.classList.add('dragging');
    hideHint();
  }
  rotate(dx, dy);
});

function release(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (e.type === 'pointerup' && press && pointers.size === 0) {
    const point = pick(e.clientX + shift.x, e.clientY + shift.y, width, height, view);
    if (point) select(point);
  }
  if (pointers.size === 0) { press = null; canvas.classList.remove('dragging'); }
  pinch = pointers.size >= 2 ? spacing() : 0;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('lostpointercapture', release);

canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
  const speed = e.ctrlKey ? 0.01 : 0.0015;     // ctrlKey = trackpad pinch
  zoom(Math.exp(clamp(e.deltaY * unit, -240, 240) * speed));
  hideHint();
}, { passive: false });

canvas.addEventListener('keydown', e => {
  const moves = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (moves[e.key]) { flight = null; rotate(...moves[e.key]); }
  else if (e.key === '+' || e.key === '=') zoom(0.8);
  else if (e.key === '-') zoom(1.25);
  else if (e.key === 'Enter') select({ lat: view.lat, lon: view.lon });
  else if (e.key === 'Escape') { if (current) panel.back(); else if (!game.active) clearSelection(); }
  else return;
  e.preventDefault();
});

// ---------- Buttons ----------
const stepZoom = factor => flyTo({
  lat: view.lat, lon: view.lon,
  dist: clamp(1 + (view.dist - 1) * factor, MIN_DIST, maxDist()),
}, 350);
$('zoom-in').addEventListener('click', () => stepZoom(0.65));
$('zoom-out').addEventListener('click', () => stepZoom(1 / 0.65));
$('reset').addEventListener('click', () => {
  if (!game.active) clearSelection();     // during a game, keep the pins
  flyTo({ ...START, dist: home });
});
$('location-close').addEventListener('click', clearSelection);
window.addEventListener('keydown', e => {
  // Escape from inside the panel (the canvas has its own handler).
  if (e.key === 'Escape' && current && e.target !== canvas && !$('lightbox').open) panel.back();
});
$('historical').addEventListener('click', () => toast('Historical Mode is coming soon.'));

let toastTimer = 0;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2800);
}
function hideHint() { $('hint').classList.add('gone'); }

// ---------- Window and graphics context ----------
function resize() {
  const zoomRatio = (view.dist - 1) / (home - 1);
  width = canvas.clientWidth || window.innerWidth;
  height = canvas.clientHeight || window.innerHeight;
  home = homeDistance(width, height);
  view.dist = clamp(1 + (home - 1) * zoomRatio, MIN_DIST, maxDist());
  flight = null;
  settleShift();
  scene.resize(width, height);
  requestRender();
}
window.addEventListener('resize', resize);
canvas.addEventListener('webglcontextlost', e => e.preventDefault());
canvas.addEventListener('webglcontextrestored', requestRender);
resize();
startGame();

scene.loadTextures()
  .then(() => {
    $('loader').hidden = true;
    worldRequest.then(loadDetail);
  })
  .catch(error => {
    console.warn(error);
    fail('The Earth imagery could not load. Check your connection and refresh.');
  });
