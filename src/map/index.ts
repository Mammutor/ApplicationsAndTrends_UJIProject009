/**
 * Map core — public API. See src/map/README.md.
 * Importing anything from here also imports the MapLibre CSS and our map styles.
 */
export { createMap, createMapSync, fallbackStyle, type CreateMapOptions, type MapControlsOptions, type MapHandle } from './create-map';
export {
  BASEMAPS,
  BASEMAP_IDS,
  FONT_BOLD,
  FONT_REGULAR,
  getBasemap,
  getBasemapDef,
  getOverlayTheme,
  isBasemapId,
  onBasemapChange,
  setBasemap,
  type BasemapDef,
} from './basemaps';
export { BasemapSwitcherControl, ResetViewControl, decorateBuiltInControls } from './controls';
export {
  allMarkerImageIds,
  getMarkerImageData,
  markerDataUrl,
  markerHtml,
  markerImageId,
  markerSvg,
  registerMarkerImages,
  PIN,
  PIN_ICON_OFFSET,
  type MarkerSvgOptions,
} from './markers';
export { addPoiLayer, type PoiFilter, type PoiLayer, type PoiLayerOptions, type SelectOptions } from './poi-layer';
export { ensurePopupInView, renderPoiCard, showPoiPopup, SELECTED_PIN_SCALE, type PoiCardOptions, type PoiCardVariant, type PoiPopupOptions } from './popup';
export { createLocationPicker, type LocationPicker, type LocationPickerOptions } from './location-picker';
export {
  baghdadClock,
  directionsUrl,
  formatLatLon,
  isNewPoi,
  isOpenAt,
  openState,
  openStreetMapUrl,
  parseOpeningHours,
  prettifyOpeningHours,
  priceInfo,
  starCount,
  websiteLabel,
} from './format';
export { isInBBox, toLngLatValue, type BBox, type LngLatInput, type LngLatValue } from './types';
export { motionDuration, prefersReducedMotion } from './util';
