// Paradise Planner frontend — works with Node server.js OR statically (e.g. GitHub Pages).
const $ = (id) => document.getElementById(id);

const state = {
  lat: null, lon: null, label: null,
  here: null,                                  // live GPS fix {lat, lon, acc, t}
  mode: 'locating',                            // locating | live | approx | manual
  weather: null, tz: null, places: [], source: null,
  unit: localStorage.getItem('unit') || (navigator.language === 'en-US' ? 'F' : 'C'),
  filter: 'all', pickId: null,
  backend: false,
  affiliate: {},
};
const RELOAD_AFTER_M = 400;
const MIN_RELOAD_MS = 45_000;

// ---------- weather codes (WMO) ----------
const WMO = {
  0: ['Clear sky', '☀️', '🌙'], 1: ['Mainly clear', '🌤️', '🌙'], 2: ['Partly cloudy', '⛅', '☁️'], 3: ['Overcast', '☁️', '☁️'],
  45: ['Fog', '🌫️'], 48: ['Freezing fog', '🌫️'],
  51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Heavy drizzle', '🌧️'], 56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'], 66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'],
  71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Rain showers', '🌦️'], 81: ['Rain showers', '🌧️'], 82: ['Heavy showers', '⛈️'],
  85: ['Snow showers', '🌨️'], 86: ['Heavy snow showers', '❄️'],
  95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm & hail', '⛈️'], 99: ['Thunderstorm & hail', '⛈️'],
};
const wxInfo = (code, isDay) => {
  const w = WMO[code] || ['Unknown', ''];
  return { text: w[0], icon: (!isDay && w[2]) || w[1] };
};
const isWet = (c) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
const isSnow = (c) => (c >= 71 && c <= 77) || c === 85 || c === 86;

// ---------- utils ----------
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const temp = (c) => (state.unit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`);
const speed = (k) => (state.unit === 'F' ? `${Math.round(k / 1.609)} mph` : `${Math.round(k)} km/h`);
const dist = (km) => (km == null ? '' : state.unit === 'F'
  ? `${(km / 1.609).toFixed(km < 1.6 ? 1 : 0)} mi` : km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);
const stars = (r) => '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r));

const haversineKm = (a, b, c, d) => {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const fmtCoords = (lat, lon) => `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;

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
    region: a.state || a.region || '',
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

const enableAction = { label: 'Enable live GPS', run: () => startLive(true) };
const backAction = { label: 'Back to my location', run: backToLive };

function startLive(userAsked = false) {
  if (!navigator.geolocation || !window.isSecureContext) {
    setStatus('off', window.isSecureContext ? 'GPS not supported' : 'Live GPS requires https://');
    return approxFallback();
  }
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  if (state.mode !== 'manual') setStatus('wait', 'Getting live location…');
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
  setStatus('on', `Live GPS · ±${Math.round(state.here.acc)} m`);
  if (wasApprox) notice('');

  const movedM = state.lat == null ? Infinity : haversineKm(state.lat, state.lon, state.here.lat, state.here.lon) * 1000;
  const due = Date.now() - lastLoadAt > MIN_RELOAD_MS;
  if (first || wasApprox || (movedM > RELOAD_AFTER_M && due)) {
    load(state.here.lat, state.here.lon);
  } else {
    $('coords').textContent = fmtCoords(state.here.lat, state.here.lon);
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPlaces, 1500);
  }
}

function onGeoError(e) {
  clearTimeout(approxTimer);
  if (state.mode === 'manual') return;
  if (e.code === 1) {
    setStatus('off', 'Location blocked — allow in browser settings', enableAction);
  } else {
    setStatus('approx', 'Approximate location', enableAction);
  }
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
    load(48.8584, 2.2945, 'Paris, France');
  }
}

function backToLive() {
  $('searchInput').value = '';
  notice('');
  if (state.here) {
    state.mode = 'live';
    setStatus('on', `Live GPS · ±${Math.round(state.here.acc)} m`);
    load(state.here.lat, state.here.lon);
  } else {
    state.mode = 'locating';
    state.lat = null;
    approxFallback();
    startLive(true);
  }
}

// ---------- weather (Open-Meteo, keyless) ----------
async function fetchWeather(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat, longitude: lon, timezone: 'auto', forecast_days: '2',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day,precipitation',
    daily: 'temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max',
    hourly: 'precipitation_probability',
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
    $('clock').textContent = now.toLocaleTimeString([], { timeZone: tz, hour: '2-digit', minute: '2-digit' });
    const offset = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
      .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value || '';
    $('date').textContent = `${now.toLocaleDateString([], { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' })} · ${offset}`;
  };
  tick();
  clockTimer = setInterval(tick, 1000);
}
function localHour(tz) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
}

