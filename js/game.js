// "Where in the world?": see a photo, press the globe, compare with the real spot.
import * as wiki from './wiki.js';
import { toVector, toLatLon, distanceKm } from './geo.js';

export const ROUNDS = 5;

// [Wikipedia article (its main photo is shown), latitude, longitude, country]
export const PLACES = [
  ['Eiffel Tower', 48.858, 2.294, 'France'], ['Colosseum', 41.890, 12.492, 'Italy'],
  ['Taj Mahal', 27.175, 78.042, 'India'], ['Machu Picchu', -13.163, -72.545, 'Peru'],
  ['Petra', 30.329, 35.444, 'Jordan'], ['Sydney Opera House', -33.857, 151.215, 'Australia'],
  ['Uluru', -25.344, 131.036, 'Australia'], ['Twelve Apostles (Victoria)', -38.665, 143.104, 'Australia'],
  ['Mount Fuji', 35.361, 138.727, 'Japan'], ['Fushimi Inari-taisha', 34.967, 135.773, 'Japan'],
  ['Angkor Wat', 13.412, 103.867, 'Cambodia'], ['Great Wall of China', 40.432, 116.570, 'China'],
  ['Potala Palace', 29.658, 91.117, 'China'], ['Borobudur', -7.608, 110.204, 'Indonesia'],
  ['Burj Khalifa', 25.197, 55.274, 'United Arab Emirates'], ['Hagia Sophia', 41.009, 28.980, 'Turkey'],
  ['Great Sphinx of Giza', 29.975, 31.138, 'Egypt'], ['Table Mountain', -33.963, 18.410, 'South Africa'],
  ['Mount Kilimanjaro', -3.076, 37.353, 'Tanzania'], ['Victoria Falls', -17.924, 25.857, 'Zambia and Zimbabwe'],
  ['Great Mosque of Djenné', 13.905, -4.555, 'Mali'], ['Stonehenge', 51.179, -1.826, 'United Kingdom'],
  ['Neuschwanstein Castle', 47.558, 10.750, 'Germany'], ['Sagrada Família', 41.404, 2.174, 'Spain'],
  ['Acropolis of Athens', 37.972, 23.726, 'Greece'], ["Saint Basil's Cathedral", 55.753, 37.623, 'Russia'],
  ['Matterhorn', 45.976, 7.659, 'Switzerland and Italy'], ['Geirangerfjord', 62.101, 7.094, 'Norway'],
  ['Statue of Liberty', 40.689, -74.045, 'United States'], ['Golden Gate Bridge', 37.820, -122.478, 'United States'],
  ['Grand Canyon', 36.100, -112.100, 'United States'], ['Chichen Itza', 20.683, -88.569, 'Mexico'],
  ['Moraine Lake', 51.322, -116.186, 'Canada'], ['Christ the Redeemer (statue)', -22.952, -43.211, 'Brazil'],
  ['Iguazu Falls', -25.695, -54.437, 'Argentina and Brazil'], ['Salar de Uyuni', -20.134, -67.489, 'Bolivia'],
  ['Perito Moreno Glacier', -50.496, -73.138, 'Argentina'], ['Moai', -27.126, -109.277, 'Chile (Easter Island)'],
  ['Milford Sound', -44.641, 167.897, 'New Zealand'], ['Ha Long Bay', 20.910, 107.184, 'Vietnam'],
].map(([title, lat, lon, country]) => ({ title, lat, lon, country }));

export function score(km) {
  return km <= 25 ? 5000 : Math.round(5000 * Math.exp(-(km - 25) / 2000));
}

