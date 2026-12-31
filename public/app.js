// Paradise Planner — Figma Curtisj876 design + live GPS + weather + affiliate links.
const $ = (id) => document.getElementById(id);

const state = {
  lat: null, lon: null, label: null,
  here: null,
  mode: 'locating',
  weather: null, tz: null, places: [], source: null,
  unit: localStorage.getItem('unit') || (navigator.language === 'en-US' ? 'F' : 'C'),
  filter: 'all',
  backend: false,
  affiliate: {},
};
const RELOAD_AFTER_M = 400;
const MIN_RELOAD_MS = 45_000;

const TRENDING_AREAS = [
  { name: 'Falmouth', country: 'Jamaica', lat: 18.4936, lon: -77.6559, img: 'https://images.unsplash.com/photo-1519046904884-53103b34b206?auto=format&fit=crop&w=600&q=80' },
  { name: 'Lisbon', country: 'Portugal', lat: 38.7223, lon: -9.1393, img: 'https://images.unsplash.com/photo-1555881400-74d7acaacd8b?auto=format&fit=crop&w=600&q=80' },
  { name: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503, img: 'https://images.unsplash.com/photo-1540959733332-eab4deabeeaf?auto=format&fit=crop&w=600&q=80' },
  { name: 'Paris', country: 'France', lat: 48.8566, lon: 2.3522, img: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=600&q=80' },
  { name: 'New York', country: 'USA', lat: 40.7580, lon: -73.9855, img: 'https://images.unsplash.com/photo-1496442226666-8d4d0e62e6e9?auto=format&fit=crop&w=600&q=80' },
];

// ---------- weather codes (WMO) ----------
const WMO = {
  0: ['Clear sky', '☀️', '🌙'], 1: ['Mostly clear', '🌤️', '🌙'], 2: ['Partly cloudy', '⛅', '☁️'], 3: ['Overcast', '☁️', '☁️'],
  45: ['Fog', '🌫️'], 48: ['Freezing fog', '🌫️'],
  51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Heavy drizzle', '🌧️'], 56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'], 66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'],
  71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Showers', '🌦️'], 81: ['Rain showers', '🌧️'], 82: ['Heavy showers', '⛈️'],
  85: ['Snow showers', '🌨️'], 86: ['Heavy snow', '❄️'],
  95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm', '⛈️'], 99: ['Thunderstorm', '⛈️'],
};
const wxInfo = (code, isDay = 1) => {
  const w = WMO[code] || ['Clear', '☀️'];
  return { text: w[0], icon: (!isDay && w[2]) || w[1] };
};
const isWet = (c) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
const isSnow = (c) => (c >= 71 && c <= 77) || c === 85 || c === 86;

