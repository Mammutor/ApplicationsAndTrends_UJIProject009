# OpenStreetMap pipeline

```bash
npm run data:osm            # Overpass (cached in data/osm/cache/) → classify → enrich → write files
npm run data:osm:offline    # rebuild from the cache only, no network
node scripts/osm/fetch-osm.mjs --no-enrich   # skip Wikipedia / Commons lookups
```

## Using the query in overpass-turbo

1. Open <https://overpass-turbo.eu> and paste the whole of
   [`baghdad-pois.overpassql`](baghdad-pois.overpassql). The comments are valid Overpass QL.
2. Click **Run**. The query uses a global bounding box for the Baghdad urban area
   (`33.20,44.22,33.47,44.58`), so it does not depend on the current map view.
3. Click **Export → GeoJSON** to download the raw result. Ways and relations are exported as
   their centre point (`out center`).

The script sends exactly this file to the Overpass API (`overpass-api.de`, falling back to
`overpass.kumi.systems` and `maps.mail.ru`).

## What the pipeline does

| Step | Details |
|---|---|
| Classify | [`categorize.mjs`](categorize.mjs) maps tags to the 11 app categories and a readable type ("Shisha café", "Fish & masgouf", "Historic mosque"…). Precedence and every word list are documented at the top of the file; tests in `categorize.test.mjs` |
| Quality gates | named places only, generic names dropped ("مطعم", "Coffee shop"), closed places dropped, fast food only with `name:en`/`cuisine`/`brand`, places of worship only when notable (`wikidata`, `wikipedia`, `name:en`, `historic`, `heritage` or `tourism`), misused tags (e.g. `tourism=viewpoint` on police stations) kept only with evidence or a matching keyword |
| Normalize | English/Latin display name + Arabic name, address, phone, website (https), opening hours, stars, Wi-Fi, wheelchair; district = nearest `place=suburb/neighbourhood/quarter` within 3 km; field lengths of the ArcGIS schema |
| De-duplicate | same folded name within 60 m → the richer element is kept and gaps are merged |
| Enrich | places with `wikidata`/`wikipedia`: first sentences of the English Wikipedia summary, Wikipedia link, an 800 px Wikimedia Commons photo with `Photo: <author> / <licence> via Wikimedia Commons` |
| Landmarks | 12 story-map chapters, matched to OSM through their Wikipedia article (coordinates from OSM, cross-checked against Wikipedia) |

## Outputs

| File | Use |
|---|---|
| `public/data/baghdad-pois.geojson` | app seed (demo mode); empty properties omitted, with `metadata` (counts, licence, timestamp) |
| `public/data/landmarks.json` | story-map chapters for the hub |
| `data/arcgis/baghdad_pois.csv` | ArcGIS import, every schema column + `longitude`, `latitude` (UTF-8 BOM) |
| `data/arcgis/baghdad_pois.geojson` | ArcGIS import, every schema column (null when empty) |
| `data/osm/summary.json` | counts per category/type, exclusion reasons, enrichment statistics |

## Licences

OSM data is © OpenStreetMap contributors under the ODbL 1.0: keep the attribution (shown in the app
footer and map). Descriptions are adapted from Wikipedia (CC BY-SA 4.0). Each photo keeps its own
Commons licence, stored in `image_credit` and shown on the photo.
