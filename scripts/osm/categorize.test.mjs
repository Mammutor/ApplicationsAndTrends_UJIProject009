import { describe, expect, it } from 'vitest';
import { categorize, classify, isGenericName } from './categorize.mjs';

describe('categorize', () => {
  it('maps the main tourism categories', () => {
    expect(categorize({ tourism: 'hotel', name: 'Babylon Rotana Hotel' })).toEqual({ category: 'hotel', subcategory: 'Hotel' });
    expect(categorize({ tourism: 'guest_house', name: 'دار الضيافة الرشيد' })?.category).toBe('hostel');
    expect(categorize({ amenity: 'cafe', name: 'مقهى الشابندر', historic: 'yes' })).toEqual({ category: 'cafe', subcategory: 'Historic café' });
    expect(categorize({ amenity: 'restaurant', name: 'مطعم مسكوف الشط' })?.subcategory).toBe('Fish & masgouf');
    expect(categorize({ tourism: 'museum', name: 'Iraq Museum' })?.category).toBe('museum');
    expect(categorize({ leisure: 'park', name: 'Zawraa Park' })?.category).toBe('park');
  });

  it('keeps a hotel in a historic building a hotel', () => {
    expect(categorize({ tourism: 'hotel', historic: 'building', name: 'Old Hotel' })?.category).toBe('hotel');
  });

  it('includes only notable places of worship, labelled by religion', () => {
    expect(classify({ amenity: 'place_of_worship', religion: 'muslim', name: 'جامع الحي' })).toEqual({ excluded: 'worship-not-notable' });
    expect(categorize({ amenity: 'place_of_worship', religion: 'muslim', name: 'Abu Hanifa Mosque', wikidata: 'Q1' })).toEqual({ category: 'religious', subcategory: 'Mosque' });
    expect(categorize({ amenity: 'place_of_worship', religion: 'christian', 'name:en': 'St. Joseph Cathedral', name: 'كاتدرائية' })?.subcategory).toBe('Cathedral');
  });

  it('drops unnamed, generic, closed and unbranded fast-food places', () => {
    expect(categorize({ amenity: 'restaurant' })).toBeNull();
    expect(categorize({ amenity: 'restaurant', name: 'مطعم' })).toBeNull();
    expect(categorize({ amenity: 'cafe', name: 'Good Cafe', disused: 'yes' })).toBeNull();
    expect(categorize({ amenity: 'fast_food', name: 'كشك' })).toBeNull();
    expect(categorize({ amenity: 'fast_food', name: 'Burger Hut', cuisine: 'burger' })?.subcategory).toBe('Fast food · Burgers');
  });

  it('filters misused tags such as viewpoints on police stations', () => {
    expect(categorize({ tourism: 'viewpoint', name: 'مركز شرطة الكرادة' })).toBeNull();
    expect(categorize({ historic: 'monument', name: 'Freedom Monument' })?.category).toBe('heritage');
  });

  it('recognises generic names', () => {
    expect(isGenericName('Coffee shop')).toBe(true);
    expect(isGenericName('المطعم')).toBe(true);
    expect(isGenericName('Shabandar Café')).toBe(false);
  });
});