// ---------- utils ----------
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const temp = (c) => (state.unit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°` : `${Math.round(c)}°`);
const speed = (k) => (state.unit === 'F' ? `${Math.round(k / 1.609)} mph` : `${Math.round(k)} km/h`);
const dist = (km) => (km == null ? '' : state.unit === 'F'
  ? `${(km / 1.609).toFixed(km < 1.6 ? 1 : 0)} mi` : km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

const haversineKm = (a, b, c, d) => {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

async function api(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

function notice(msg) {
  const n = $('notice');
  n.hidden = !msg;
  n.textContent = msg || '';
}

// ---------- client-side fallbacks (for static hosting like GitHub Pages) ----------
const JUNK = /(school|college|universit|academ|station|railway(?! museum)|metro|subway|neighbou?rhood|district|parish|human settlement|village|\btown in|city in|city of|capital|largest city|county|municipality|company|corporation|bank|financial|stock exchange|court|embassy|diplomatic|ministry|government|police|gendarmerie|armed forces|military|institution|street in|road|highway|hospital|apartment|office|census|electoral|constituency|ward|airport|disambiguation|bus |hotel|residential|residence|building in|former|defunct|demolished|destroyed|radio|television|newspaper|magazine|accident|derailment|disaster|attack|bombing|battle|emirate|kingdom|dynasty|in roman times|timeline|list of|history of|election|club \(|sports club|football|footballer|politician|people|person|born|record label|publisher|organi[sz]ation|association|foundation|charity|law firm|headquarters|software|studio|photograph|painting by|song|film|novel|album|skyscraper|office tower|time ball|prison|correctional|jail|detention|research|think tank|policy|institute|agency|authority)/i;
const JUNK_TITLE = /^(list of|timeline of|history of|\d{4} )|(station|embassy|consulate|hospital|school|university|academy)\b/i;
const GOOD = /(museum|gallery|park|garden|square|plaza|monument|memorial|castle|palace|cathedral|church|basilica|temple|shrine|mosque|synagogue|monastery|abbey|convent|tower|bridge|beach|viewpoint|lookout|zoo|aquarium|theatre|theater|opera|market|landmark|historic site|statue|fountain|funicular|lift|lake|waterfall|island|fort|ruins|national|botanical|observatory|boulevard|promenade|arch|gate|intersection)/i;

async function fetchReverse(lat, lon) {
  if (state.backend) return api(`./api/reverse?lat=${lat}&lon=${lon}`);
  const d = await api(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=10&accept-language=en`);
  const a = d.address || {};
  return {
    city: a.city || a.town || a.village || a.municipality || a.county || a.state || d.name || 'Unknown place',
    country: a.country || '',
  };
}

async function fetchSearch(q) {
  if (state.backend) return api(`./api/search?q=${encodeURIComponent(q)}`);
  const d = await api(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=${encodeURIComponent(q)}`);
  if (!d.length) throw new Error(`Couldn't find "${q}"`);
  return { lat: +d[0].lat, lon: +d[0].lon, name: d[0].display_name };
}

async function fetchPlaces(lat, lon) {
  if (state.backend) return api(`./api/places?lat=${lat}&lon=${lon}`);
  const wp = (params) => api('https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*', ...params,
  }));
  const nearby = (await wp({
    generator: 'geosearch', ggscoord: `${lat}|${lon}`, ggsradius: '10000', ggslimit: '100',
    prop: 'coordinates|description|info', colimit: 'max',
  })).query?.pages || [];

  const candidates = nearby
    .filter((p) => p.coordinates?.length && !JUNK_TITLE.test(p.title) && !JUNK.test(p.description || ''))
    .map((p) => {
      const c = p.coordinates[0];
      let notability = Math.log10(1 + (p.length || 0)) * 10;
      if (GOOD.test(`${p.title} ${p.description || ''}`)) notability += 8;
      return { p, c, notability, distanceKm: haversineKm(lat, lon, c.lat, c.lon) };
    })
    .sort((a, b) => b.notability - a.notability)
    .slice(0, 20);

  if (!candidates.length) return { source: 'wikipedia', places: [] };

  const details = (await wp({
    pageids: candidates.map((x) => x.p.pageid).join('|'),
    prop: 'pageimages|extracts', piprop: 'thumbnail', pithumbsize: '640', pilimit: 'max',
    exintro: '1', explaintext: '1', exsentences: '2', exlimit: 'max',
  }).catch(() => ({}))).query?.pages || [];
  const byId = new Map(details.map((d) => [d.pageid, d]));

  return {
    source: 'wikipedia',
    places: candidates.map(({ p, c, notability, distanceKm }) => {
      const d = byId.get(p.pageid) || {};
      return {
        id: `wp-${p.pageid}`, name: p.title, lat: c.lat, lon: c.lon, distanceKm,
        rating: null, reviews: 0, notability: Math.round(notability), ranking: null,
        description: d.extract || p.description || '',
        tags: p.description ? [p.description] : [],
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
        photo: d.thumbnail?.source || null, source: 'wikipedia',
      };
    }),
  };
}

// ---------- live location (GPS geotagging) ----------
let watchId = null, lastLoadAt = 0, approxTimer = null, renderTimer = null;

