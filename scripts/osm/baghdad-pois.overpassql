/*
  Salam Baghdad — tourism-relevant points of interest in Baghdad, Iraq
  ======================================================================

  Run it in overpass-turbo:  https://overpass-turbo.eu
    1. Paste this whole file into the editor (comments included — Overpass QL accepts them).
    2. Click "Run" (expect 20–90 s; the result is a few thousand elements).
    3. "Export" → "GeoJSON" → download. Ways/relations are exported as points (their centre).

  Run it from the project:   npm run data:osm
    scripts/osm/fetch-osm.mjs sends THIS file unchanged to the Overpass API, then
    categorizes, normalizes, de-duplicates and enriches the result (see scripts/osm/README.md).

  Area: the global [bbox:south,west,north,east] below is the Baghdad urban area, identical to
  BAGHDAD_BBOX in src/lib/types.ts ([west, south, east, north] = [44.22, 33.20, 44.58, 33.47]).
  Every statement inherits it, so no per-statement ({{bbox}}) filter is needed.

  Output: "out center tags" prints the tags plus ONE coordinate per element — the node
  position, or the centre of the bounding box for ways (buildings, parks) and relations
  (multipolygons). No way geometry or member lists are downloaded, which keeps it light.

  Data © OpenStreetMap contributors, available under the Open Database License (ODbL 1.0).
*/
[out:json][timeout:180][bbox:33.20,44.22,33.47,44.58];
(
  // ── Stay: hotels, motels, hostels, guest houses, serviced apartments ────────────────
  nwr["tourism"~"^(hotel|motel|hostel|guest_house|apartment)$"];

  // ── Culture & sights: museums, galleries, attractions, viewpoints, theme parks, zoos ──
  nwr["tourism"~"^(museum|gallery|attraction|viewpoint|theme_park|zoo)$"];

  // ── Eat & drink, arts and entertainment venues, markets, places of worship ─────────
  //    (place_of_worship is filtered to notable ones later: wikidata/wikipedia/name:en/
  //     historic/heritage/tourism tags — Baghdad has thousands of neighbourhood mosques)
  nwr["amenity"~"^(cafe|restaurant|fast_food|food_court|arts_centre|theatre|cinema|marketplace|place_of_worship)$"];

  // ── Heritage: every historic=* feature (monuments, ruins, gates, historic buildings…) ──
  nwr["historic"];

  // ── Green spaces ────────────────────────────────────────────────────────────────────
  nwr["leisure"~"^(park|garden)$"];

  // ── Shopping: malls, department stores, bookshops, gifts, art, crafts, antiques ──────
  nwr["shop"~"^(mall|department_store|books|gift|art|craft|antiques)$"];

  // ── Neighbourhood names (used only to fill the "district" field, not shown as POIs) ──
  node["place"~"^(suburb|neighbourhood|quarter)$"];
);
out center tags;