// ---------- render weather ----------
function renderWeather() {
  const w = state.weather; if (!w) return;
  const c = w.current, d = w.daily;
  const info = wxInfo(c.weather_code, c.is_day);
  $('wxIcon').textContent = info.icon;
  $('wxTemp').textContent = temp(c.temperature_2m);
  $('wxDesc').textContent = info.text;
  $('wxFeels').textContent = temp(c.apparent_temperature);
  $('wxHL').textContent = `${temp(d.temperature_2m_max[0])} / ${temp(d.temperature_2m_min[0])}`;
  $('wxWind').textContent = speed(c.wind_speed_10m);
  const soon = rainSoon();
  $('wxRain').textContent = soon != null ? `${soon}%` : '—';
  const hm = (s) => s.slice(11, 16);
  $('wxSun').textContent = `↑${hm(d.sunrise[0])} ↓${hm(d.sunset[0])}`;

  let theme = 'day';
  if (c.weather_code >= 95) theme = 'storm';
  else if (isSnow(c.weather_code)) theme = 'snow';
  else if (isWet(c.weather_code)) theme = 'rain';
  else if (!c.is_day) theme = 'night';
  else if (c.weather_code >= 2) theme = 'cloudy';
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
  return { hour, t, wet, snowy, storm, windy, hot, cold, pleasant, night, late, code: c.weather_code };
}

function score(p, ctx) {
  const cls = classify(p);
  const reasons = [];
  let s = 0;

  if (p.rating) {
    s += (p.rating - 3) * 12 + Math.log10(1 + (p.reviews || 0)) * 6;
    if (p.rating >= 4.5) reasons.push(`rated ${p.rating}/5 by ${p.reviews.toLocaleString()} travelers`);
  } else if (p.notability) {
    s += Math.max(0, p.notability - 40) * 1.5;
    if (p.notability >= 58) reasons.push('notable local landmark');
  }

  if (p.distanceKm != null) {
    s -= Math.min(p.distanceKm, 15) * 1.6;
    if (p.distanceKm < 1.2) reasons.push('a short walk away');
  }

  const bad = ctx.wet || ctx.snowy || ctx.storm || ctx.windy || ctx.hot || ctx.cold;
  if (cls.kind === 'indoor') {
    if (bad) {
      s += ctx.storm ? 30 : 22;
      reasons.push(ctx.storm ? 'safe indoors during the storm'
        : ctx.wet ? 'stays dry while it rains' : ctx.snowy ? 'warm while it snows'
        : ctx.hot ? 'cool escape from the heat' : ctx.cold ? 'warm shelter from the cold' : 'out of the wind');
    } else if (ctx.pleasant) s -= 4;
  } else if (cls.kind === 'outdoor') {
    if (ctx.pleasant && !ctx.night) { s += 22; reasons.push(`great ${temp(ctx.t)} weather to be outside`); }
    else if (bad) s -= ctx.storm ? 45 : 25;
    else if (!ctx.night) s += 6;
  } else if (cls.kind === 'mixed') {
    s += bad ? 6 : 8;
  }

  if (ctx.night) {
    if (cls.nightOk) { s += 14; reasons.push(ctx.late ? 'still worth seeing late at night' : 'great in the evening'); }
    else if (cls.kind === 'outdoor') s -= 18;
    else s -= 8;
  } else if (ctx.hour >= 17 && /viewpoint|lookout|beach|bridge|tower|observation|harbou?r|pier/i.test(p.name + p.tags.join(' '))) {
    s += 10; reasons.push('timed nicely for sunset');
  }

  if (p.photo) s += 2;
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
  if (ctx.storm) return 'Stormy out — indoor pick';
  if (ctx.late) return 'Late night pick';
  if (ctx.wet) return 'Rainy weather pick';
  if (ctx.snowy) return 'Snow day pick';
  if (ctx.hot) return 'Beat-the-heat pick';
  if (ctx.cold) return 'Cold weather pick';
  if (ctx.night) return 'Tonight’s pick';
  if (ctx.pleasant) return 'Great weather — outdoor pick';
  return 'Recommended right now';
}