function setStatus(kind, text, action) {
  const el = $('liveStatus');
  el.className = `status ${kind}`;
  el.innerHTML = `<span class="dot"></span><span>${esc(text)}</span>` +
    (action ? `<button class="link-btn" id="liveAction">${esc(action.label)}</button>` : '');
  if (action) $('liveAction').onclick = action.run;
}

const enableAction = { label: 'Use live GPS', run: () => startLive(true) };
const backAction = { label: 'Back to my location', run: backToLive };

function startLive(userAsked = false) {
  if (!navigator.geolocation || !window.isSecureContext) {
    setStatus('off', window.isSecureContext ? 'GPS unavailable' : 'Live GPS needs https://');
    return approxFallback();
  }
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  if (state.mode !== 'manual') setStatus('wait', 'Locating…');
  watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, {
    enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000,
  });
  clearTimeout(approxTimer);
  if (!state.lat && !userAsked) approxTimer = setTimeout(() => { if (!state.here) approxFallback(); }, 5000);
}

function onPosition(p) {
  clearTimeout(approxTimer);
  const first = !state.here;
  state.here = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: p.timestamp };
  if (state.mode === 'manual') return;

  const wasApprox = state.mode !== 'live';
  state.mode = 'live';
  setStatus('on', 'Live GPS');
  if (wasApprox) notice('');

  const movedM = state.lat == null ? Infinity : haversineKm(state.lat, state.lon, state.here.lat, state.here.lon) * 1000;
  const due = Date.now() - lastLoadAt > MIN_RELOAD_MS;
  if (first || wasApprox || (movedM > RELOAD_AFTER_M && due)) {
    load(state.here.lat, state.here.lon);
  } else {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPlaces, 1500);
  }
}

function onGeoError(e) {
  clearTimeout(approxTimer);
  if (state.mode === 'manual') return;
  setStatus(e.code === 1 ? 'off' : 'approx', e.code === 1 ? 'Location off' : 'Approximate location', enableAction);
  if (!state.here) approxFallback();
}

async function approxFallback() {
  if (state.mode === 'live' || state.mode === 'manual' || state.lat != null) return;
  state.mode = 'approx';
  try {
    const r = await fetch('https://ipwho.is/');
    const j = await r.json();
    if (!j.success) throw new Error();
    if (state.mode !== 'approx') return;
    if (!$('liveStatus').classList.contains('off')) setStatus('approx', 'Approximate location', enableAction);
    load(j.latitude, j.longitude);
  } catch {
    if (state.mode !== 'approx') return;
    setStatus('off', 'Location unavailable', enableAction);
    load(18.4936, -77.6559, 'Falmouth, Jamaica');
  }
}

function backToLive() {
  $('searchInput').value = '';
  notice('');
  if (state.here) {
    state.mode = 'live';
    setStatus('on', 'Live GPS');
    load(state.here.lat, state.here.lon);
  } else {
    state.mode = 'locating';
    state.lat = null;
    approxFallback();
    startLive(true);
  }
}

