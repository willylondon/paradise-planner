// Paradise Planner — zero-dependency Node server.
// Serves the static frontend and proxies APIs that need a key or a User-Agent.
import http from 'node:http';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile(); } catch { /* no .env file — that's fine */ }

const PORT = Number(process.env.PORT) || 3000;
const TA_KEY = process.env.TRIPADVISOR_API_KEY || '';
const TA_REFERER = process.env.TRIPADVISOR_REFERER || '';
const UA = 'ParadisePlanner/1.0 (personal trip planner)';

// Affiliate IDs (all optional). See .env.example.
const env = (k, d = '') => (process.env[k] || d).trim();
const CAMPAIGN = env('AFFILIATE_CAMPAIGN', 'paradise-planner');
const STATS_TOKEN = env('STATS_TOKEN');
const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

// ---------- helpers ----------
const cache = new Map();
const TTL = 15 * 60 * 1000;
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function getJSON(url, headers = {}) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
  return r.json();
}

function haversineKm(a, b, c, d) {
  const R = 6371, toR = (x) => (x * Math.PI) / 180;
  const dLat = toR(c - a), dLon = toR(d - b);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a)) * Math.cos(toR(c)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const round = (n, p = 3) => Number(Number(n).toFixed(p));

// ---------- geocoding (OpenStreetMap Nominatim) ----------
async function reverseGeocode(lat, lon) {
  const d = await getJSON(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=10&accept-language=en`
  );
  const a = d.address || {};
  return {
    city: a.city || a.town || a.village || a.municipality || a.county || a.state || d.name || 'Unknown place',
    region: a.state || a.region || '',
    country: a.country || '',
    countryCode: (a.country_code || '').toUpperCase(),
  };
}

async function searchPlace(q) {
  const d = await getJSON(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=${encodeURIComponent(q)}`
  );
  if (!d.length) return null;
  return { lat: +d[0].lat, lon: +d[0].lon, name: d[0].display_name };
}

// ---------- attractions: TripAdvisor Content API ----------
async function tripAdvisorPlaces(lat, lon) {
  const base = 'https://api.content.tripadvisor.com/api/v1';
  const h = TA_REFERER ? { Referer: TA_REFERER } : {};
  const q = (p) => `${base}${p}${p.includes('?') ? '&' : '?'}key=${TA_KEY}&language=en`;

  const near = await getJSON(q(`/location/nearby_search?latLong=${lat},${lon}&category=attractions&radiusUnit=km`), h);
  if (near.error) throw new Error(near.error.message || 'TripAdvisor error');
  const list = (near.data || []).slice(0, 10);

  return Promise.all(list.map(async (n) => {
    const [d, ph] = await Promise.all([
      getJSON(q(`/location/${n.location_id}/details?currency=USD`), h).catch(() => ({})),
      getJSON(q(`/location/${n.location_id}/photos?limit=1`), h).catch(() => ({})),
    ]);
    const tags = [
      d.category?.name,
      ...(d.subcategory || []).map((s) => s.name),
      ...(d.groups || []).flatMap((g) => [g.name, ...(g.categories || []).map((c) => c.name)]),
    ].filter(Boolean);
    const plat = +d.latitude, plon = +d.longitude;
    const img = ph.data?.[0]?.images;
    return {
      id: `ta-${n.location_id}`,
      name: d.name || n.name,
      lat: plat || null, lon: plon || null,
      distanceKm: plat ? haversineKm(lat, lon, plat, plon) : n.distance ? +n.distance : null,
      rating: d.rating ? +d.rating : null,
      reviews: d.num_reviews ? +d.num_reviews : 0,
      ranking: d.ranking_data?.ranking_string || null,
      description: d.description || '',
      tags,
      address: n.address_obj?.address_string || d.address_obj?.address_string || '',
      url: d.web_url || `https://www.tripadvisor.com/Search?q=${encodeURIComponent(n.name)}`,
      photo: img?.large?.url || img?.medium?.url || null,
      source: 'tripadvisor',
    };
  }));
}

// ---------- attractions: Wikipedia geosearch (keyless fallback) ----------
const JUNK = /(school|college|universit|academ|station|railway(?! museum)|metro|subway|neighbou?rhood|district|parish|human settlement|village|\btown in|city in|city of|capital|largest city|county|municipality|company|corporation|bank|financial|stock exchange|court|embassy|diplomatic|ministry|government|police|gendarmerie|armed forces|military|institution|street in|road|highway|hospital|apartment|office|census|electoral|constituency|ward|airport|disambiguation|bus |hotel|residential|residence|building in|former|defunct|demolished|destroyed|radio|television|newspaper|magazine|accident|derailment|disaster|attack|bombing|battle|emirate|kingdom|dynasty|in roman times|timeline|list of|history of|election|club \(|sports club|football|footballer|politician|people|person|born|record label|publisher|organi[sz]ation|association|foundation|charity|law firm|headquarters|software|studio|photograph|painting by|song|film|novel|album|skyscraper|office tower|time ball|prison|correctional|jail|detention|research|think tank|policy|institute|agency|authority)/i;
const JUNK_TITLE = /^(list of|timeline of|history of|\d{4} )|(station|embassy|consulate|hospital|school|university|academy)\b/i;
const GOOD = /(museum|gallery|park|garden|square|plaza|monument|memorial|castle|palace|cathedral|church|basilica|temple|shrine|mosque|synagogue|monastery|abbey|convent|tower|bridge|beach|viewpoint|lookout|zoo|aquarium|theatre|theater|opera|market|landmark|historic site|statue|fountain|funicular|lift|lake|waterfall|island|fort|ruins|national|botanical|observatory|boulevard|promenade|arch|gate|intersection)/i;

const WP = 'https://en.wikipedia.org/w/api.php?';

// MediaWiki query with one retry on rate-limit, following `continue` up to maxRounds.
async function wikiQuery(params, maxRounds = 1) {
  const pages = new Map();
  let cont = {};
  for (let i = 0; i < maxRounds; i++) {
    const url = WP + new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params, ...cont });
    let d;
    try { d = await getJSON(url); }
    catch (e) {
      if (!String(e.message).startsWith('429')) throw e;
      await new Promise((r) => setTimeout(r, 1500));
      d = await getJSON(url);
    }
    for (const p of d.query?.pages || []) {
      const prev = pages.get(p.pageid) || {};
      pages.set(p.pageid, { ...prev, ...p, thumbnail: p.thumbnail || prev.thumbnail, extract: p.extract || prev.extract });
    }
    if (!d.continue) break;
    cont = d.continue;
  }
  return [...pages.values()];
}

