// Runtime configuration. In Docker this file is REGENERATED at container start from
// environment variables (see docker/40-app-config.sh and .env.example).
// For local development you can edit it, or use VITE_<KEY> variables in .env.local.
// Leave the ArcGIS URLs empty to run in DEMO mode (bundled OpenStreetMap data + browser storage).
window.__APP_CONFIG__ = {
  DATA_MODE: "",
  ARCGIS_PORTAL_URL: "https://www.arcgis.com/sharing/rest",
  ARCGIS_CLIENT_ID: "",
  ARCGIS_POI_LAYER_URL: "",
  ARCGIS_PUBLIC_LAYER_URL: "",
  ARCGIS_SUBMIT_LAYER_URL: "",
  ARCGIS_API_KEY: "",
  SURVEY123_URL: "",
  MANAGER_DEMO_PASSCODE: "",
  DEFAULT_BASEMAP: "light",
  REFRESH_INTERVAL_SEC: "120"
};