// ---------- weather (with hourly forecast) ----------
async function fetchWeather(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat, longitude: lon, timezone: 'auto', forecast_days: '2',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
    daily: 'temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max',
    hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${p}`);
  if (!r.ok) throw new Error('Weather service unavailable');
  return r.json();
}

function rainSoon() {
  const w = state.weather;
  const times = w?.hourly?.time, probs = w?.hourly?.precipitation_probability;
  if (!times || !w.current?.time) return w?.daily?.precipitation_probability_max?.[0] ?? null;
  const i = times.indexOf(`${w.current.time.slice(0, 13)}:00`);
  if (i < 0) return null;
  const next = probs.slice(i, i + 4).filter((v) => v != null);
  return next.length ? Math.max(...next) : null;
}

// ---------- clock ----------
let clockTimer;
function startClock(tz) {
  clearInterval(clockTimer);
  const tick = () => {
    const now = new Date();
    $('clock').textContent = now.toLocaleTimeString([], { timeZone: tz, hour: 'numeric', minute: '2-digit' });
    $('date').textContent = now.toLocaleDateString([], { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' });
  };
  tick();
  clockTimer = setInterval(tick, 1000);
}
function localHour(tz) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
}

function renderWeather() {
  const w = state.weather; if (!w) return;
  const c = w.current, d = w.daily;
  const info = wxInfo(c.weather_code, c.is_day);
  $('wxIcon').textContent = info.icon;
  $('wxTemp').textContent = temp(c.temperature_2m);
  $('unitBtn').textContent = `°${state.unit}`;
  $('wxDesc').textContent = info.text;
  $('wxFeels').textContent = temp(c.apparent_temperature);
  $('wxHL').textContent = `${temp(d.temperature_2m_max[0])} / ${temp(d.temperature_2m_min[0])}`;
  $('wxWind').textContent = speed(c.wind_speed_10m);
  const soon = rainSoon();
  $('wxRain').textContent = soon != null ? `${soon}%` : '—';
  const hm = (s) => s.slice(11, 16);
  $('wxSun').textContent = `${hm(d.sunrise[0])} / ${hm(d.sunset[0])}`;

  // Render 8-hour forecast strip
  const times = w.hourly?.time || [];
  const startIdx = Math.max(0, times.indexOf(`${c.time.slice(0, 13)}:00`));
  const slots = times.slice(startIdx, startIdx + 8);
  $('hourly').innerHTML = slots.map((t, k) => {
    const idx = startIdx + k;
    const hr = Number(t.slice(11, 13));
    const label = k === 0 ? 'Now' : `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`;
    const hi = wxInfo(w.hourly.weather_code?.[idx] ?? c.weather_code, w.hourly.is_day?.[idx] ?? c.is_day);
    return `
      <div class="hr-item${k === 0 ? ' now' : ''}">
        <span class="hr-time">${label}</span>
        <span class="hr-icon">${hi.icon}</span>
        <span class="hr-temp">${temp(w.hourly.temperature_2m?.[idx] ?? c.temperature_2m)}</span>
      </div>`;
  }).join('');

  let theme = 'day';
  if (c.weather_code >= 95) theme = 'storm';
  else if (isSnow(c.weather_code)) theme = 'snow';
  else if (isWet(c.weather_code)) theme = 'rain';
  else if (!c.is_day) theme = 'night';
  document.body.className = `theme-${theme}`;
}

// ---------- recommendation engine ----------
const INDOOR = /museum|gallery|galleries|aquarium|theat|cinema|mall|shopping|market hall|cathedral|church|basilica|mosque|temple|synagogue|library|palace|castle interior|spa|bath|casino|planetarium|exhibit|art|concert|opera|indoor|escape|bowling|arcade|brewer|winer|distiller|food|restaurant|bar|pub|cafe|observation deck|tower|historic house|mansion|science|zoo house/i;
const OUTDOOR = /park|garden|beach|trail|hik|mountain|lake|river|waterfall|falls|nature|forest|island|bay|harbou?r|pier|boardwalk|viewpoint|lookout|scenic|bridge|square|plaza|zoo|monument|memorial|statue|fountain|ruins|archaeolog|canyon|cliff|cave|reserve|wildlife|botanic|outdoor|walk|promenade|cemetery|landmark|fort|neighborhood stroll|stadium/i;
const NIGHT_OK = /bar|pub|night|casino|theat|concert|opera|observation|tower|viewpoint|lookout|skyline|bridge|square|plaza|harbou?r|pier|promenade|market|restaurant|food|cinema|landmark|monument|fountain/i;

function classify(p) {
  const t = `${p.name} ${p.tags.join(' ')} ${p.description.slice(0, 300)}`;
  const indoor = INDOOR.test(t), outdoor = OUTDOOR.test(t);
  return {
    kind: indoor && !outdoor ? 'indoor' : outdoor && !indoor ? 'outdoor' : indoor && outdoor ? 'mixed' : 'unknown',
    nightOk: NIGHT_OK.test(t),
  };
}

function context() {
  const c = state.weather.current;
  const hour = localHour(state.tz);
  const t = c.apparent_temperature;
  const wet = isWet(c.weather_code) || (rainSoon() ?? 0) >= 70;
  const snowy = isSnow(c.weather_code);
  const storm = c.weather_code >= 95;
  const windy = c.wind_speed_10m > 35;
  const hot = t >= 32, cold = t <= 2, pleasant = t >= 14 && t <= 28 && !wet && !snowy && !windy;
  const night = !c.is_day || hour >= 21 || hour < 6;
  const late = hour >= 23 || hour < 6;
  return { hour, t, wet, snowy, storm, windy, hot, cold, pleasant, night, late };
}

function score(p, ctx) {
  const cls = classify(p);
  const reasons = [];
  let s = 0;

  if (p.rating) {
    s += (p.rating - 3) * 12 + Math.log10(1 + (p.reviews || 0)) * 6;
    if (p.rating >= 4.5) reasons.push(`Rated ${p.rating}★`);
  } else if (p.notability) {
    s += Math.max(0, p.notability - 40) * 1.5;
  }

  if (p.distanceKm != null) {
    s -= Math.min(p.distanceKm, 15) * 1.6;
    if (p.distanceKm < 1.2) reasons.push('Short walk away');
  }

  const bad = ctx.wet || ctx.snowy || ctx.storm || ctx.windy || ctx.hot || ctx.cold;
  if (cls.kind === 'indoor') {
    if (bad) {
      s += ctx.storm ? 30 : 22;
      reasons.push(ctx.wet ? 'Dry indoor pick' : ctx.hot ? 'Cool indoors' : 'Cozy indoors');
    } else if (ctx.pleasant) s -= 4;
  } else if (cls.kind === 'outdoor') {
    if (ctx.pleasant && !ctx.night) { s += 22; reasons.push('Great weather outside'); }
    else if (bad) s -= ctx.storm ? 45 : 25;
    else if (!ctx.night) s += 6;
  } else if (cls.kind === 'mixed') {
    s += bad ? 6 : 8;
  }

  if (ctx.night) {
    if (cls.nightOk) { s += 14; reasons.push(ctx.late ? 'Good late-night spot' : 'Great this evening'); }
    else if (cls.kind === 'outdoor') s -= 18;
    else s -= 8;
  } else if (ctx.hour >= 17 && /viewpoint|lookout|beach|bridge|tower|observation|harbou?r|pier/i.test(p.name + p.tags.join(' '))) {
    s += 10; reasons.push('Timed for sunset');
  }

  if (p.photo) s += 4;
  return { ...p, cls, score: s, reasons };
}

function rank() {
  const ctx = context();
  const from = state.mode === 'live' && state.here ? state.here : { lat: state.lat, lon: state.lon };
  for (const p of state.places) if (p.lat != null) p.distanceKm = haversineKm(from.lat, from.lon, p.lat, p.lon);
  const scored = state.places.map((p) => score(p, ctx)).sort((a, b) => b.score - a.score);
  const seen = {};
  for (const p of scored) {
    const key = (p.tags[0] || p.cls.kind).toLowerCase().replace(/\(.*?\)/g, '').trim();
    p.score -= (seen[key] || 0) * 12;
    seen[key] = (seen[key] || 0) + 1;
  }
  return scored.sort((a, b) => b.score - a.score);
}

function headline(ctx) {
  if (ctx.storm) return 'Stormy weather — indoor activities recommended';
  if (ctx.late) return 'Late night — spots still worth seeing';
  if (ctx.wet) return 'Rainy forecast — stay dry with these picks';
  if (ctx.snowy) return 'Snowy weather — cozy picks nearby';
  if (ctx.hot) return 'Warm day — cool spots to visit';
  if (ctx.cold) return 'Chilly outside — warm indoor picks';
  if (ctx.night) return 'Curated for tonight’s weather';
  if (ctx.pleasant) return 'Ideal weather to get outside';
  return 'Curated for the weather and time right now';
}

// ---------- affiliate & maps links ----------
function mapsUrl(p) {
  const origin = state.mode === 'live' && state.here ? `&origin=${state.here.lat},${state.here.lon}` : '';
  return p.lat != null
    ? `https://www.google.com/maps/dir/?api=1${origin}&destination=${p.lat},${p.lon}`
    : `https://www.google.com/maps/search/${encodeURIComponent(`${p.name} ${state.label?.city || ''}`)}`;
}