async function wikipediaPlaces(lat, lon) {
  // 1) The 100 nearest articles within 10 km: coordinates, short description, article size.
  const nearby = await wikiQuery({
    generator: 'geosearch', ggscoord: `${lat}|${lon}`, ggsradius: '10000', ggslimit: '100',
    prop: 'coordinates|description|info', colimit: 'max',
  });

  const candidates = nearby
    .filter((p) => p.coordinates?.length && !JUNK_TITLE.test(p.title) && !JUNK.test(p.description || ''))
    .map((p) => {
      const c = p.coordinates[0];
      // Article length is a good notability proxy (1 request, no rate-limited pageview API).
      let notability = Math.log10(1 + (p.length || 0)) * 10;
      if (GOOD.test(`${p.title} ${p.description || ''}`)) notability += 8;
      return { p, c, notability, distanceKm: haversineKm(lat, lon, c.lat, c.lon) };
    })
    .sort((a, b) => b.notability - a.notability)
    .slice(0, 20);

  if (!candidates.length) return [];

  // 2) Photos + intro text for the top 20.
  const details = await wikiQuery({
    pageids: candidates.map((x) => x.p.pageid).join('|'),
    prop: 'pageimages|extracts', piprop: 'thumbnail', pithumbsize: '640', pilimit: 'max',
    exintro: '1', explaintext: '1', exsentences: '2', exlimit: 'max',
  }, 2).catch(() => []);
  const byId = new Map(details.map((d) => [d.pageid, d]));

  return candidates.map(({ p, c, notability, distanceKm }) => {
    const d = byId.get(p.pageid) || {};
    return {
      id: `wp-${p.pageid}`,
      name: p.title,
      lat: c.lat, lon: c.lon,
      distanceKm,
      rating: null, reviews: 0, notability: Math.round(notability),
      ranking: null,
      description: d.extract || p.description || '',
      tags: p.description ? [p.description] : [],
      address: '',
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
      photo: d.thumbnail?.source || null,
      source: 'wikipedia',
    };
  });
}

async function getPlaces(lat, lon) {
  if (TA_KEY) {
    try {
      const places = await tripAdvisorPlaces(lat, lon);
      if (places.length) return { source: 'tripadvisor', places };
    } catch (e) {
      const places = await wikipediaPlaces(lat, lon);
      return { source: 'wikipedia', warning: `TripAdvisor unavailable (${e.message}); showing Wikipedia results.`, places };
    }
  }
  return { source: 'wikipedia', places: await wikipediaPlaces(lat, lon) };
}

