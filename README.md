# ❄️ Snowfinder

Live snowfall, history and forecast for any location — cross-checked across many weather models and government sources, with warnings, news and social posts. Defaults to the weather at your IP-detected location.

## Run

No npm, no build step. Python 3 (already on macOS/Linux) is the only requirement:

```bash
python3 server.py        # http://localhost:8000
```

`server.py` serves the app and an `/api/ip` endpoint that detects your location (cached 1 h). You can also just open `index.html` directly — IP detection then falls back to asking public lookup services from the browser.

Deep links: `/?tab=compare`, `/?tab=history`, `/?tab=alerts`, `/?tab=news`.

## Features

- **Live now** — temperature, wind, humidity, snow rate and next-24 h snowfall, cross-checked against other sources.
- **Forecast (7/10 days)** — click a day to see its hourly chart; each day shows snowfall and ensemble chance.
- **Compare** — chance of snow per day from ~80 ensemble runs (≥1 cm, ≥10 cm, likely range), MET Norway estimate, 10-year climate odds, and 7 weather models side by side.
- **History** — last 7 days, last 8 seasons, typical monthly snowfall (10-year ERA5).
- **Warnings** — official US (NWS) and Canada (Environment Canada) alerts, model-based heavy-snow / wind / cold flags, and links to your country's official service.
- **News & social** — recent snow news and Reddit posts (lazy-loaded).
- **Search** — dropdown shows live temperature and 3-day snow for each result.

## Data sources

| Source | Used for |
|---|---|
| Open-Meteo (best model, 7 models, ensemble, ERA5 archive, geocoding) | live, forecast, chances, history |
| MET Norway (government) | independent forecast + live check |
| US National Weather Service (government) | alerts, forecast text, station observations |
| Environment Canada (government) | alerts |
| GDELT, Reddit | news and social posts |

## Speed

Parallel requests with in-flight de-duplication and TTL caching, per-card progressive rendering, last location shown instantly while IP detection confirms it, and slow/optional sources (archive, news, social) loaded lazily.

## Limits

- Official alert feeds are built in for the US and Canada only; other countries get links to their national service.
- IP → location needs a geolocation database; the server queries free services and caches the result.
- GDELT/Reddit may rate-limit or block browser requests; the page marks unavailable sources with ✗.

## Project layout

```
index.html        markup
style/style.css   styles
script/app.js     data fetching + rendering
server.py         stdlib dev server + /api/ip
```

## Author

Created and developed by **[Aakash Padhiyar](https://aakashpadhiyar.github.io/)**.