function primaryPartner() {
  if (state.affiliate.viator && !state.affiliate.tripadvisor) return { key: 'viator', label: 'Book' };
  return { key: 'tripadvisor', label: 'Explore' };
}

function goUrl(to, p) {
  const q = to === 'booking' ? (state.label?.city || p.name) : `${p.name} ${state.label?.city || ''}`.trim();
  if (state.backend) {
    const params = new URLSearchParams({ to, q, place: p.name, city: state.label?.city || '' });
    if (to === 'tripadvisor' && p.source === 'tripadvisor' && p.url) params.set('url', p.url);
    return `./go?${params}`;
  }
  const cfg = window.PARADISE_CONFIG || {};
  const camp = cfg.campaign || 'paradise-planner';
  if (to === 'tripadvisor') {
    const dest = `https://www.tripadvisor.com/Search?q=${encodeURIComponent(q)}`;
    return cfg.tripadvisorCjPid && cfg.tripadvisorCjAid
      ? `https://${cfg.cjDomain || 'www.anrdoezrs.net'}/click-${cfg.tripadvisorCjPid}-${cfg.tripadvisorCjAid}?url=${encodeURIComponent(dest)}&sid=${encodeURIComponent(camp)}`
      : dest;
  }
  if (to === 'viator') {
    const u = new URL(`https://www.viator.com/searchResults/all?text=${encodeURIComponent(q)}`);
    if (cfg.viatorPid) {
      u.searchParams.set('pid', cfg.viatorPid);
      u.searchParams.set('mcid', cfg.viatorMcid || '42383');
      u.searchParams.set('medium', 'link');
      u.searchParams.set('campaign', camp);
    }
    return u.href;
  }
  return '#';
}

