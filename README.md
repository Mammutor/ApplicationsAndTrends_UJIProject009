# Salam Baghdad — سلام بغداد

A touristic points-of-interest platform for **Baghdad, Iraq**: a public map of hotels, hostels,
cafés, restaurants, heritage sites and more; a Survey123-style form to propose new places; a
restricted manager console that decides what is published; and a hub / story-map website that
presents the project. One lightweight static app (**Vite + TypeScript + MapLibre GL JS**) in
**one Docker container**, with **ArcGIS Online** as the data backend and a self-contained demo mode.

![Public map with a POI popup](docs/screenshots/map-popup.jpg)

| Hub / story map | Submission form | Manager console |
|---|---|---|
| ![Hub](docs/screenshots/hub.jpg) | ![Form](docs/screenshots/form.jpg) | ![Manager](docs/screenshots/manager.jpg) |

## The four parts

| Part | URL | Access | What it does |
|---|---|---|---|
| **Touristic app** | `/map/` | public | 2,500+ OpenStreetMap places, a distinct pin per category, clustering, search (English + Arabic), category filters with counts, legend, high-contrast basemap (+ Streets / Dark / Satellite), popups with photos, hours, phone, website, directions and share links; bottom sheet on phones; deep links `/map/#poi=<id>`, `/map/?cat=hotel,cafe&q=…` |
| **Submission form** | `/submit/` (also embedded in the hub) | public | 5-step wizard: category → location on a map (drag pin / use my location, duplicate hint) → details & photo → private contact details & consent → review. Validation, autosaved draft, reference number. New places are stored as **pending** and are not public |
| **Manager console** | `/manager/` | restricted (ArcGIS sign-in; passcode in demo) | KPIs, tabs *Pending / Public / Rejected / All*, list + map with status symbols, detail drawer with the **private** submitter data and photo; *Approve & publish*, *Reject* (with reason), *Unpublish*, *Edit*, *Delete*; every item shows **Public / Not public**; shortcuts J/K/A/R/E |
| **Hub / story map** | `/` | public | Hero over a live map, history of Baghdad, scroll-driven **story map** through 12 landmarks (texts from Wikipedia, photos from Wikimedia Commons), the solution and its data flow, categories with live counts, how it works, benefits, **"Be part of our solution" with the embedded form**, FAQ |

The workflow: **form → pending (private) → manager approves → appears in the touristic app.**

## Quick start

```bash
docker compose up -d --build        # http://localhost:8080
```

Without configuration the app runs in **demo mode**. It loads the bundled OpenStreetMap data, and
submissions and manager decisions are stored in your browser. Open the manager at
<http://localhost:8080/manager/> (demo passcode: `baghdad`). Keep `/map/` open in another tab and
watch approved places appear.

Without Compose: `docker build -t salam-baghdad . && docker run --rm -p 8080:8080 salam-baghdad`.

## ArcGIS Online backend

The backend is one hosted feature layer, `Baghdad_POI`, plus two views:

| Endpoint | Sharing | Operations | Used by |
|---|---|---|---|
| `Baghdad_POI` | your organization only | query / update / delete | manager console (OAuth token) |
| `Baghdad_POI_public` | everyone | query only, `status = 'approved'`, private fields hidden | map, hub |
| `Baghdad_POI_submit` | everyone | **add only**, `status` hidden (defaults to `pending`) | form, optional Survey123 |

**Which table to create and with which fields (31 fields with types, lengths and domains), how to
set it up (automated Python script or step by step in the UI), OAuth, Survey123 and a test
checklist: [docs/ARCGIS_SETUP.md](docs/ARCGIS_SETUP.md).**
Machine-readable schema: [arcgis/schema.json](arcgis/schema.json). Import files with the
OpenStreetMap data in exactly that schema: `data/arcgis/baghdad_pois.csv` and `.geojson`.

Then fill in `.env` (copy [.env.example](.env.example)) and restart the container:

```ini
DATA_MODE=arcgis
ARCGIS_CLIENT_ID=<OAuth app client id>
ARCGIS_POI_LAYER_URL=https://services.arcgis.com/<org>/arcgis/rest/services/Baghdad_POI/FeatureServer/0
ARCGIS_PUBLIC_LAYER_URL=https://services.arcgis.com/<org>/arcgis/rest/services/Baghdad_POI_public/FeatureServer/0
ARCGIS_SUBMIT_LAYER_URL=https://services.arcgis.com/<org>/arcgis/rest/services/Baghdad_POI_submit/FeatureServer/0
```

Configuration is injected at container start (`/config.js`), so the same image serves demo and ArcGIS mode.

