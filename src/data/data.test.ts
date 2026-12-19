import { describe, expect, it } from 'vitest';
import type { ManagerSession } from '../auth/types';
import type { PoiSubmission } from '../lib/types';
import { filterAttributes, lonLatToWebMercator, parseLayerMeta, toLayerGeometry, webMercatorToLonLat } from './arcgis';
import { LocalManagerDataService, LocalPublicDataService, MemoryStorage } from './local';
import { attributesFromPatch, attributesFromSubmission, poiFromAttributes, referenceForId, stripPrivate } from './mapping';

const SEED = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [44.39, 33.34] }, properties: { poi_id: 'osm-node-1', name: 'Shabandar Café', category: 'cafe', source: 'osm', osm_id: 'node/1', status: 'approved' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [44.4, 33.3] }, properties: { poi_id: 'osm-node-2', name: 'Hidden', category: 'hotel', source: 'osm', status: 'rejected' } },
  ],
};

const submission = (over: Partial<PoiSubmission> = {}): PoiSubmission => ({
  name: 'Test Tea House',
  category: 'cafe',
  lon: 44.38,
  lat: 33.32,
  website: 'example.com',
  submitter: { name: 'Sara', email: 'sara@example.com', role: 'owner' },
  consent: true,
  ...over,
});

function services() {
  const storage = new MemoryStorage();
  const fetch = (async () => new Response(JSON.stringify(SEED), { status: 200 })) as typeof globalThis.fetch;
  const opts = { storage, fetch, seedUrl: `seed-${Math.random()}`, channelName: null, processPhoto: async () => 'data:image/jpeg;base64,AAAA' };
  const session: ManagerSession = { mode: 'demo', method: 'passcode', username: 'demo-manager' };
  return { pub: new LocalPublicDataService(opts), mgr: new LocalManagerDataService(session, opts), storage };
}

describe('mapping', () => {
  it('maps attributes to a Poi and treats NULL/unknown status as pending', () => {
    const poi = poiFromAttributes({ OBJECTID: 7, name: '  Café  ', category: 'nonsense', status: null }, [44.4, 33.3])!;
    expect(poi).toMatchObject({ id: 'oid-7', name: 'Café', category: 'other', status: 'pending', objectId: 7 });
  });

  it('only includes private fields on request and stripPrivate removes them', () => {
    const attrs = { poi_id: 'form-1', name: 'X', status: 'approved', submitter_email: 'a@b.c', review_note: 'note', reviewed_by: 'mgr' };
    expect(poiFromAttributes(attrs, [44.4, 33.3])!.submitter).toBeUndefined();
    const priv = poiFromAttributes(attrs, [44.4, 33.3], { includePrivate: true })!;
    expect(priv.submitter?.email).toBe('a@b.c');
    const stripped = stripPrivate(priv);
    expect(JSON.stringify(stripped)).not.toMatch(/a@b\.c|note|mgr/);
  });

  it('builds submission attributes: pending, form, consent, unsafe URLs dropped, lengths respected', () => {
    const a = attributesFromSubmission(submission({ website: 'javascript:alert(1)', name: 'x'.repeat(300) }), { poiId: 'form-abcd1234', submittedAt: 1 });
    expect(a).toMatchObject({ status: 'pending', source: 'form', consent: 1, poi_id: 'form-abcd1234' });
    expect(a.website).toBeUndefined();
    expect(String(a.name).length).toBe(150);
  });

  it('patches clear fields with empty strings and validate enums', () => {
    expect(attributesFromPatch({ phone: '', wifi: 'maybe' as never, stars: 9 })).toEqual({ phone: null });
    expect(referenceForId('form-7f3a21c9')).toBe('SB-7F3A-21C9');
  });
});