// ---------- detail sheet ----------
function openSheet(p) {
  const kind = p.cls.kind === 'unknown' ? 'Place' : p.cls.kind;
  const meta = [p.rating ? `${p.rating}★` : '', p.distanceKm != null ? `${dist(p.distanceKm)} away` : '', kind].filter(Boolean).join(' · ');
  $('sheetBody').innerHTML = `
    <div class="sheet-media${p.photo ? '' : ' no-img'}" ${p.photo ? `style="background-image:url('${esc(p.photo)}')"` : ''}>
      <button class="sheet-close" id="closeSheet" aria-label="Close">×</button>
    </div>
    <div class="sheet-body">
      <h3>${esc(p.name)}</h3>
      <div class="sheet-meta">${esc(meta)}</div>
      <p class="sheet-desc">${esc(p.description || 'Popular local destination nearby.')}</p>
      <div class="sheet-actions">
        <a class="cta" href="${esc(goUrl('tripadvisor', p))}" target="_blank" rel="noopener sponsored">TripAdvisor</a>
        <a class="cta secondary" href="${esc(goUrl('viator', p))}" target="_blank" rel="noopener sponsored">Tours &amp; Tickets</a>
        <a class="cta secondary" href="${mapsUrl(p)}" target="_blank" rel="noopener">Directions</a>
      </div>
    </div>`;
  const dlg = $('sheet');
  $('closeSheet').onclick = () => dlg.close();
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
  dlg.showModal();
}