// ---------- affiliate links ----------
// Each partner: which domains we may redirect to, a default search page, and how to add tracking.
const PARTNERS = {
  tripadvisor: {
    name: 'TripAdvisor', program: 'CJ Affiliate',
    enabled: () => Boolean(env('TRIPADVISOR_CJ_PID') && env('TRIPADVISOR_CJ_AID')),
    allow: /(^|\.)tripadvisor\.[a-z.]+$/i,
    search: (q) => `https://www.tripadvisor.com/Search?q=${encodeURIComponent(q)}`,
    track: (dest) => `https://${env('CJ_DOMAIN', 'www.anrdoezrs.net')}/click-${env('TRIPADVISOR_CJ_PID')}-${env('TRIPADVISOR_CJ_AID')}`
      + `?url=${encodeURIComponent(dest.href)}&sid=${encodeURIComponent(CAMPAIGN)}`,
  },
  viator: {
    name: 'Viator', program: 'Viator Partner Program',
    enabled: () => Boolean(env('VIATOR_PID')),
    allow: /(^|\.)viator\.com$/i,
    search: (q) => `https://www.viator.com/searchResults/all?text=${encodeURIComponent(q)}`,
    track: (dest) => withParams(dest, { pid: env('VIATOR_PID'), mcid: env('VIATOR_MCID', '42383'), medium: 'link', campaign: CAMPAIGN }),
  },
  getyourguide: {
    name: 'GetYourGuide', program: 'GetYourGuide Partner Program',
    enabled: () => Boolean(env('GETYOURGUIDE_PARTNER_ID')),
    allow: /(^|\.)getyourguide\.[a-z.]+$/i,
    search: (q) => `https://www.getyourguide.com/s/?q=${encodeURIComponent(q)}`,
    track: (dest) => withParams(dest, { partner_id: env('GETYOURGUIDE_PARTNER_ID'), utm_medium: 'online_publisher', cmp: CAMPAIGN }),
  },
  booking: {
    name: 'Booking.com', program: 'Booking.com Affiliate Partner',
    enabled: () => Boolean(env('BOOKING_AID')),
    allow: /(^|\.)booking\.com$/i,
    search: (q) => `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(q)}`,
    track: (dest) => withParams(dest, { aid: env('BOOKING_AID'), label: CAMPAIGN }),
  },
};

function withParams(url, params) {
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.href;
}

function safeDest(partner, raw) {
  try {
    const d = new URL(raw);
    return d.protocol === 'https:' && partner.allow.test(d.hostname) ? d : null; // no open redirects
  } catch { return null; }
}

function affiliateUrl(kind, q, exact) {
  const partner = PARTNERS[kind];
  if (!partner) return null;
  const dest = safeDest(partner, exact) || new URL(partner.search(q));
  return partner.enabled() ? partner.track(dest) : dest.href;
}

const affiliateStatus = () => Object.fromEntries(Object.entries(PARTNERS).map(([k, p]) => [k, p.enabled()]));

const DATA = process.env.VERCEL ? '/tmp/paradise-data' : join(dirname(fileURLToPath(import.meta.url)), 'data');
const CLICKS = join(DATA, 'clicks.jsonl');
async function logClick(to, place, city, tracked, url) {
  const entry = { t: new Date().toISOString(), to, place, city, tracked, url };
  if (process.env.VERCEL) console.log(JSON.stringify({ event: 'affiliate_click', ...entry }));
  try {
    await mkdir(DATA, { recursive: true });
    await appendFile(CLICKS, JSON.stringify(entry) + '\n');
  } catch (e) { console.error('click log failed', e.message); }
}

