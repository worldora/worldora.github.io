# WORLDORA: Stages 1 and 2

An interactive 3D Earth. Plain HTML, CSS and JavaScript. No build step, backend, API key or AI.

## Publish on GitHub Pages
1. Create a repository (public on a free GitHub plan).
2. Upload the *contents* of this folder, so `index.html` is at the top level.
3. Settings > Pages > Source: "Deploy from a branch", branch `main`, folder `/ (root)`.
4. Open the address GitHub shows (usually `https://USERNAME.github.io/REPOSITORY/`).

## Run on your computer
Double-clicking `index.html` will not work. In this folder run `python -m http.server`
and open http://localhost:8000.

## Controls
| Action | Mouse / touch | Keyboard (globe focused) |
|---|---|---|
| Rotate | Drag | Arrow keys |
| Zoom | Scroll, pinch, + and - buttons | + and - |
| Identify a place | Click or tap | Enter (centre of view) |
| Clear selection | x on the label | Escape |

## Country panel (Stage 2)
Click land to frame the country and open the panel. Sections load when first opened.
City and landmark pages move the globe to that spot. "Back to globe" (or Escape) restores
the earlier view. Clicking water shows the name and coordinates only.

Content is fetched live in the visitor's browser, with no keys:
- Wikipedia (text, CC BY-SA 4.0) and Wikimedia Commons (photos, licence shown per photo)
- Wikidata (population, UNESCO World Heritage Sites)
- `world-countries` dataset (capital, area, languages and so on; ODbL 1.0)

Photos and some lists come from searches, so check them for relevance.

## Photos, cities and places
Photo gallery, Major cities (searchable) and Landmarks & natural wonders open by default.
City and place pages show a description, photos, and Geography and History taken from the
article's own sections where it has them. The city file is loaded from GitHub, with jsDelivr
as backup and a Wikidata query if both fail.

## Guessing game
The site opens on "Where in the world?": five photos, press the globe to place a pin, lock it in,
and see the real location, the distance and a score. "Explore" returns to free exploring.
Places are listed at the top of `js/game.js`; add your own as article title, latitude,
longitude and country. Photos are each article's main Wikimedia Commons image.
The answers are in the code, so a determined player could look them up.

## Files
- `js/game.js` and `css/game.css`: the guessing game
- `js/country.js`: country framing and facts; `js/wiki.js`: data requests;
  `js/panel.js` and `css/panel.css`: the panel
- `index.html`, `css/style.css`: page and styling
- `js/main.js`: input, camera movement, buttons, data loading
- `js/scene.js`: Three.js globe, shaders, stars (texture links at the top)
- `js/geo.js`: location lookup and camera maths

## External files (loaded from the jsDelivr CDN, internet required)
- Three.js 0.160.0 and topojson-client 3.1.0
- Earth images from the `three-globe` package; cloud image from the `globe.gl` examples
  (which credit https://github.com/turban/webgl-earth)
- Borders from `world-atlas`, town and sea names from Natural Earth (public domain)

The code libraries and map data are openly licensed. The image files do not each state
their own licence, so check them before any commercial use.

## Limits
- Locations are approximate: nearest listed town within 150 km, else country or sea.
- Borders are simplified and show Natural Earth's depiction of disputed areas.
- Satellite detail suits continent and country views, not street-level zoom.
- The sun follows the viewer for readability; it does not show real time of day.