// ---------- render places & trending areas ----------
function renderPlaces() {
  if (!state.weather) return;
  const ctx = context();
  $('pickEyebrow').textContent = headline(ctx);

  const filtered = rank().filter((p) => state.filter === 'all' || p.cls.kind === state.filter || p.cls.kind === 'mixed');
  if (!filtered.length) {
    $('picks').innerHTML = '<p class="block-sub">No matching places nearby.</p>';
    $('moreSection').hidden = true;
    return;
  }

  const primary = primaryPartner();
  const top = filtered.slice(0, 4);
  const rest = filtered.slice(4, 10);

  $('picks').innerHTML = top.map((p) => {
    const kind = p.cls.kind === 'unknown' ? 'Activity' : p.cls.kind;
    const reason = p.reasons.slice(0, 2).join(' · ') || 'Popular local spot';
    return `
      <article class="act-card" data-id="${esc(p.id)}" tabindex="0">
        <div class="act-photo" ${p.photo ? `style="background-image:url('${esc(p.photo)}')"` : ''}>${p.photo ? '' : esc(kind)}</div>
        <div class="act-body">
          <div class="act-kicker">${esc(kind)}</div>
          <h3>${esc(p.name)}</h3>
          <p class="act-why">${esc(reason)}</p>
          <div class="act-foot">
            <span class="act-dist">${p.distanceKm != null ? dist(p.distanceKm) : ''}</span>
            <a class="cta" href="${esc(goUrl(primary.key, p))}" target="_blank" rel="noopener sponsored">${primary.label}</a>
          </div>
        </div>
      </article>`;
  }).join('');

  $('moreSection').hidden = !rest.length;
  $('list').innerHTML = rest.map((p) => {
    const kind = p.cls.kind === 'unknown' ? 'Place' : p.cls.kind;
    return `
      <article class="mini-card" data-id="${esc(p.id)}" tabindex="0">
        <div class="mini-thumb" ${p.photo ? `style="background-image:url('${esc(p.photo)}')"` : ''}>${p.photo ? '' : esc(kind.slice(0, 3))}</div>
        <div class="mini-info">
          <h4>${esc(p.name)}</h4>
          <div class="mini-meta">${[dist(p.distanceKm), kind].filter(Boolean).join(' · ')}</div>
        </div>
      </article>`;
  }).join('');

  const byId = new Map(filtered.map((p) => [p.id, p]));
  document.querySelectorAll('.act-card, .mini-card').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('a')) return;
      const item = byId.get(el.dataset.id);
      if (item) openSheet(item);
    };
    el.onkeydown = (e) => {
      if (e.key === 'Enter') {
        const item = byId.get(el.dataset.id);
        if (item) openSheet(item);
      }
    };
  });
}

