import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const root = import.meta.dirname;

// Multi-page app: every page is a plain static HTML entry, so any static file server works
// (no SPA fallback needed). Pages in dev/ are development harnesses and are NOT built.
export default defineConfig({
  // '/' for Docker/local; the GitHub Pages workflow sets BASE_PATH=/<repo>/ (project sites live in a sub-path).
  base: process.env.BASE_PATH || '/',
  appType: 'mpa',
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 4096,
    // MapLibre GL alone is ~1 MB minified (≈340 kB gzip); it is shared by all pages and cached once.
    chunkSizeWarningLimit: 1400,
    rolldownOptions: {
      input: {
        hub: resolve(root, 'index.html'),
        map: resolve(root, 'map/index.html'),
        submit: resolve(root, 'submit/index.html'),
        manager: resolve(root, 'manager/index.html'),
      },
    },
  },
  // maplibre-gl is served as-is: pre-bundling breaks its worker URL (new URL(..., import.meta.url)).
  optimizeDeps: { exclude: ['maplibre-gl'], include: ['@esri/arcgis-rest-request', '@esri/arcgis-rest-feature-service'] },
  server: { port: 5173 },
  preview: { port: 4173 },
});