// Shortest route over the globe: [lon, lat] points, plus its midpoint and length in degrees.
export function route(a, b) {
  const u = toVector(a.lat, a.lon), v = toVector(b.lat, b.lon);
  const angle = Math.acos(Math.min(1, Math.max(-1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
  const at = f => {
    if (angle < 1e-6) return a;
    const p = Math.sin((1 - f) * angle), q = Math.sin(f * angle);
    return toLatLon(u.map((x, i) => (x * p + v[i] * q) / Math.sin(angle)));
  };
  const line = Array.from({ length: 129 }, (_, i) => { const c = at(i / 128); return [c.lon, c.lat]; });
  return { line, middle: at(0.5), degrees: angle * 180 / Math.PI };
}

export function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// actions: { mark(guess, answer), reveal(line, middle, degrees), clear(), explore() }
export function createGame(actions) {
  const $ = id => document.getElementById(id);
  let deck = [];
  let round = 0, total = 0, ticket = 0;
  let current = null;       // { place, photo }
  let guess = null;
  let state = 'off';        // off | loading | guessing | revealed | finished | error

  const primary = $('game-primary');

  function button(text, enabled = true) {
    primary.textContent = text;
    primary.disabled = !enabled;
  }

  async function nextPlace() {
    // Skip any place whose photo cannot be fetched, but give up if nothing works.
    for (let tries = 0; tries < 4; tries++) {
      if (!deck.length) deck = shuffle(PLACES);
      const place = deck.pop();
      try {
        const article = await wiki.article([place.title]);
        const photo = article?.image && await wiki.fileInfo(article.imagePage);
        if (!photo) continue;
        await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = resolve;
          img.onerror = reject;
          img.src = article.image;
        });
        return { place, photo: { ...photo, src: article.image } };
      } catch (error) {
        console.warn(error);
      }
    }
    return null;
  }

  async function startRound() {
    const id = ++ticket;
    state = 'loading';
    guess = null;
    current = null;
    actions.clear();
    $('game-round').textContent = `Photo ${round + 1} of ${ROUNDS} · Score ${total.toLocaleString('en-AU')}`;
    $('game-title').textContent = 'Where in the world?';
    $('game-text').textContent = 'Finding a photo…';
    $('game-credit').replaceChildren();
    $('game-photo').hidden = true;
    $('game-image').removeAttribute('src');
    button('Lock in guess', false);

    const found = await nextPlace();
    if (id !== ticket) return;
    if (!found) {
      state = 'error';
      $('game-text').textContent = 'No photo could be loaded. Check your connection.';
      return button('Try again');
    }
    current = found;
    state = 'guessing';
    $('game-image').src = found.photo.src;
    $('game-photo').hidden = false;
    $('game-text').textContent = 'Spin the globe and press where you think this is.';
  }

  function reveal() {
    const { place, photo } = current;
    const km = distanceKm(guess.lat, guess.lon, place.lat, place.lon);
    const points = score(km);
    total += points;
    round++;
    state = 'revealed';
    const path = route(guess, place);
    actions.mark(guess, place);
    actions.reveal(path.line, path.middle, path.degrees);
    $('game-round').textContent = `Photo ${round} of ${ROUNDS} · Score ${total.toLocaleString('en-AU')}`;
    $('game-title').textContent = `${place.title.replace(/ \(.*\)$/, '')}, ${place.country}`;
    $('game-text').textContent =
      `Your guess was ${Math.round(km).toLocaleString('en-AU')} km away: ${points.toLocaleString('en-AU')} of 5,000 points.`;
    const source = Object.assign(document.createElement('a'),
      { href: photo.page, textContent: 'source', target: '_blank', rel: 'noopener noreferrer' });
    $('game-credit').replaceChildren(`Photo: ${photo.author} · ${photo.license} · `, source);
    button(round === ROUNDS ? 'See final score' : 'Next photo');
  }

  function finish() {
    state = 'finished';
    actions.clear();
    $('game-round').textContent = 'Game over';
    $('game-title').textContent = `${total.toLocaleString('en-AU')} of ${(ROUNDS * 5000).toLocaleString('en-AU')}`;
    $('game-text').textContent = 'Play again for five new photos.';
    $('game-credit').replaceChildren();
    $('game-photo').hidden = true;
    button('Play again');
  }

  function newGame() {
    round = 0;
    total = 0;
    startRound();
  }

  primary.onclick = () => {
    if (state === 'guessing' && guess) reveal();
    else if (state === 'revealed') round === ROUNDS ? finish() : startRound();
    else if (state === 'finished') newGame();
    else if (state === 'error') startRound();
  };
  $('game-explore').onclick = () => actions.explore();
  $('game-photo').onclick = () => {
    const big = $('photo-big');
    big.querySelector('img').src = current.photo.src;
    big.showModal();
  };
  $('photo-big').onclick = () => $('photo-big').close();

  return {
    start: newGame,
    stop() { ticket++; state = 'off'; },
    get active() { return state !== 'off'; },
    // A press on the globe places or moves the guess until it is locked in.
    press(point) {
      if (state !== 'guessing') return;
      guess = point;
      actions.mark(guess, null);
      $('game-text').textContent = 'Press again to move your pin, or lock it in.';
      button('Lock in guess');
    },
  };
}
