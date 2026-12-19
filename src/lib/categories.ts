/**
 * Category registry — the single source of truth for POI categories: labels, icon, color,
 * and how OpenStreetMap tags map onto them. Used by the map symbols, legends, filters,
 * the submission form, the manager and the hub.
 *
 * Colors sit behind a WHITE icon glyph on the map pins, so each must keep ≥ 3:1 contrast
 * with #FFFFFF (WCAG non-text contrast) and stay distinguishable from its neighbours.
 */
import type { CategoryId, PoiStatus } from './types';
import { CATEGORY_IDS } from './types';
import type { IconName } from './icons';

export type CategoryGroup = 'stay' | 'eat' | 'culture' | 'leisure' | 'other';

export interface CategoryDef {
  id: CategoryId;
  /** Singular label, e.g. "Hotel". */
  label: string;
  /** Plural / filter label, e.g. "Hotels". */
  plural: string;
  /** One-line description (form tiles, hub). */
  description: string;
  icon: IconName;
  /** Pin / chip color (hex). */
  color: string;
  group: CategoryGroup;
  /** Human-readable OSM tag mapping (documentation; the real logic lives in scripts/osm). */
  osmTags: string;
  /** Show the hotel-star question in the form / stars in popups. */
  hasStars?: boolean;
}

export const CATEGORIES: readonly CategoryDef[] = [
  {
    id: 'hotel',
    label: 'Hotel',
    plural: 'Hotels',
    description: 'Hotels and motels, from boutique stays to international chains.',
    icon: 'bed',
    color: '#1C6DD0',
    group: 'stay',
    osmTags: 'tourism=hotel|motel',
    hasStars: true,
  },
  {
    id: 'hostel',
    label: 'Hostel & Guesthouse',
    plural: 'Hostels & Guesthouses',
    description: 'Hostels, guesthouses and serviced apartments for budget travellers.',
    icon: 'backpack',
    color: '#25409B',
    group: 'stay',
    osmTags: 'tourism=hostel|guest_house|apartment',
    hasStars: true,
  },
  {
    id: 'cafe',
    label: 'Café & Tea House',
    plural: 'Cafés & Tea Houses',
    description: 'Traditional tea houses, coffee shops and shisha cafés.',
    icon: 'coffee',
    color: '#875631',
    group: 'eat',
    osmTags: 'amenity=cafe',
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    plural: 'Restaurants',
    description: 'Iraqi cuisine, masgouf by the Tigris, street food and more.',
    icon: 'tools-kitchen-2',
    color: '#E0561B',
    group: 'eat',
    osmTags: 'amenity=restaurant|fast_food|food_court',
  },
  {
    id: 'museum',
    label: 'Museum & Gallery',
    plural: 'Museums & Galleries',
    description: 'Museums, art galleries and cultural centres.',
    icon: 'building-bank',
    color: '#8135CB',
    group: 'culture',
    osmTags: 'tourism=museum|gallery, amenity=arts_centre',
  },
  {
    id: 'heritage',
    label: 'Heritage Site',
    plural: 'Heritage & Monuments',
    description: 'Abbasid-era landmarks, historic buildings, gates and monuments.',
    icon: 'building-arch',
    color: '#A87708',
    group: 'culture',
    osmTags: 'historic=*',
  },
  {
    id: 'religious',
    label: 'Mosque & Shrine',
    plural: 'Mosques & Shrines',
    description: 'Notable mosques, shrines and churches open to respectful visitors.',
    icon: 'building-mosque',
    color: '#00796E',
    group: 'culture',
    osmTags: 'amenity=place_of_worship (notable ones)',
  },
  {
    id: 'park',
    label: 'Park & Garden',
    plural: 'Parks & Gardens',
    description: 'Parks, gardens and green riverside spaces.',
    icon: 'trees',
    color: '#3A9441',
    group: 'leisure',
    osmTags: 'leisure=park|garden',
  },
  {
    id: 'shopping',
    label: 'Market & Shop',
    plural: 'Markets & Shopping',
    description: 'Souqs, malls, bookshops and handicraft stores.',
    icon: 'shopping-bag',
    color: '#C9285C',
    group: 'leisure',
    osmTags: 'amenity=marketplace, shop=mall|department_store|books|gift|art|craft|antiques',
  },
  {
    id: 'attraction',
    label: 'Attraction',
    plural: 'Attractions & Leisure',
    description: 'Viewpoints, theatres, cinemas, amusement parks and other things to do.',
    icon: 'ticket',
    color: '#C93AA8',
    group: 'leisure',
    osmTags: 'tourism=attraction|viewpoint|theme_park|zoo, amenity=theatre|cinema',
  },
  {
    id: 'other',
    label: 'Other',
    plural: 'Other places',
    description: 'Anything else worth knowing about.',
    icon: 'map-pin',
    color: '#636E7A',
    group: 'other',
    osmTags: 'none',
  },
];

export const CATEGORY_BY_ID: Readonly<Record<CategoryId, CategoryDef>> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c]),
) as Record<CategoryId, CategoryDef>;

export function isCategoryId(x: unknown): x is CategoryId {
  return typeof x === 'string' && (CATEGORY_IDS as readonly string[]).includes(x);
}

/** Lookup with a safe fallback to "other". */
export function getCategory(id: string | null | undefined): CategoryDef {
  return isCategoryId(id) ? CATEGORY_BY_ID[id] : CATEGORY_BY_ID.other;
}

export interface StatusMeta {
  id: PoiStatus;
  /** Manager wording. */
  label: string;
  /** Explicit public/not-public wording for the manager UI. */
  visibility: string;
  isPublic: boolean;
  icon: IconName;
  color: string;
}

export const STATUS_META: Readonly<Record<PoiStatus, StatusMeta>> = {
  pending: {
    id: 'pending',
    label: 'Pending review',
    visibility: 'Not public: waiting for review',
    isPublic: false,
    icon: 'hourglass',
    color: '#B86E00',
  },
  approved: {
    id: 'approved',
    label: 'Published',
    visibility: 'Public and visible in the touristic app',
    isPublic: true,
    icon: 'world',
    color: '#1F9254',
  },
  rejected: {
    id: 'rejected',
    label: 'Rejected',
    visibility: 'Not public: rejected',
    isPublic: false,
    icon: 'circle-x',
    color: '#C93A3A',
  },
};