async function statsPage() {
  let rows = [];
  try {
    rows = (await readFile(CLICKS, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch { /* no clicks yet */ }
  const h = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const since = (days) => rows.filter((r) => Date.now() - Date.parse(r.t) < days * 864e5);
  const count = (list, key) => Object.entries(list.reduce((m, r) => ((m[key(r)] = (m[key(r)] || 0) + 1), m), {}))
    .sort((a, b) => b[1] - a[1]);
  const table = (title, pairs) => `<h2>${title}</h2><table>${pairs.slice(0, 25).map(([k, v]) => `<tr><td>${h(k)}</td><td>${v}</td></tr>`).join('') || '<tr><td>No clicks yet</td></tr>'}</table>`;
  const partners = Object.entries(PARTNERS).map(([k, p]) =>
    `<tr><td>${p.name}</td><td>${p.program}</td><td>${p.enabled() ? '✅ tracking' : '⚠️ no ID set — clicks earn nothing'}</td></tr>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Affiliate stats</title>
<style>body{font:15px system-ui;max-width:900px;margin:30px auto;padding:0 16px;color:#222}table{border-collapse:collapse;width:100%;margin-bottom:20px}td{border-bottom:1px solid #eee;padding:6px 8px}td:last-child{text-align:right}.k{display:flex;gap:16px}.k div{flex:1;background:#f4f6fa;border-radius:12px;padding:14px}.k b{font-size:1.8em;display:block}</style>
<h1>🌴 Paradise Planner — affiliate clicks</h1>
<div class="k"><div><b>${since(1).length}</b>last 24 h</div><div><b>${since(7).length}</b>last 7 days</div><div><b>${since(30).length}</b>last 30 days</div><div><b>${rows.length}</b>all time</div></div>
<h2>Programs</h2><table>${partners}</table>
${table('Clicks by partner (30 days)', count(since(30), (r) => PARTNERS[r.to]?.name || r.to))}
${table('Top places (30 days)', count(since(30), (r) => `${r.place}${r.city ? ' — ' + r.city : ''}`))}
${table('Top cities (30 days)', count(since(30), (r) => r.city || 'unknown'))}
<p style="color:#888">Clicks are what this app sent. Commissions and conversions appear in each partner's own dashboard.</p>`;
}

// ---------- HTTP ----------
function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function coords(u) {
  const lat = parseFloat(u.searchParams.get('lat'));
  const lon = parseFloat(u.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [round(lat), round(lon)];
}

export async function handleRequest(req, res) {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (u.pathname === '/api/config') {
      return send(res, 200, { tripadvisor: Boolean(TA_KEY), affiliate: affiliateStatus() });
    }

    // Affiliate redirect: /go?to=tripadvisor|viator&q=<search>&url=<optional exact page>&place=<name>
    if (u.pathname === '/go') {
      const target = affiliateUrl(u.searchParams.get('to'), u.searchParams.get('q') || '', u.searchParams.get('url') || '');
      if (!target) return send(res, 400, { error: 'Bad link' });
      logClick(u.searchParams.get('to'), u.searchParams.get('place') || u.searchParams.get('q'), u.searchParams.get('city') || '', PARTNERS[u.searchParams.get('to')].enabled(), target);
      res.writeHead(302, { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer-when-downgrade' });
      return res.end();
    }

    // Click stats: /stats?token=STATS_TOKEN
    if (u.pathname === '/stats') {
      if (!STATS_TOKEN || u.searchParams.get('token') !== STATS_TOKEN) {
        return send(res, 403, 'Set STATS_TOKEN in .env, then open /stats?token=<your token>', 'text/plain; charset=utf-8');
      }
      return send(res, 200, await statsPage(), 'text/html; charset=utf-8');
    }

    if (u.pathname === '/api/reverse') {
      const c = coords(u); if (!c) return send(res, 400, { error: 'Bad coordinates' });
      return send(res, 200, await cached(`rev:${c}`, () => reverseGeocode(...c)));
    }
    if (u.pathname === '/api/search') {
      const q = (u.searchParams.get('q') || '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      const r = await cached(`search:${q.toLowerCase()}`, () => searchPlace(q));
      return r ? send(res, 200, r) : send(res, 404, { error: `Couldn't find "${q}"` });
    }
    if (u.pathname === '/api/places') {
      const c = coords(u); if (!c) return send(res, 400, { error: 'Bad coordinates' });
      return send(res, 200, await cached(`places:${c}`, () => getPlaces(...c)));
    }

    // static files
    const rel = normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(PUBLIC, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
    const data = await readFile(file);
    return send(res, 200, data, MIME[extname(file)] || 'application/octet-stream');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EISDIR') return send(res, 404, 'Not found', 'text/plain');
    console.error(e);
    return send(res, 502, { error: e.message });
  }
}

export default handleRequest;

if (!process.env.VERCEL) {
  const server = http.createServer(handleRequest);
  server.listen(PORT, () => {
    console.log(`🌴 Paradise Planner running at http://localhost:${PORT}`);
    console.log(TA_KEY ? '   TripAdvisor API: enabled' : '   TripAdvisor API: no key — using Wikipedia for nearby places');
    console.log(`   Affiliate: ${Object.values(PARTNERS).map((p) => `${p.name} ${p.enabled() ? 'ON' : 'off'}`).join(' · ')}`);
    if (STATS_TOKEN) console.log(`   Click stats: http://localhost:${PORT}/stats?token=${STATS_TOKEN}`);
  });
}
