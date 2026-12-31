# 🌴 Paradise Planner

A web app that **follows your live GPS location**, shows your **local time** and **live weather**, finds nearby attractions, and **recommends the best place to visit right now**. Partner links earn you **TripAdvisor / Viator affiliate commission**.

## Run locally

```bash
git clone https://github.com/willylondon/paradise-planner.git
cd paradise-planner
npm start          # or: node server.js
# open http://localhost:3000 and allow location access
```

You need Node 20.12 or newer. There are no dependencies to install.

## Deployment

- **GitHub Pages (automatic):** Every push to `main` deploys `public/` via `.github/workflows/pages.yml` with HTTPS (so live GPS works on phones). For static hosting, set your public affiliate IDs in `public/config.js`.
- **Node backend (Render / Railway / Fly):** Includes `render.yaml` for one-click Node deployment if you want server-side `/stats` click tracking and a private `TRIPADVISOR_API_KEY`. Set env vars from `.env.example`.

## Live location (geotagging)

- The app uses `navigator.geolocation.watchPosition` with high accuracy, so you never type a location.
- A status pill shows the state: 🟢 **Live ±accuracy**, 🟡 approximate (IP-based, shown while GPS starts or if GPS is unavailable), 🔴 blocked, or 🔵 exploring another city (with a **Back to my location** button).
- As you move, distances update live. After you've moved **400 m** (at most once every 45 s), it fetches new nearby places, weather and a new recommendation.
- Directions start from your live position.
- **On a phone:** browsers only allow GPS on `https://` or `localhost`. Deploy the app behind HTTPS, or use a tunnel such as `cloudflared tunnel --url http://localhost:3000`, then open the https URL on your phone.

## Affiliate setup (how you earn)

Copy `.env.example` to `.env`, fill in your IDs, and restart. Every partner link goes through the server's `/go` redirect. The server adds your tracking, logs each click to `data/clicks.jsonl`, and only allows redirects to tripadvisor/viator domains.

| Button | Program | `.env` keys |
| --- | --- | --- |
| 🦉 See on TripAdvisor | TripAdvisor affiliate program on **CJ Affiliate** (cj.com) | `TRIPADVISOR_CJ_PID`, `TRIPADVISOR_CJ_AID` |
| 🎟️ Tours & tickets | **Viator Partner Program** (TripAdvisor's tours & activities company) | `VIATOR_PID` (`VIATOR_MCID` defaults to 42383) |
| 🧭 GetYourGuide | **GetYourGuide Partner Program** (shown when ID is set) | `GETYOURGUIDE_PARTNER_ID` |
| 🏨 Hotels nearby | **Booking.com Affiliate Partner** (shown when ID is set) | `BOOKING_AID` |

Set `STATS_TOKEN` in `.env` to view your click dashboard at `/stats?token=<your-token>`. When any affiliate ID is set, an affiliate disclosure appears in the footer, as the FTC and the programs require.

## TripAdvisor Content API (optional, separate from affiliate)

Set `TRIPADVISOR_API_KEY` (https://www.tripadvisor.com/developers) to get nearby attractions with TripAdvisor ratings, review counts, rankings and photos. With the key, the TripAdvisor button links straight to the attraction's page. Without it, places come from Wikipedia and the button opens a TripAdvisor search.

## Sources

| Feature | Source |
| --- | --- |
| Location | Browser GPS (live), with IP lookup (ipwho.is) as a fallback |
| City name / search | OpenStreetMap Nominatim |
| Weather, sunrise/sunset, timezone | Open-Meteo (no key needed) |
| Places | TripAdvisor Content API, or Wikipedia geosearch |

**How places are ranked:** popularity, minus distance, plus weather fit (indoor places score higher in rain, snow, storms, heat or cold; outdoor places score higher in pleasant weather), plus time of day, with a penalty for showing lots of the same kind of place.
