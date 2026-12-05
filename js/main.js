// Interaction: dragging, zooming, clicking, flying and the on-screen controls.
import { feature, mesh } from 'topojson-client';
import { createScene } from './scene.js';
import {
  MIN_DIST, MAX_LAT, clamp, wrapLon, homeDistance, pick, project,
  degreesPerPixel, identify, formatCoords,
} from './geo.js';

const NE = 'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/';
const DATA = {
  world: 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json',
  places: NE + 'ne_10m_populated_places_simple.geojson',
  seas: NE + 'ne_10m_geography_marine_polys.geojson',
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
  scene.render(view, home);
  placeMarker();
  $('zoom-in').disabled = view.dist <= MIN_DIST + 0.001;
  $('zoom-out').disabled = view.dist >= maxDist() - 0.001;
  if (flight) requestRender();
}

const maxDist = () => home * 1.5;

function placeMarker() {
  const marker = $('marker');
  if (!selected) { marker.hidden = true; return; }
  const p = project(selected.lat, selected.lon, width, height, view);
  marker.hidden = !p.visible;
  marker.style.transform = `translate(${p.x}px, ${p.y}px)`;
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
    start: performance.now(),
    duration,
  };
  requestRender();
}

function stepFlight(now) {
  const { from, dLat, dLon, dDist, start, duration } = flight;
  const t = duration ? clamp((now - start) / duration, 0, 1) : 1;
  const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  view.lat = from.lat + dLat * e;
  view.lon = wrapLon(from.lon + dLon * e);
  view.dist = from.dist + dDist * e;
  if (t === 1) flight = null;
}

function rotate(dx, dy) {
  const k = degreesPerPixel(view.dist, height);
  view.lon = wrapLon(view.lon - dx * k);
  view.lat = clamp(view.lat + dy * k, -MAX_LAT, MAX_LAT);
  requestRender();
}

// Zoom on altitude (distance above the surface) so steps feel even near and far.
function zoom(factor) {
  flight = null;
  view.dist = clamp(1 + (view.dist - 1) * factor, MIN_DIST, maxDist());
  requestRender();
}

// ---------- Selecting a place ----------
const data = { countries: null, places: null, seas: null };
let detailRequest = null;

const getJSON = url => fetch(url).then(r => {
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
function loadDetail() {
  detailRequest ||= Promise.all(['places', 'seas'].map(key =>
    getJSON(DATA[key]).then(json => { data[key] = json.features; }).catch(console.warn),
  )).then(() => {
    if (!data.places || !data.seas) detailRequest = null;   // allow a retry
  });
  return detailRequest;
}

let selection = 0;
async function select(point) {
  const id = ++selection;
  selected = point;
  showLocation('Identifying…', formatCoords(point.lat, point.lon));
  flyTo({ ...point, dist: Math.min(view.dist, Math.max(MIN_DIST, 1 + (home - 1) * 0.28)) });
  await Promise.all([worldRequest, loadDetail()]);
  if (id !== selection) return;          // a newer click or a reset replaced this one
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
  requestRender();
}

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
    const point = pick(e.clientX, e.clientY, width, height, view);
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
  else if (e.key === 'Escape') clearSelection();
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
$('reset').addEventListener('click', () => { clearSelection(); flyTo({ ...START, dist: home }); });
$('location-close').addEventListener('click', clearSelection);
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
  scene.resize(width, height);
  requestRender();
}
window.addEventListener('resize', resize);
canvas.addEventListener('webglcontextlost', e => e.preventDefault());
canvas.addEventListener('webglcontextrestored', requestRender);
resize();

scene.loadTextures()
  .then(() => {
    $('loader').hidden = true;
    worldRequest.then(loadDetail);
  })
  .catch(error => {
    console.warn(error);
    fail('The Earth imagery could not load. Check your connection and refresh.');
  });
