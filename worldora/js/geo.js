// Pure maths: no DOM and no Three.js, so it can be tested on its own.
// World units: the Earth is a sphere of radius 1 centred on the origin.

export const FOV = 40;                  // vertical field of view, degrees
export const MIN_DIST = 1.28;           // closest camera distance from the centre
export const MAX_LAT = 85;              // keeps north "up" and avoids flipping at the poles
const RAD = Math.PI / 180;
const EARTH_KM = 6371;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const wrapLon = lon => ((((lon + 180) % 360) + 360) % 360) - 180;

// Matches the texture mapping of THREE.SphereGeometry.
export function toVector(lat, lon) {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), Math.sin(lat * RAD), -c * Math.sin(lon * RAD)];
}
export function toLatLon([x, y, z]) {
  const len = Math.hypot(x, y, z);
  return { lat: Math.asin(clamp(y / len, -1, 1)) / RAD, lon: Math.atan2(-z, x) / RAD };
}

// Distance at which the whole globe sits comfortably inside the screen.
export function homeDistance(width, height) {
  const halfV = FOV * RAD / 2;
  const halfH = Math.atan(Math.tan(halfV) * width / height);
  const fill = width < 700 ? 0.92 : 0.8;
  return 1 / Math.sin(Math.min(halfV, halfH) * fill);
}

// Camera basis for a view looking at the origin from above (lat, lon).
function basis(view) {
  const n = toVector(view.lat, view.lon);          // from origin towards camera
  const right = [-Math.sin(view.lon * RAD), 0, -Math.cos(view.lon * RAD)];
  const up = [
    n[1] * right[2] - n[2] * right[1],
    n[2] * right[0] - n[0] * right[2],
    n[0] * right[1] - n[1] * right[0],
  ];
  return { n, right, up };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Screen pixel -> {lat, lon}, or null when the pixel is in space.
export function pick(x, y, width, height, view) {
  const { n, right, up } = basis(view);
  const t = Math.tan(FOV * RAD / 2);
  const sx = (2 * x / width - 1) * t * width / height;
  const sy = (1 - 2 * y / height) * t;
  let dir = [0, 1, 2].map(i => right[i] * sx + up[i] * sy - n[i]);
  const len = Math.hypot(...dir);
  dir = dir.map(v => v / len);
  const origin = n.map(v => v * view.dist);
  const b = dot(origin, dir);
  const disc = b * b - (view.dist * view.dist - 1);
  if (disc < 0) return null;
  const s = -b - Math.sqrt(disc);
  return toLatLon([0, 1, 2].map(i => origin[i] + dir[i] * s));
}

// {lat, lon} -> screen pixel; visible is false on the far side of the Earth.
export function project(lat, lon, width, height, view) {
  const { n, right, up } = basis(view);
  const p = toVector(lat, lon);
  const rel = p.map((v, i) => v - n[i] * view.dist);
  const depth = -dot(rel, n);
  const t = Math.tan(FOV * RAD / 2);
  return {
    x: (dot(rel, right) / (depth * t * width / height) + 1) * width / 2,
    y: (1 - dot(rel, up) / (depth * t)) * height / 2,
    visible: dot(p, n) > 1 / view.dist,
  };
}

// Degrees of rotation per dragged pixel, so the surface roughly follows the finger.
export function degreesPerPixel(dist, height) {
  return Math.min(0.4, (dist - 1) * 2 * Math.tan(FOV * RAD / 2) / height / RAD);
}

export function distanceKm(lat1, lon1, lat2, lon2) {
  const a = Math.sin((lat2 - lat1) * RAD / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lon2 - lon1) * RAD / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function contains(geometry, lat, lon) {
  if (!geometry) return false;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  // Even-odd across all rings of a polygon handles holes.
  return polygons.some(rings => rings.reduce((inside, r) => inside !== inRing(lon, lat, r), false));
}

// Very rough fallback, used only if the sea-name data cannot be loaded.
export function roughOcean(lat, lon) {
  if (lat > 66) return 'Arctic Ocean';
  if (lat < -60) return 'Southern Ocean';
  if (lon >= 20 && lon < 147 && lat < 30) return 'Indian Ocean';
  if (lon >= -70 && lon < 20) return 'Atlantic Ocean';
  return 'Pacific Ocean';
}

export function formatCoords(lat, lon) {
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
}

// data = { countries: GeoJSON features, places: features | null, seas: features | null }
export function identify(lat, lon, data) {
  const country = data.countries?.find(f => contains(f.geometry, lat, lon));
  const nearby = (data.places || [])
    .map(f => {
      const [x, y] = f.geometry.coordinates;
      return { p: f.properties, lat: y, lon: x, km: distanceKm(lat, lon, y, x) };
    })
    .filter(c => c.km < 150)
    .sort((a, b) => a.km - b.km);
  const coords = formatCoords(lat, lon);

  if (country) {
    const name = country.properties.name;
    // Only accept a town on the same side of the border as the click.
    const town = nearby.slice(0, 15).find(c => contains(country.geometry, c.lat, c.lon));
    if (town) {
      const region = town.p.adm1name && town.p.adm1name !== town.p.name ? `${town.p.adm1name}, ` : '';
      return { title: `Near ${town.p.name}`, detail: `${region}${name} · ${coords}` };
    }
    return { title: name, detail: coords };
  }

  if (!data.countries) return { title: 'Selected point', detail: coords };

  // Smallest named water area containing the point (a bay beats its ocean).
  let sea = null, best = Infinity;
  for (const f of data.seas || []) {
    if (!f.properties.name || !contains(f.geometry, lat, lon)) continue;
    const size = JSON.stringify(f.geometry.coordinates).length;
    if (size < best) { best = size; sea = f.properties.name; }
  }
  // Natural Earth writes ocean names in capitals.
  if (sea && sea === sea.toUpperCase()) sea = sea.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  const title = sea || roughOcean(lat, lon);
  const coast = nearby.find(c => c.km < 60);
  return { title, detail: coast ? `Off the coast near ${coast.p.name} · ${coords}` : coords };
}