function renderAreas() {
  $('areas').innerHTML = TRENDING_AREAS.map((a, i) => `
    <button class="area-card" data-area="${i}" type="button">
      <img src="${a.img}" alt="${esc(a.name)}" loading="lazy" />
      <div class="area-label">
        <strong>${esc(a.name)}</strong>
        <span>${esc(a.country)}</span>
      </div>
    </button>`).join('');
  $('areas').onclick = (e) => {
    const btn = e.target.closest('[data-area]'); if (!btn) return;
    const a = TRENDING_AREAS[Number(btn.dataset.area)];
    notice('');
    state.mode = 'manual';
    clearTimeout(approxTimer);
    setStatus('manual', `Exploring ${a.name}`, backAction);
    load(a.lat, a.lon, `${a.name}, ${a.country}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
}

// ---------- main flow ----------
let loadSeq = 0;
async function load(lat, lon, knownName) {
  const seq = ++loadSeq;
  lastLoadAt = Date.now();
  state.lat = lat; state.lon = lon;
  $('picks').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  $('moreSection').hidden = true;

  const [geo, wx, places] = await Promise.allSettled([
    fetchReverse(lat, lon),
    fetchWeather(lat, lon),
    fetchPlaces(lat, lon),
  ]);
  if (seq !== loadSeq) return;

  if (knownName) {
    const [city, country] = knownName.split(',').map((s) => s.trim());
    state.label = { city: city || knownName, country: country || '' };
    $('place').textContent = knownName;
    document.title = `${state.label.city} — Paradise Planner`;
  } else if (geo.status === 'fulfilled') {
    state.label = geo.value;
    $('place').textContent = [geo.value.city, geo.value.country].filter(Boolean).join(', ');
    document.title = `${geo.value.city} — Paradise Planner`;
  } else {
    $('place').textContent = 'Somewhere on Earth';
  }

  if (wx.status === 'fulfilled') {
    state.weather = wx.value;
    state.tz = wx.value.timezone;
    startClock(state.tz);
    renderWeather();
  } else {
    state.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    startClock(state.tz);
    $('wxDesc').textContent = 'Weather unavailable';
  }

  if (places.status === 'fulfilled') {
    state.places = places.value.places || [];
    state.source = places.value.source;
    $('footSource').textContent = `Weather by Open-Meteo · Maps by OpenStreetMap · Places by ${state.source === 'tripadvisor' ? 'TripAdvisor' : 'Wikipedia'}`;
    if (places.value.warning) notice(places.value.warning);
  } else {
    state.places = [];
    notice(`Couldn't load nearby places: ${places.reason.message}`);
  }

  if (state.weather) renderPlaces();
  else {
    state.weather = { current: { apparent_temperature: 20, weather_code: 1, wind_speed_10m: 0, is_day: 1, time: new Date().toISOString() }, daily: { precipitation_probability_max: [0] } };
    renderPlaces();
  }
}

async function runCitySearch(q) {
  q = q.trim(); if (!q) return;
  notice('');
  $('place').textContent = 'Searching…';
  try {
    const r = await fetchSearch(q);
    state.mode = 'manual';
    clearTimeout(approxTimer);
    setStatus('manual', `Exploring ${q}`, backAction);
    await load(r.lat, r.lon, r.name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    notice(err.message);
    $('place').textContent = state.label?.city || 'Unknown';
  }
}

async function init() {
  renderAreas();

  $('unitBtn').onclick = () => {
    state.unit = state.unit === 'C' ? 'F' : 'C';
    localStorage.setItem('unit', state.unit);
    renderWeather(); renderPlaces();
  };
  $('filters').onclick = (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    state.filter = b.dataset.f;
    $('filters').querySelectorAll('.seg').forEach((c) => c.classList.toggle('active', c === b));
    renderPlaces();
  };
  $('searchForm').onsubmit = (e) => { e.preventDefault(); runCitySearch($('searchInput').value); };
  $('ctaSearchForm').onsubmit = (e) => { e.preventDefault(); runCitySearch($('ctaSearchInput').value); $('ctaSearchInput').value = ''; };
  $('locateBtn').onclick = () => backToLive();

  try {
    const c = await api('./api/config');
    if (c && typeof c.affiliate === 'object') {
      state.backend = true;
      state.affiliate = c.affiliate;
    }
  } catch {
    const cfg = window.PARADISE_CONFIG || {};
    state.backend = false;
    state.affiliate = {
      tripadvisor: Boolean(cfg.tripadvisorCjPid && cfg.tripadvisorCjAid),
      viator: Boolean(cfg.viatorPid),
      getyourguide: Boolean(cfg.getyourguidePartnerId),
      booking: Boolean(cfg.bookingAid),
    };
  }
  $('affDisclosure').hidden = !Object.values(state.affiliate).some(Boolean);

  setInterval(async () => {
    if (state.lat == null) return;
    try { state.weather = await fetchWeather(state.lat, state.lon); renderWeather(); renderPlaces(); } catch {}
  }, 10 * 60 * 1000);

  navigator.permissions?.query({ name: 'geolocation' }).then((perm) => {
    perm.onchange = () => { if (perm.state === 'granted' && state.mode !== 'live' && state.mode !== 'manual') startLive(true); };
  }).catch(() => {});

  $('place').textContent = 'Finding you…';
  startLive();
}

init();