// ---------- links (server /go or static affiliate links) ----------
function mapsUrl(p) {
  const origin = state.mode === 'live' && state.here ? `&origin=${state.here.lat},${state.here.lon}` : '';
  return p.lat != null
    ? `https://www.google.com/maps/dir/?api=1${origin}&destination=${p.lat},${p.lon}`
    : `https://www.google.com/maps/search/${encodeURIComponent(`${p.name} ${state.label?.city || ''}`)}`;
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
  if (to === 'getyourguide') {
    const u = new URL(`https://www.getyourguide.com/s/?q=${encodeURIComponent(q)}`);
    if (cfg.getyourguidePartnerId) {
      u.searchParams.set('partner_id', cfg.getyourguidePartnerId);
      u.searchParams.set('utm_medium', 'online_publisher');
      u.searchParams.set('cmp', camp);
    }
    return u.href;
  }
  if (to === 'booking') {
    const u = new URL(`https://www.booking.com/searchresults.html?ss=${encodeURIComponent(q)}`);
    if (cfg.bookingAid) {
      u.searchParams.set('aid', cfg.bookingAid);
      u.searchParams.set('label', camp);
    }
    return u.href;
  }
  return '#';
}

// ---------- render places ----------
function renderPick(p, ctx) {
  $('pickEyebrow').textContent = headline(ctx);
  if (!p) {
    $('pick').innerHTML = '<p class="desc">No notable places found nearby. Try searching another city.</p>';
    return;
  }
  const why = p.reasons.length ? p.reasons.slice(0, 3).join(' · ') : 'A well-known local spot';
  const kindLabel = p.cls.kind === 'unknown' ? 'Attraction' : p.cls.kind;
  $('pick').innerHTML = `
    <div class="pick-media${p.photo ? ' has-img' : ''}">
      ${p.photo ? `<img src="${esc(p.photo)}" alt="${esc(p.name)}" loading="lazy" />` : `<span class="pick-placeholder">${esc(kindLabel)}</span>`}
    </div>
    <div class="pick-info">
      <h3>${esc(p.name)}</h3>
      <div class="meta">
        ${p.rating ? `<span class="stars">${stars(p.rating)}</span><span>${p.rating} (${p.reviews.toLocaleString()})</span>` : ''}
        ${p.distanceKm != null ? `<span>${dist(p.distanceKm)} away</span>` : ''}
        <span class="badge">${esc(kindLabel)}</span>
        ${p.ranking ? `<span>${esc(p.ranking)}</span>` : ''}
      </div>
      <p class="why">${esc(why.charAt(0).toUpperCase() + why.slice(1))}.</p>
      <p class="desc">${esc(p.description)}</p>
      <div class="actions">
        <a class="btn primary" href="${esc(goUrl('tripadvisor', p))}" target="_blank" rel="noopener sponsored">See on TripAdvisor</a>
        <a class="btn" href="${esc(goUrl('viator', p))}" target="_blank" rel="noopener sponsored">Tours &amp; tickets</a>
        ${state.affiliate.getyourguide ? `<a class="btn" href="${esc(goUrl('getyourguide', p))}" target="_blank" rel="noopener sponsored">GetYourGuide</a>` : ''}
        ${state.affiliate.booking ? `<a class="btn" href="${esc(goUrl('booking', p))}" target="_blank" rel="noopener sponsored">Hotels nearby</a>` : ''}
        <a class="btn" href="${mapsUrl(p)}" target="_blank" rel="noopener">Directions</a>
        <button class="btn ghost" id="shuffleBtn">Next idea →</button>
        ${p.source === 'wikipedia' ? `<a class="btn ghost" href="${esc(p.url)}" target="_blank" rel="noopener">Wikipedia ↗</a>` : ''}
      </div>
    </div>`;
  $('shuffleBtn').onclick = () => shuffle();
}

