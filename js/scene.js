// Everything that draws: Earth, clouds, borders, atmosphere and stars.
import * as THREE from 'three';
import { FOV, toVector } from './geo.js';

// All free, public files. To self-host, download them and change these paths.
const IMG = 'https://cdn.jsdelivr.net/npm/three-globe@2.32.0/example/img/';
export const TEXTURES = {
  day: IMG + 'earth-blue-marble.jpg',
  night: IMG + 'earth-night.jpg',
  water: IMG + 'earth-water.png',
  height: IMG + 'earth-topology.png',
  clouds: 'https://cdn.jsdelivr.net/npm/globe.gl@2.27.1/example/clouds/clouds.png',
};

export const earthVertex = /* glsl */`
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vPositionW = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

export const earthFragment = /* glsl */`
  uniform sampler2D dayMap, nightMap, waterMap, heightMap;
  uniform float hasNight, hasWater, hasHeight;
  uniform vec3 sunDirection;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  void main() {
    vec3 n = normalize(vNormalW);
    vec3 view = normalize(cameraPosition - vPositionW);
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-5, 0.0, 0.0));
    vec3 north = cross(n, east);

    // Relief shading from the height map.
    vec2 step = vec2(1.0 / 2048.0, 1.0 / 1024.0);
    float h = texture2D(heightMap, vUv).r;
    float dx = texture2D(heightMap, vUv + vec2(step.x, 0.0)).r - h;
    float dy = texture2D(heightMap, vUv + vec2(0.0, step.y)).r - h;
    vec3 bumped = normalize(n - (east * dx + north * dy) * 3.0 * hasHeight);

    float sun = dot(n, sunDirection);
    float daylight = smoothstep(-0.18, 0.28, sun);
    vec3 day = texture2D(dayMap, vUv).rgb;
    day *= 0.3 + 0.95 * max(dot(bumped, sunDirection), 0.0);

    vec3 lights = texture2D(nightMap, vUv).rgb * hasNight;
    vec3 night = texture2D(dayMap, vUv).rgb * 0.07 + lights * vec3(1.0, 0.82, 0.55) * 0.9;
    vec3 color = mix(night, day, daylight);

    // Sun glint on water only.
    float water = texture2D(waterMap, vUv).r * hasWater;
    vec3 halfway = normalize(sunDirection + view);
    color += vec3(0.55, 0.65, 0.75) * pow(max(dot(n, halfway), 0.0), 60.0) * water * daylight * 0.55;

    // Blue haze towards the edge of the disc.
    float rim = pow(1.0 - max(dot(n, view), 0.0), 2.6);
    color = mix(color, vec3(0.30, 0.58, 1.0), rim * (0.18 + 0.62 * daylight));
    gl_FragColor = vec4(color, 1.0);
  }`;

export const cloudFragment = /* glsl */`
  uniform sampler2D cloudMap;
  uniform float opacity;
  uniform vec3 sunDirection;
  varying vec2 vUv;
  varying vec3 vNormalW;
  void main() {
    vec4 t = texture2D(cloudMap, vUv);
    float light = 0.12 + 0.95 * smoothstep(-0.2, 0.6, dot(normalize(vNormalW), sunDirection));
    gl_FragColor = vec4(vec3(light), t.r * t.a * opacity);
  }`;

export const glowVertex = /* glsl */`
  varying vec3 vPositionW;
  void main() {
    vPositionW = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

export const glowFragment = /* glsl */`
  uniform vec3 sunDirection;
  varying vec3 vPositionW;
  void main() {
    // How close this view ray passes to the Earth's centre sets the glow strength.
    vec3 ray = normalize(vPositionW - cameraPosition);
    vec3 closest = cameraPosition - ray * dot(cameraPosition, ray);
    float altitude = length(closest) - 1.0;
    float glow = exp(-max(altitude, 0.0) * 28.0) * (1.0 - smoothstep(0.09, 0.15, altitude));
    float lit = 0.3 + 0.7 * smoothstep(-0.4, 0.5, dot(normalize(closest), sunDirection));
    gl_FragColor = vec4(0.32, 0.62, 1.0, glow * lit * 0.85);
  }`;

export function createScene(canvas, requestRender) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x02040a, 1);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 200);
  const sunDirection = new THREE.Vector3(1, 0, 0);
  const maxTexture = renderer.capabilities.maxTextureSize;
  const anisotropy = renderer.capabilities.getMaxAnisotropy();

  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;

  const earthMaterial = new THREE.ShaderMaterial({
    vertexShader: earthVertex,
    fragmentShader: earthFragment,
    uniforms: {
      dayMap: { value: blank }, nightMap: { value: blank },
      waterMap: { value: blank }, heightMap: { value: blank },
      hasNight: { value: 0 }, hasWater: { value: 0 }, hasHeight: { value: 0 },
      sunDirection: { value: sunDirection },
    },
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 120), earthMaterial);
  earth.visible = false;
  scene.add(earth);

  const cloudMaterial = new THREE.ShaderMaterial({
    vertexShader: earthVertex,
    fragmentShader: cloudFragment,
    transparent: true,
    depthWrite: false,
    uniforms: { cloudMap: { value: blank }, opacity: { value: 0.8 }, sunDirection: { value: sunDirection } },
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.007, 128, 96), cloudMaterial);
  clouds.visible = false;
  scene.add(clouds);

  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(1.16, 96, 64),
    new THREE.ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      uniforms: { sunDirection: { value: sunDirection } },
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  );
  scene.add(glow);

  scene.add(makeStars(1600, 1.1, 0.65), makeStars(220, 2.2, 0.9));

  let borders = null;
  let highlight = null;

  function load(url) {
    return new THREE.TextureLoader().loadAsync(url).then(texture => {
      // Shrink oversized images so phones with small texture limits still work.
      const limit = Math.min(maxTexture, window.innerWidth < 700 ? 2048 : 4096);
      const img = texture.image;
      if (img.width > limit) {
        const small = document.createElement('canvas');
        small.width = limit;
        small.height = Math.round(img.height * limit / img.width);
        small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
        texture.image = small;
      }
      texture.anisotropy = anisotropy;
      texture.needsUpdate = true;
      return texture;
    });
  }

  return {
    // Resolves once the main satellite image is on screen; the rest arrives after.
    async loadTextures() {
      earthMaterial.uniforms.dayMap.value = await load(TEXTURES.day);
      earth.visible = true;
      requestRender();
      const extra = (url, apply) => load(url)
        .then(t => { apply(t); requestRender(); })
        .catch(() => console.warn('Optional texture failed to load:', url));
      const u = earthMaterial.uniforms;
      extra(TEXTURES.night, t => { u.nightMap.value = t; u.hasNight.value = 1; });
      extra(TEXTURES.water, t => { u.waterMap.value = t; u.hasWater.value = 1; });
      extra(TEXTURES.height, t => { u.heightMap.value = t; u.hasHeight.value = 1; });
      extra(TEXTURES.clouds, t => { cloudMaterial.uniforms.cloudMap.value = t; clouds.visible = true; });
    },

    // lines: GeoJSON MultiLineString coordinates ([lon, lat] pairs).
    setBorders(lines) {
      borders = makeLines(lines, 1.0015, 0xdcebff, 0.25);
      scene.add(borders);
      requestRender();
    },

    // Outline of the selected country; pass null to remove it.
    setHighlight(lines) {
      if (highlight) {
        scene.remove(highlight);
        highlight.geometry.dispose();
        highlight.material.dispose();
        highlight = null;
      }
      if (lines) {
        highlight = makeLines(lines, 1.002, 0x8fd0ff, 0.95);
        scene.add(highlight);
      }
      requestRender();
    },

    resize(width, height) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },

    // shift moves the globe left/up (in pixels) to make room for the side panel.
    render(view, home, shift, width, height) {
      if (shift.x || shift.y) camera.setViewOffset(width, height, shift.x, shift.y, width, height);
      else camera.clearViewOffset();
      const p = toVector(view.lat, view.lon);
      camera.position.set(p[0] * view.dist, p[1] * view.dist, p[2] * view.dist);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      // The sun sits above and to one side of the viewer, so what you explore is lit.
      sunDirection.set(-0.65, 0.35, 0.68).applyQuaternion(camera.quaternion).normalize();
      // Clouds thin out as you zoom in; borders get a little clearer.
      const closeness = Math.min(1, Math.max(0, (home - view.dist) / (home - 1.28)));
      cloudMaterial.uniforms.opacity.value = 0.8 - 0.65 * closeness;
      if (borders) borders.material.opacity = 0.25 + 0.2 * closeness;
      renderer.render(scene, camera);
    },
  };
}

