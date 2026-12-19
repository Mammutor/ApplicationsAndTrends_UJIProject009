/** Branding and routes — edit here to rename the product. */
export const BRAND = {
  name: 'Salam Baghdad',
  nameAr: 'سلام بغداد',
  tagline: 'Discover the City of Peace',
  description:
    'A community-curated guide to Baghdad: hotels, hostels, cafés, restaurants, heritage sites and more — on one beautiful map.',
  /** Shown in the footer. */
  projectCredit: 'Final Project 009 · Applications and Trends',
  /** Public contact for businesses (placeholder — replace before going live). */
  contactEmail: 'hello@salam-baghdad.example',
} as const;

/** Vite's `base` ('/' normally, '/<repo>/' on GitHub Pages), always with a trailing slash. */
const BASE = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');

export const ROUTES = {
  hub: BASE,
  map: `${BASE}map/`,
  submit: `${BASE}submit/`,
  manager: `${BASE}manager/`,
} as const;
export type RouteId = keyof typeof ROUTES;

/** Deep link to a POI on the public map. */
export function poiDeepLink(id: string, origin = typeof location !== 'undefined' ? location.origin : ''): string {
  return `${origin}${ROUTES.map}#poi=${encodeURIComponent(id)}`;
}