function renderList(ranked) {
  const items = ranked.filter((p) => p.id !== state.pickId)
    .filter((p) => state.filter === 'all' || p.cls.kind === state.filter || p.cls.kind === 'mixed');
  if (!items.length) { $('list').innerHTML = '<p class="desc">No places match this filter.</p>'; return; }
  $('list').innerHTML = items.map((p) => {
    const fit = p.score > 10 ? 'good' : p.score < -10 ? 'bad' : '';
    const fitLabel = p.score > 10 ? 'Good fit now' : p.score < -10 ? 'Better another time' : 'Open option';
    const kindLabel = p.cls.kind === 'unknown' ? 'Attraction' : p.cls.kind;
    return `
      <article class="card" data-id="${esc(p.id)}" tabindex="0">
        <div class="thumb${p.photo ? ' has-img' : ''}" ${p.photo ? `style="background-image:url('${esc(p.photo)}')"` : ''}>${p.photo ? '' : esc(kindLabel)}</div>
        <div class="body">
          <h4>${esc(p.name)}</h4>
          <div class="meta">
            ${p.rating ? `<span class="stars">${stars(p.rating)}</span>` : ''}
            ${p.distanceKm != null ? `<span>${dist(p.distanceKm)}</span>` : ''}
            <span><i class="fit-dot ${fit}"></i> ${fitLabel}</span>
          </div>
        </div>
      </article>`;
  }).join('');
  $('list').querySelectorAll('.card').forEach((el) => {
    const go = () => { state.pickId = el.dataset.id; renderPlaces(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    el.onclick = go;
    el.onkeydown = (e) => e.key === 'Enter' && go();
  });
}

function renderPlaces() {
  if (!state.weather) return;
  const ctx = context();
  const ranked = rank();
  if (!state.pickId || !ranked.find((p) => p.id === state.pickId)) state.pickId = ranked[0]?.id;
  renderPick(ranked.find((p) => p.id === state.pickId), ctx);
  renderList(ranked);
}

function shuffle() {
  const ranked = rank();
  const top = ranked.slice(0, Math.min(5, ranked.length)).filter((p) => p.id !== state.pickId);
  if (!top.length) return;
  state.pickId = top[Math.floor(Math.random() * top.length)].id;
  renderPlaces();
}

// ---------- main flow ----------
let loadSeq = 0;
async function load(lat, lon, knownName) {
  const seq = ++loadSeq;
  lastLoadAt = Date.now();
  state.lat = lat; state.lon = lon; state.pickId = null;
  $('coords').textContent = fmtCoords(lat, lon);
  $('pick').innerHTML = '<div class="skeleton"></div>';
  $('list').innerHTML = '';

  const [geo, wx, places] = await Promise.allSettled([
    fetchReverse(lat, lon),
    fetchWeather(lat, lon),
    fetchPlaces(lat, lon),
  ]);
  if (seq !== loadSeq) return;

  if (geo.status === 'fulfilled') {
    state.label = geo.value;
    $('place').textContent = [geo.value.city, geo.value.country].filter(Boolean).join(', ');
    document.title = `${geo.value.city} — Paradise Planner`;
  } else {
    $('place').textContent = knownName || 'Somewhere on Earth';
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
    notice('Weather service is unavailable right now.');
  }

  if (places.status === 'fulfilled') {
    state.places = places.value.places || [];
    state.source = places.value.source;
    const label = state.source === 'tripadvisor' ? 'TripAdvisor' : 'Wikipedia';
    $('sourceBadge').textContent = `via ${label}`;
    $('footSource').textContent = label;
    if (places.value.warning) notice(places.value.warning);
  } else {
    state.places = [];
    notice(`Couldn't load nearby places: ${places.reason.message}`);
  }

  if (state.weather) renderPlaces();
  else if (!state.places.length) $('pick').innerHTML = '<p class="desc">Nothing to recommend yet.</p>';
  else { state.weather = { current: { apparent_temperature: 20, weather_code: 1, wind_speed_10m: 0, is_day: 1 }, daily: { precipitation_probability_max: [0] } }; renderPlaces(); }
}

async function init() {
  $('unitBtn').onclick = () => {
    state.unit = state.unit === 'C' ? 'F' : 'C';
    localStorage.setItem('unit', state.unit);
    renderWeather(); renderPlaces();
  };
  $('filters').onclick = (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    state.filter = b.dataset.f;
    $('filters').querySelectorAll('.pill').forEach((c) => c.classList.toggle('active', c === b));
    renderPlaces();
  };
  $('searchForm').onsubmit = async (e) => {
    e.preventDefault();
    const q = $('searchInput').value.trim(); if (!q) return;
    notice('');
    $('place').textContent = 'Searching…';
    try {
      const r = await fetchSearch(q);
      state.mode = 'manual';
      clearTimeout(approxTimer);
      setStatus('manual', `Exploring ${q}`, backAction);
      await load(r.lat, r.lon, r.name);
    } catch (err) {
      notice(err.message);
      $('place').textContent = state.label?.city || 'Unknown';
    }
  };

  // Detect whether we're backed by server.js or hosted statically (e.g. GitHub Pages).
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