describe('demo services (review workflow)', () => {
  it('submission is private until approved, then public without private fields', async () => {
    const { pub, mgr } = services();
    expect((await pub.listPublicPois()).map((p) => p.id)).toEqual(['osm-node-1']);

    const receipt = await pub.submitPoi(submission({ photo: new Blob(['jpeg'], { type: 'image/jpeg' }) }));
    expect(receipt.photoUploaded).toBe(true);
    expect(receipt.reference).toMatch(/^SB-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect((await pub.listPublicPois()).some((p) => p.id === receipt.id)).toBe(false);

    const pending = (await mgr.listAllPois()).find((p) => p.id === receipt.id)!;
    expect(pending.status).toBe('pending');
    expect(pending.submitter?.email).toBe('sara@example.com');

    await mgr.setStatus(receipt.id, 'approved');
    const pub2 = (await pub.listPublicPois()).find((p) => p.id === receipt.id)!;
    expect(pub2).toBeDefined();
    expect(pub2.submitter).toBeUndefined();
    expect(pub2.reviewedBy).toBeUndefined();
    expect((await pub.getPhotos(pub2)).length).toBe(1);

    await mgr.setStatus(receipt.id, 'rejected', 'duplicate');
    expect((await pub.listPublicPois()).some((p) => p.id === receipt.id)).toBe(false);
    expect((await mgr.listAllPois()).find((p) => p.id === receipt.id)?.reviewNote).toBe('duplicate');
  });

  it('edits and deletes seed places, and rejects invalid submissions', async () => {
    const { pub, mgr } = services();
    await mgr.updatePoi('osm-node-1', { phone: '+964 1', lat: 33.341 });
    const edited = (await pub.listPublicPois()).find((p) => p.id === 'osm-node-1')!;
    expect(edited).toMatchObject({ phone: '+964 1', lat: 33.341 });
    await mgr.deletePoi('osm-node-1');
    expect(await pub.listPublicPois()).toEqual([]);
    await expect(pub.submitPoi(submission({ lon: 10, lat: 10 }))).rejects.toThrow(/inside Baghdad/);
    await expect(pub.submitPoi(submission({ consent: false as never }))).rejects.toThrow(/terms/);
  });

  it('survives corrupt browser storage', async () => {
    const { pub, storage } = services();
    storage.setItem('salam-baghdad:v1:rec:osm-node-1', '{not json');
    storage.setItem('salam-baghdad:v1:rec:junk', JSON.stringify({ v: 1, kind: 'submission', attributes: {}, geometry: { x: 'a' } }));
    expect((await pub.listPublicPois()).map((p) => p.id)).toEqual(['osm-node-1']);
  });
});

describe('arcgis helpers', () => {
  it('converts lon/lat to Web Mercator and back', () => {
    const [x, y] = lonLatToWebMercator(44.3661, 33.3152);
    expect(x).toBeCloseTo(4938811.66, 1); // 44.3661° × 111,319.49 m
    const [lon, lat] = webMercatorToLonLat(x, y);
    expect(lon).toBeCloseTo(44.3661, 6);
    expect(lat).toBeCloseTo(33.3152, 6);
    expect(toLayerGeometry(44, 33, { wkid: 4326 })).toEqual({ x: 44, y: 33, spatialReference: { wkid: 4326 } });
    expect(toLayerGeometry(44, 33, { wkid: 102100, latestWkid: 3857 }).spatialReference).toEqual({ wkid: 102100, latestWkid: 3857 });
  });

  it('only sends fields that exist and are editable in the submit view (status hidden → never sent)', () => {
    const meta = parseLayerMeta('u', {
      objectIdField: 'OBJECTID',
      fields: [
        { name: 'OBJECTID', type: 'esriFieldTypeOID' },
        { name: 'name', type: 'esriFieldTypeString', length: 5, editable: true },
        { name: 'consent', type: 'esriFieldTypeSmallInteger', editable: true },
        { name: 'locked', type: 'esriFieldTypeString', editable: false },
      ],
    });
    expect(filterAttributes({ name: 'Shabandar', status: 'approved', consent: 1, locked: 'x', OBJECTID: 3 }, meta)).toEqual({ name: 'Shaba', consent: 1 });
  });
});