function makeStars(count, size, opacity) {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const y = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    positions.set([r * Math.cos(a) * 80, y * 80, r * Math.sin(a) * 80], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xdfe9ff, size, sizeAttenuation: false, transparent: true, opacity, depthWrite: false,
  }));
}

function makeLines(lines, radius, color, opacity) {
  const points = [];
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [lon1, lat1] = line[i - 1], [lon2, lat2] = line[i];
      // Skip artificial edges where the map data is cut at the date line or pole.
      if (Math.abs(lon1) > 179.9 && Math.abs(lon2) > 179.9) continue;
      if (lat1 < -89.9 && lat2 < -89.9) continue;
      if (Math.abs(lon2 - lon1) > 180) continue;
      // Subdivide long edges so they follow the curve instead of cutting under it.
      const parts = Math.max(1, Math.ceil(Math.max(Math.abs(lon2 - lon1), Math.abs(lat2 - lat1)) / 2));
      for (let k = 0; k < parts; k++) {
        for (const f of [k / parts, (k + 1) / parts]) {
          const v = toVector(lat1 + (lat2 - lat1) * f, lon1 + (lon2 - lon1) * f);
          points.push(v[0] * radius, v[1] * radius, v[2] * radius);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const mesh = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color, transparent: true, opacity, depthWrite: false,
  }));
  mesh.renderOrder = 2;
  return mesh;
}
