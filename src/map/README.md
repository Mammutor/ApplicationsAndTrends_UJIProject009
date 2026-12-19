# Map core (`src/map`)

Everything map-related. Importing from `src/map` also loads the MapLibre CSS and our map styles.

## createMap

```ts
const map = await createMap(el, {
  basemap: 'light',                         // light | streets | dark | satellite (default from config)
  zoom: 12, center: BAGHDAD_CENTER,         // or bounds: [w, s, e, n]
  interactive: true, cooperativeGestures: false,
  controls: { navigation: true, geolocate: true, basemapSwitcher: true, resetView: true, scale: true, fullscreen: false }, // or false
  markers: { statuses: 'all' },             // pre-rasterize manager status pins
  maxBounds: BAGHDAD_MAX_BOUNDS,            // null = unlimited
});
```

Resolves after the style has loaded and the pins are registered. `createMapSync` returns
`{ map, ready }` when you need the instance immediately. `setBasemap(map, id)` switches the style
and keeps every `sb-*` source, layer and image. Our text layers use `FONT_REGULAR` / `FONT_BOLD`,
which exist on the OpenFreeMap glyph server. MapLibre 6 shapes Arabic itself.

The worker URL is set explicitly (`maplibre-gl-worker.mjs?url`), because MapLibre builds it at
runtime and the production bundler cannot see it.

## Pins: markers.ts

One drawing everywhere: a teardrop in the category colour with a white Tabler glyph.

- `markerSvg(category, { status, size })`, `markerDataUrl(...)`, `markerHtml(...)`: the same symbol
  for legends and lists.
- Manager variants (`status`):
  - `pending`: amber ring + hourglass badge
  - `rejected`: grey + ✕
  - `approved`: ✓
- Image ids: `sb-pin-<category>` and `sb-pin-<category>-<status>`. Missing ones are rasterized on demand.

## POI layer: poi-layer.ts

```ts
const layer = addPoiLayer(map, { mode: 'public', cluster: true, labels: true, popup: { loadPhotos }, onSelect });
layer.setData(pois);
layer.setFilter({ categories: ['cafe'], predicate: (p) => … }); // re-sets the data, so cluster counts stay correct
layer.select(id, { fly: true, openPopup: true });
layer.getVisiblePois(); layer.fitTo(pois); layer.destroy();
```

- Manager options: `mode: 'manager'` (status pins), `emphasizeStatus: 'pending'` (never clustered, halo).
- Set `popup: false` to show your own panel or bottom sheet from `onSelect`.

## Cards and popups: popup.ts

`renderPoiCard(poi, { variant: 'popup' | 'sheet' | 'compact', photos, loadPhotos, showStatus, actions, onClose })`
returns an element. The card shows:
- a photo header with credit, or category artwork;
- the name and the Arabic name;
- the category and type, stars and price;
- a description with a "More" toggle;
- details: opening hours with open/closed state, phone, website, e-mail, Wi-Fi, wheelchair;
- source, "New" and status badges;
- actions: Directions, Share (copies a deep link), Website, Open in OpenStreetMap.

All data is escaped. `showPoiPopup(map, poi, opts)` wraps the card in a MapLibre popup with
auto-pan, Escape to close and focus return.

## Location picker: location-picker.ts

```ts
const picker = createLocationPicker(el, { value, category, contextPois, onChange, onInvalid, height: '380px' });
```

- Click to place the pin, drag it to adjust, nudge it with the arrow keys (Shift = larger steps).
- "Use my location" and "Center on Baghdad" buttons.
- Points outside `BAGHDAD_MAX_BOUNDS` are rejected through `onInvalid`.
- Existing places are shown as faint dots.