| Variable | Default | Meaning |
|---|---|---|
| `DATA_MODE` | auto | `demo`, `arcgis`, or empty (ArcGIS when the public layer URL is set) |
| `ARCGIS_PORTAL_URL` | `https://www.arcgis.com/sharing/rest` | portal for sign-in |
| `ARCGIS_CLIENT_ID` | — | OAuth 2.0 (PKCE) app for the manager sign-in |
| `ARCGIS_POI_LAYER_URL` / `_PUBLIC_` / `_SUBMIT_` | — | the three endpoints above |
| `ARCGIS_API_KEY` | — | optional, only for Esri vector basemaps |
| `SURVEY123_URL` | — | optional link to an equivalent Survey123 form |
| `MANAGER_DEMO_PASSCODE` | `baghdad` | demo-mode manager passcode |
| `DEFAULT_BASEMAP` | `light` | `light`, `streets`, `dark`, `satellite` |
| `REFRESH_INTERVAL_SEC` | `120` | data refresh in ArcGIS mode (0 = off) |

## Data from OpenStreetMap (Overpass)

The places come from the Overpass query in
[scripts/osm/baghdad-pois.overpassql](scripts/osm/baghdad-pois.overpassql). You can paste it into
<https://overpass-turbo.eu> unchanged. `npm run data:osm` runs the same query and then:
- classifies and filters the results for tourism relevance (named places only, notable places of
  worship only, no unbranded kiosks, no misused tags);
- fills districts and removes duplicates;
- enriches notable places with Wikipedia descriptions and Wikimedia Commons photos (with credits);
- writes the app seed, the ArcGIS import files and the story-map landmarks.

Details: [scripts/osm/README.md](scripts/osm/README.md).
Current data: 2,517 places (1,311 restaurants, 425 cafés, 215 hotels, 13 hostels/guesthouses,
193 mosques & shrines, 184 markets & shops, 58 heritage sites, 51 parks, 40 attractions, 27 museums).

## Development

```bash
npm install
npm run dev          # http://localhost:5173 (/, /map/, /submit/, /manager/)
npm test             # Vitest: mapping, privacy, review workflow, ArcGIS helpers, OSM categorizer, safe HTML
npm run build        # type-check + production build into dist/
```

For ArcGIS mode during development, put `VITE_`-prefixed variables in `.env.local`
(e.g. `VITE_ARCGIS_PUBLIC_LAYER_URL=…`). An end-to-end smoke test (submit → manager approves →
public) is in [scripts/e2e.mjs](scripts/e2e.mjs).

## Architecture

```
index.html, map/, submit/, manager/   one HTML entry per page (Vite multi-page app)
src/lib/        types, runtime config, category registry, Tabler icon registry, safe-HTML helpers
src/styles/     design system (tokens, components)          → docs/DESIGN_SYSTEM.md
src/ui/         header, footer, toasts, dialogs, badges, page shell
src/map/        MapLibre: basemaps, category pins, clustered POI layer, popups, location picker → src/map/README.md
src/data/       data services: demo (seed + browser storage) and ArcGIS (REST)          → src/data/README.md
src/auth/       manager sign-in: ArcGIS OAuth 2.0 PKCE / username+password, demo passcode
src/features/submit-form/   the wizard (used by /submit/ and the hub)
src/pages/      page entry modules
scripts/osm/    Overpass → GeoJSON/CSV pipeline        arcgis/  schema.json + setup_arcgis.py
docker/         nginx config + config.js generator     docs/    ARCHITECTURE.md, ARCGIS_SETUP.md
```

Full specification: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Stack:** Vite 8, TypeScript 5.9 (no UI framework), MapLibre GL JS 6 (renders Arabic natively),
Tabler Icons (one icon family for UI, legend and map pins), self-hosted Inter / Fraunces / Noto Kufi
Arabic fonts, `@esri/arcgis-rest-js`, nginx (unprivileged) — final image ≈ 66 MB.

**Security & privacy**
- All data-derived markup goes through an auto-escaping HTML template, and URLs are restricted to
  http(s)/mailto/tel. The end-to-end test injects HTML and a `javascript:` link and verifies neither works.
- Private submitter fields never reach public pages: the public ArcGIS view hides them, and the
  services strip them again in code.
- The form cannot publish anything itself: `status` is hidden in the submit view.
- OAuth uses PKCE, so no secret ships to the browser.
- nginx sends a strict Content-Security-Policy and runs as a non-root user.

## Credits

Places © OpenStreetMap contributors (ODbL 1.0) · basemaps OpenFreeMap / © OpenMapTiles · satellite
imagery Esri, Vantor (Maxar), Earthstar Geographics · descriptions adapted from Wikipedia (CC BY-SA
4.0) · photos from Wikimedia Commons (credit on every photo) · icons Tabler Icons (MIT) · MapLibre
GL JS (BSD-3). Final Project 009 · Applications and Trends.
