#!/usr/bin/env node
// @ts-check
/**
 * OpenStreetMap → Salam Baghdad seed data.
 *
 *   npm run data:osm              fetch from Overpass (cached) + enrich + write files
 *   npm run data:osm -- --offline use only the cache in data/osm/cache/ (no network)
 *   node scripts/osm/fetch-osm.mjs --no-enrich   skip Wikidata/Wikipedia/Commons enrichment
 *
 * Steps
 *   1. Run scripts/osm/baghdad-pois.overpassql (unchanged — the same text works in overpass-turbo)
 *      against the Overpass API with retries and fallback mirrors; cache the raw response.
 *   2. Classify every element with categorize.mjs; drop everything that is not a tourist POI.
 *   3. Normalize to the storage schema of docs/ARCHITECTURE.md §4 (field names + lengths),
 *      fill `district` from the nearest place=suburb|neighbourhood|quarter node (≤ 3 km).
 *   4. De-duplicate (same folded name within 60 m → keep the richer element).
 *   5. Enrich notable POIs (wikidata / wikipedia tags): English description from the Wikipedia
 *      summary, Wikipedia URL, photo + credit from Wikimedia Commons (800 px thumbnail).
 *   6. Write public/data/baghdad-pois.geojson, data/arcgis/baghdad_pois.{geojson,csv},
 *      data/osm/summary.json and public/data/landmarks.json (story-map chapters).
 *
 * Data © OpenStreetMap contributors (ODbL 1.0). Descriptions © Wikipedia contributors
 * (CC BY-SA 4.0). Photos: see each `image_credit` (Wikimedia Commons).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, displayNameCandidates } from './categorize.mjs';
import { firstSentences, foldText, hasArabic, hasLatin, htmlToText, nameKey, squish, tidyLatinCase } from './text.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE_DIR = join(ROOT, 'data', 'osm', 'cache');
const OUT_PUBLIC = join(ROOT, 'public', 'data');
const OUT_ARCGIS = join(ROOT, 'data', 'arcgis');
const OUT_OSM = join(ROOT, 'data', 'osm');
const QUERY_FILE = join(ROOT, 'scripts', 'osm', 'baghdad-pois.overpassql');

const args = new Set(process.argv.slice(2));
const OFFLINE = args.has('--offline');
const ENRICH = !args.has('--no-enrich');
const USER_AGENT = 'SalamBaghdad-POI/1.0 (educational open-data project)';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
/** [west, south, east, north] — must match BAGHDAD_BBOX in src/lib/types.ts and the query. */
const BBOX = [44.22, 33.2, 44.58, 33.47];
const MAX_CONCURRENCY = 2;
/** Pause after every external request (Wikimedia asks clients to stay well below their limits). */
const REQUEST_GAP_MS = 350;

/** Field lengths of the ArcGIS layer (docs/ARCHITECTURE.md §4). */
const LEN = {
  poi_id: 40, name: 150, name_ar: 150, category: 20, subcategory: 80, description: 2000, address: 255,
  district: 100, phone: 50, email: 120, website: 255, opening_hours: 255, image_url: 500, image_credit: 255,
  wikipedia_url: 255, source: 10, osm_id: 30, status: 10,
};
/** Every storage column, in order (ArcGIS import files). */
const COLUMNS = [
  'poi_id', 'name', 'name_ar', 'category', 'subcategory', 'description', 'address', 'district', 'phone', 'email',
  'website', 'opening_hours', 'price_level', 'stars', 'wifi', 'wheelchair', 'image_url', 'image_credit',
  'wikipedia_url', 'source', 'osm_id', 'status', 'submitted_at', 'reviewed_at', 'reviewed_by', 'review_note',
  'submitter_name', 'submitter_email', 'submitter_phone', 'submitter_role', 'consent',
];

// ──────────────────────────────────────────────────────────────────────────────
// Small utilities
// ──────────────────────────────────────────────────────────────────────────────

const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 20);

function cachePath(key) {
  return join(CACHE_DIR, `${key}.json`);
}
function readCache(key) {
  const p = cachePath(key);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
}
function writeCache(key, value) {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(cachePath(key), JSON.stringify(value));
}

/**
 * GET JSON with caching, retries and polite backoff. Returns null (and caches null) for 404.
 * @param {string} url
 * @param {{ key?: string, retries?: number, headers?: Record<string,string> }} [opts]
 */
async function getJson(url, opts = {}) {
  const key = opts.key ?? `get-${hash(url)}`;
  const cached = readCache(key);
  if (cached !== undefined) return cached;
  if (OFFLINE) return undefined;
  const retries = opts.retries ?? 5;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(opts.headers ?? {}) } });
      await sleep(REQUEST_GAP_MS);
      if (res.status === 404) {
        writeCache(key, null);
        return null;
      }
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
        if (Number.isFinite(retryAfter) && retryAfter > 0) await sleep(Math.min(retryAfter, 60) * 1000);
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) {
        writeCache(key, null);
        return null;
      }
      const json = await res.json();
      writeCache(key, json);
      return json;
    } catch (e) {
      if (attempt >= retries) {
        log(`  ! ${url.slice(0, 100)} failed: ${e instanceof Error ? e.message : e}`);
        return undefined;
      }
      await sleep(1500 * 2 ** attempt);
    }
  }
}

/** Run `fn` over `items` with limited concurrency. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function haversine(lon1, lat1, lon2, lat2) {
  const R = 6371008.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function cut(s, max) {
  if (typeof s !== 'string') return undefined;
  const t = squish(s);
  if (!t) return undefined;
  if (t.length <= max) return t;
  let out = t.slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(out)) out = out.slice(0, -1);
  return out.trimEnd();
}

// ──────────────────────────────────────────────────────────────────────────────
// 1. Overpass
// ──────────────────────────────────────────────────────────────────────────────

async function fetchOverpass() {
  const query = readFileSync(QUERY_FILE, 'utf8');
  const key = `overpass-${hash(query)}`;
  const cached = readCache(key);
  if (cached) {
    log(`Overpass: using cached response (${cached.elements.length} elements)`);
    return cached;
  }
  if (OFFLINE) throw new Error('--offline but no cached Overpass response in data/osm/cache/');
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        log(`Overpass: POST ${endpoint} (attempt ${attempt + 1})`);
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (res.status === 429 || res.status === 504 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const json = await res.json();
        if (!Array.isArray(json.elements)) throw new Error('No elements in response');
        writeCache(key, json);
        log(`Overpass: ${json.elements.length} elements (data timestamp ${json.osm3s?.timestamp_osm_base ?? '?'})`);
        return json;
      } catch (e) {
        log(`  ! ${e instanceof Error ? e.message : e}`);
        await sleep(3000 * (attempt + 1));
      }
    }
  }
  throw new Error('All Overpass endpoints failed');
}

// ──────────────────────────────────────────────────────────────────────────────
// 2–3. Normalize
// ──────────────────────────────────────────────────────────────────────────────

function coordsOf(el) {
  const lat = el.type === 'node' ? el.lat : el.center?.lat;
  const lon = el.type === 'node' ? el.lon : el.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  return [Number(lon.toFixed(6)), Number(lat.toFixed(6))];
}

/** Display name: English/Latin first (name:en, int_name, Latin `name`), else the local name. */
function pickNames(t) {
  const candidates = displayNameCandidates(t);
  const latin = candidates.find((n) => hasLatin(n) && !hasArabic(n));
  const name = latin ? tidyLatinCase(latin) : candidates[0];
  const arabicSources = [t['name:ar'], t.name, t['alt_name:ar'], t.official_name].filter((v) => typeof v === 'string' && hasArabic(v));
  const nameAr = arabicSources[0] ? squish(arabicSources[0].split(';')[0]) : undefined;
  return { name, nameAr };
}

function pickPhone(t) {
  const raw = t.phone ?? t['contact:phone'] ?? t['contact:mobile'] ?? t.mobile;
  if (!raw) return undefined;
  return squish(raw.split(/[;,]/)[0]);
}

function pickWebsite(t) {
  let raw = t.website ?? t['contact:website'] ?? t.url;
  if (!raw) return undefined;
  raw = raw.split(/[;\s]/)[0].trim();
  if (!raw) return undefined;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

function pickAddress(t) {
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const parts = [street, t['addr:suburb'] ?? t['addr:neighbourhood'] ?? t['addr:district'] ?? t['addr:quarter']].filter(Boolean);
  const s = squish(parts.join(', '));
  return s || undefined;
}

function pickWifi(t) {
  const v = (t.internet_access ?? '').toLowerCase();
  if (['wlan', 'yes', 'wifi', 'wired'].includes(v)) return 'yes';
  if (v === 'no') return 'no';
  return undefined;
}

function pickWheelchair(t) {
  const v = (t.wheelchair ?? '').toLowerCase();
  if (['yes', 'limited', 'no'].includes(v)) return v;
  if (v === 'designated') return 'yes';
  return undefined;
}

function pickStars(t) {
  const n = Number.parseInt(String(t.stars ?? ''), 10);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : undefined;
}

/** `wikimedia_commons=File:…` or an http(s) `image` → URL. */
function pickImageFromTags(t) {
  const wc = t.wikimedia_commons;
  if (wc && /^file:/i.test(wc)) {
    return { commonsFile: wc.replace(/^file:/i, '').trim() };
  }
  const img = t.image;
  if (img && /^https?:\/\//i.test(img)) {
    const m = /commons\.wikimedia\.org\/wiki\/File:(.+)$/i.exec(img);
    if (m) return { commonsFile: decodeURIComponent(m[1]) };
    return { url: img.split(/[;\s]/)[0] };
  }
  return {};
}

/** `wikipedia=en:Title` → { lang, title } */
function pickWikipedia(t) {
  const raw = t.wikipedia ?? (t['wikipedia:en'] ? `en:${t['wikipedia:en']}` : undefined);
  if (!raw) return undefined;
  const m = /^([a-z-]{2,10}):(.+)$/i.exec(raw.trim());
  if (!m) return { lang: 'en', title: raw.trim() };
  return { lang: m[1].toLowerCase(), title: m[2].trim() };
}

function buildPlaceIndex(elements) {
  return elements
    .filter((el) => el.type === 'node' && el.tags?.place && /^(suburb|neighbourhood|quarter)$/.test(el.tags.place))
    .map((el) => {
      const t = el.tags;
      const name = [t['name:en'], t.int_name, t.name].find((v) => typeof v === 'string' && v.trim());
      return name ? { lon: el.lon, lat: el.lat, name: tidyLatinCase(squish(name)) } : null;
    })
    .filter(Boolean);
}

function nearestDistrict(places, lon, lat) {
  let best = null;
  let bestD = 3000;
  for (const p of places) {
    const d = haversine(lon, lat, p.lon, p.lat);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best?.name;
}

function normalize(el, cls, places) {
  const t = el.tags;
  const coords = coordsOf(el);
  if (!coords) return null;
  const { name, nameAr } = pickNames(t);
  if (!name) return null;
  const [lon, lat] = coords;
  const osmId = `${el.type}/${el.id}`;
  const img = pickImageFromTags(t);
  const desc = t['description:en'] ?? (t.description && !hasArabic(t.description) ? t.description : undefined);
  const rec = {
    poi_id: `osm-${el.type}-${el.id}`,
    name: cut(name, LEN.name),
    name_ar: nameAr && nameAr !== name ? cut(nameAr, LEN.name_ar) : undefined,
    category: cls.category,
    subcategory: cut(cls.subcategory, LEN.subcategory),
    description: desc ? cut(desc, LEN.description) : undefined,
    address: cut(pickAddress(t), LEN.address),
    district: cut(nearestDistrict(places, lon, lat), LEN.district),
    phone: cut(pickPhone(t), LEN.phone),
    email: cut(t.email ?? t['contact:email'], LEN.email),
    website: cut(pickWebsite(t), LEN.website),
    opening_hours: cut(t.opening_hours, LEN.opening_hours),
    stars: pickStars(t),
    wifi: pickWifi(t),
    wheelchair: pickWheelchair(t),
    image_url: img.url ? cut(img.url, LEN.image_url) : undefined,
    source: 'osm',
    osm_id: osmId,
    status: 'approved',
  };
  const richness = Object.keys(t).length;
  return {
    rec,
    lon,
    lat,
    richness,
    wikidata: typeof t.wikidata === 'string' && /^Q\d+$/.test(t.wikidata) ? t.wikidata : undefined,
    wikipedia: pickWikipedia(t),
    commonsFile: img.commonsFile,
    tags: t,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// 4. De-duplicate
// ──────────────────────────────────────────────────────────────────────────────

function dedupe(items) {
  const byKey = new Map();
  for (const it of items) {
    const key = nameKey(it.rec.name) || nameKey(it.rec.name_ar);
    const list = byKey.get(key) ?? [];
    list.push(it);
    byKey.set(key, list);
  }
  const keep = [];
  let dropped = 0;
  for (const list of byKey.values()) {
    list.sort((a, b) => b.richness - a.richness || (b.wikidata ? 1 : 0) - (a.wikidata ? 1 : 0));
    const kept = [];
    for (const it of list) {
      const near = kept.find((k) => haversine(k.lon, k.lat, it.lon, it.lat) <= 60);
      if (near) {
        dropped++;
        // merge a few fields the richer element may lack
        for (const f of ['name_ar', 'phone', 'website', 'opening_hours', 'description', 'image_url']) {
          if (!near.rec[f] && it.rec[f]) near.rec[f] = it.rec[f];
        }
        near.wikidata ??= it.wikidata;
        near.wikipedia ??= it.wikipedia;
        near.commonsFile ??= it.commonsFile;
      } else kept.push(it);
    }
    keep.push(...kept);
  }
  return { items: keep, dropped };
}

// ──────────────────────────────────────────────────────────────────────────────
// 5. Enrichment (Wikidata, Wikipedia, Commons)
// ──────────────────────────────────────────────────────────────────────────────

/** Photo URL (800 px) + credit text for a Commons file name. */
async function commonsImage(fileName) {
  if (!fileName) return undefined;
  const title = `File:${fileName.replace(/^File:/i, '').replace(/_/g, ' ')}`;
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=800&titles=${encodeURIComponent(title)}`;
  const json = await getJson(url, { key: `commons-${hash(title)}` });
  const page = json?.query?.pages?.[0];
  const info = page?.imageinfo?.[0];
  if (!info || !/^image\/(jpeg|png|webp|gif)$/i.test(info.mime ?? '')) return undefined;
  const meta = info.extmetadata ?? {};
  const artist = htmlToText(meta.Artist?.value ?? '') || 'Unknown author';
  const license = squish(meta.LicenseShortName?.value ?? 'see Commons');
  const credit = cut(`Photo: ${artist} / ${license} via Wikimedia Commons`, LEN.image_credit);
  return { url: cut(info.thumburl ?? info.url, LEN.image_url), credit, page: info.descriptionurl };
}

/** Wikipedia REST summary (English). */
async function wikipediaSummary(title) {
  const t = title.replace(/ /g, '_');
  const json = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t)}`, { key: `wp-${hash(t)}` });
  if (!json || json.type === 'disambiguation' || !json.extract) return undefined;
  return json;
}

/** Lead image file name of an English Wikipedia article. */
async function wikipediaPageImage(title) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=pageimages&piprop=name&redirects=1&titles=${encodeURIComponent(title)}`;
  const json = await getJson(url, { key: `wpimg-${hash(title)}` });
  return json?.query?.pages?.[0]?.pageimage;
}

/** Wikidata entities in batches of 50 → map QID → { enwiki, image, description, inception }. */
async function wikidataEntities(qids) {
  const out = new Map();
  const unique = [...new Set(qids)];
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=sitelinks|claims|descriptions|labels&languages=en&sitefilter=enwiki&ids=${batch.join('|')}`;
    const json = await getJson(url, { key: `wd-${hash(batch.join(','))}` });
    for (const [qid, ent] of Object.entries(json?.entities ?? {})) {
      if (!ent || ent.missing !== undefined) continue;
      const claims = ent.claims ?? {};
      const image = claims.P18?.[0]?.mainsnak?.datavalue?.value;
      const time = claims.P571?.[0]?.mainsnak?.datavalue?.value?.time;
      const year = typeof time === 'string' ? Number.parseInt(time.slice(1, 5), 10) : undefined;
      out.set(qid, {
        enwiki: ent.sitelinks?.enwiki?.title,
        image: typeof image === 'string' ? image : undefined,
        description: ent.descriptions?.en?.value,
        label: ent.labels?.en?.value,
        inception: Number.isFinite(year) ? year : undefined,
      });
    }
  }
  return out;
}

async function enrich(items) {
  const stats = { candidates: 0, wikidataResolved: 0, descriptions: 0, photos: 0 };
  const candidates = items.filter((it) => it.wikidata || it.wikipedia || it.commonsFile);
  stats.candidates = candidates.length;
  const entities = await wikidataEntities(candidates.map((it) => it.wikidata).filter(Boolean));
  stats.wikidataResolved = entities.size;

  await mapLimit(candidates, MAX_CONCURRENCY, async (it) => {
    const ent = it.wikidata ? entities.get(it.wikidata) : undefined;
    const enTitle = ent?.enwiki ?? (it.wikipedia?.lang === 'en' ? it.wikipedia.title : undefined);
    if (ent?.label && hasArabic(it.rec.name) && !hasArabic(ent.label)) {
      // The OSM element only had an Arabic name: use the English Wikidata label for display.
      it.rec.name_ar ??= it.rec.name;
      it.rec.name = cut(ent.label, LEN.name);
    }
    let summary;
    if (enTitle) {
      summary = await wikipediaSummary(enTitle);
      if (summary) {
        const desc = firstSentences(summary.extract, { maxChars: 400, maxSentences: 3 });
        if (desc && (!it.rec.description || it.rec.description.length < 60)) {
          it.rec.description = cut(desc, LEN.description);
          stats.descriptions++;
        }
        it.rec.wikipedia_url = cut(summary.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(enTitle.replace(/ /g, '_'))}`, LEN.wikipedia_url);
      }
    }
    if (!it.rec.description && ent?.description) {
      const d = ent.description.charAt(0).toUpperCase() + ent.description.slice(1);
      it.rec.description = cut(/[.!?]$/.test(d) ? d : `${d}.`, LEN.description);
    }
    let file = it.commonsFile ?? ent?.image;
    if (!file && enTitle) file = await wikipediaPageImage(enTitle);
    if (file) {
      const photo = await commonsImage(file);
      if (photo?.url) {
        it.rec.image_url = photo.url;
        it.rec.image_credit = photo.credit;
        stats.photos++;
      }
    }
    it.inception = ent?.inception;
    it.summary = summary;
  });
  return stats;
}

// ──────────────────────────────────────────────────────────────────────────────
// 6. Landmarks (story map chapters)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Curated chapters: matched against OSM elements by English Wikipedia title (so coordinates
 * come from OSM), summarised from Wikipedia. Order = a tour from the Abbasid city to today.
 */
const LANDMARKS = [
  { id: 'mustansiriya', titles: ['Mustansiriya Madrasah', "Al-Mustansiriya Madrasa", 'Mustansiriya Madrasa'], category: 'heritage', name: 'Al-Mustansiriya Madrasa', name_ar: 'المدرسة المستنصرية', zoom: 17, bearing: -20, pitch: 45 },
  { id: 'abbasid-palace', titles: ['Abbasid Palace', 'Abbasid Palace (Baghdad)'], category: 'heritage', name: 'Abbasid Palace', name_ar: 'القصر العباسي', zoom: 17, bearing: 30, pitch: 40 },
  { id: 'khan-murjan', titles: ['Khan Murjan', 'Khan Mirjan'], category: 'heritage', name: 'Khan Murjan', name_ar: 'خان مرجان', zoom: 17, bearing: 0, pitch: 35 },
  { id: 'bab-al-wastani', titles: ['Bab al-Wastani', 'Bab Al-Wastani', 'Wastani Gate'], category: 'heritage', name: 'Bab al-Wastani', name_ar: 'باب الوسطاني', zoom: 16.5, bearing: 15, pitch: 40 },
  { id: 'mutanabbi-street', titles: ['Mutanabbi Street', 'Al-Mutanabbi Street'], category: 'shopping', name: 'Al-Mutanabbi Street', name_ar: 'شارع المتنبي', zoom: 16.5, bearing: -35, pitch: 45 },
  { id: 'kadhimiya', titles: ['Al-Kadhimiya Mosque', 'Al-Kadhimiya Shrine', 'Kadhimiya Mosque', 'Al-Kazimiyya Mosque'], category: 'religious', name: 'Al-Kadhimiya Shrine', name_ar: 'العتبة الكاظمية', zoom: 16, bearing: 0, pitch: 45 },
  { id: 'abu-hanifa', titles: ['Abu Hanifa Mosque'], category: 'religious', name: 'Abu Hanifa Mosque', name_ar: 'جامع الإمام الأعظم', zoom: 16.5, bearing: 20, pitch: 40 },
  { id: 'national-museum', titles: ['National Museum of Iraq', 'Iraq Museum'], category: 'museum', name: 'National Museum of Iraq', name_ar: 'المتحف العراقي', zoom: 16.5, bearing: -10, pitch: 40 },
  { id: 'freedom-monument', titles: ['Freedom Monument (Baghdad)', 'Nasb al-Hurriyah', 'Freedom Monument'], category: 'heritage', name: 'Freedom Monument', name_ar: 'نصب الحرية', zoom: 16.5, bearing: 0, pitch: 45 },
  { id: 'shaheed-monument', titles: ['Al-Shaheed Monument', 'Martyr Monument'], category: 'heritage', name: 'Al-Shaheed Monument', name_ar: 'نصب الشهيد', zoom: 16, bearing: 40, pitch: 50 },
  { id: 'zawraa-park', titles: ['Al-Zawraa Park', 'Zawraa Park', 'Al Zawraa Park'], category: 'park', name: 'Al-Zawraa Park', name_ar: 'متنزه الزوراء', zoom: 14.5, bearing: 0, pitch: 30 },
  { id: 'baghdad-tower', titles: ['Baghdad Tower', 'Baghdad Tower (Al-Mamoon Tower)'], category: 'attraction', name: 'Baghdad Tower', name_ar: 'برج بغداد', zoom: 16.5, bearing: -30, pitch: 55 },
  { id: 'abu-nuwas', titles: ['Abu Nuwas Street'], category: 'park', name: 'Abu Nuwas Street & Tigris riverfront', name_ar: 'شارع أبو نؤاس', zoom: 15, bearing: 20, pitch: 45 },
];

function titleKey(s) {
  return foldText(s).replace(/\s*\(.*?\)\s*/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

async function buildLandmarks(items, rawElements) {
  const byTitle = new Map();
  for (const it of items) {
    const titles = [it.summary?.title, it.wikipedia?.lang === 'en' ? it.wikipedia.title : undefined, it.tags['name:en']].filter(Boolean);
    for (const t of titles) byTitle.set(titleKey(t), it);
  }
  // Fallback: any raw element (even excluded ones, e.g. a street) that carries the Wikipedia tag.
  const rawByTitle = new Map();
  for (const el of rawElements) {
    const wp = el.tags ? pickWikipedia(el.tags) : undefined;
    if (wp?.lang === 'en' && coordsOf(el)) rawByTitle.set(titleKey(wp.title), el);
  }
  const out = [];
  for (const lm of LANDMARKS) {
    let hit;
    let el;
    for (const t of lm.titles) {
      hit = byTitle.get(titleKey(t));
      if (hit) break;
      el = rawByTitle.get(titleKey(t));
      if (el) break;
    }
    let summary = hit?.summary;
    let lon = hit?.lon ?? (el ? coordsOf(el)[0] : undefined);
    let lat = hit?.lat ?? (el ? coordsOf(el)[1] : undefined);
    if (!summary) {
      for (const t of lm.titles) {
        summary = await wikipediaSummary(t);
        if (summary) break;
      }
    }
    if ((lon === undefined || lat === undefined) && summary?.coordinates) {
      lon = summary.coordinates.lon;
      lat = summary.coordinates.lat;
    }
    if (lon === undefined || lat === undefined) {
      log(`  ! landmark "${lm.name}" not found in OSM or Wikipedia — skipped`);
      continue;
    }
    // Cross-check OSM vs Wikipedia coordinates (should agree within ~1.5 km).
    if (hit && summary?.coordinates) {
      const d = haversine(lon, lat, summary.coordinates.lon, summary.coordinates.lat);
      if (d > 1500) log(`  ! landmark "${lm.name}": OSM and Wikipedia coordinates differ by ${Math.round(d)} m`);
    }
    let photo = hit?.rec.image_url ? { url: hit.rec.image_url, credit: hit.rec.image_credit } : undefined;
    if (!photo && summary?.title) {
      const file = await wikipediaPageImage(summary.title);
      photo = file ? await commonsImage(file) : undefined;
    }
    const text = summary ? firstSentences(summary.extract, { maxChars: 520, maxSentences: 4 }) : '';
    const chapter = {
      id: lm.id,
      name: lm.name,
      name_ar: lm.name_ar,
      category: lm.category,
      lon: Number(lon.toFixed(6)),
      lat: Number(lat.toFixed(6)),
      osm_id: hit?.rec.osm_id ?? (el ? `${el.type}/${el.id}` : undefined),
      poi_id: hit?.rec.poi_id,
      summary: text,
      facts: hit?.inception ? { built: hit.inception } : undefined,
      image_url: photo?.url,
      image_credit: photo?.credit,
      wikipedia_url: summary?.content_urls?.desktop?.page,
      zoom: lm.zoom,
      bearing: lm.bearing,
      pitch: lm.pitch,
    };
    out.push(chapter);
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────────
// Writers
// ──────────────────────────────────────────────────────────────────────────────

function compactProps(rec) {
  const out = {};
  for (const k of COLUMNS) if (rec[k] !== undefined && rec[k] !== null && rec[k] !== '') out[k] = rec[k];
  return out;
}

function csvCell(v) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeOutputs(items, meta) {
  mkdirSync(OUT_PUBLIC, { recursive: true });
  mkdirSync(OUT_ARCGIS, { recursive: true });
  mkdirSync(OUT_OSM, { recursive: true });

  const features = items.map((it) => ({
    type: 'Feature',
    id: it.rec.poi_id,
    geometry: { type: 'Point', coordinates: [it.lon, it.lat] },
    properties: compactProps(it.rec),
  }));
  const counts = {};
  const sub = {};
  for (const it of items) {
    counts[it.rec.category] = (counts[it.rec.category] ?? 0) + 1;
    const k = `${it.rec.category} › ${it.rec.subcategory}`;
    sub[k] = (sub[k] ?? 0) + 1;
  }
  const metadata = {
    generated_at: new Date().toISOString(),
    source: 'OpenStreetMap via the Overpass API (scripts/osm/baghdad-pois.overpassql)',
    osm_data_timestamp: meta.osmTimestamp,
    license: 'ODbL 1.0',
    attribution: '© OpenStreetMap contributors',
    enrichment: 'Descriptions: Wikipedia (CC BY-SA 4.0). Photos: Wikimedia Commons (see image_credit).',
    bbox: BBOX,
    counts,
    total: items.length,
  };
  writeFileSync(join(OUT_PUBLIC, 'baghdad-pois.geojson'), JSON.stringify({ type: 'FeatureCollection', metadata, features }));

  const full = items.map((it) => {
    const props = {};
    for (const k of COLUMNS) props[k] = it.rec[k] ?? null;
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [it.lon, it.lat] }, properties: props };
  });
  writeFileSync(join(OUT_ARCGIS, 'baghdad_pois.geojson'), JSON.stringify({ type: 'FeatureCollection', features: full }, null, 0));

  const header = [...COLUMNS, 'longitude', 'latitude'];
  const lines = [header.join(',')];
  for (const it of items) lines.push([...COLUMNS.map((k) => csvCell(it.rec[k])), it.lon, it.lat].join(','));
  writeFileSync(join(OUT_ARCGIS, 'baghdad_pois.csv'), `﻿${lines.join('\r\n')}\r\n`);

  writeFileSync(
    join(OUT_OSM, 'summary.json'),
    JSON.stringify({ ...metadata, excluded: meta.excluded, dedupe_dropped: meta.dropped, enrichment_stats: meta.enrichStats, subcategories: sub }, null, 2),
  );
  return { counts, sub };
}

// ──────────────────────────────────────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────────────────────────────────────

async function main() {
  const raw = await fetchOverpass();
  const elements = raw.elements.filter((el) => el.tags);
  const places = buildPlaceIndex(elements);
  log(`Place nodes for districts: ${places.length}`);

  const excluded = {};
  const items = [];
  for (const el of elements) {
    const cls = classify(el.tags);
    if ('excluded' in cls) {
      excluded[cls.excluded] = (excluded[cls.excluded] ?? 0) + 1;
      continue;
    }
    const it = normalize(el, cls, places);
    if (it) items.push(it);
    else excluded['no-coords'] = (excluded['no-coords'] ?? 0) + 1;
  }
  log(`Classified: ${items.length} POIs kept, ${Object.values(excluded).reduce((a, b) => a + b, 0)} excluded`);

  const { items: unique, dropped } = dedupe(items);
  log(`De-duplicated: ${unique.length} POIs (${dropped} merged)`);

  let enrichStats = { skipped: true };
  if (ENRICH) {
    log('Enriching notable POIs (Wikidata / Wikipedia / Commons)…');
    enrichStats = await enrich(unique);
    log(`Enriched: ${JSON.stringify(enrichStats)}`);
  }

  unique.sort((a, b) => a.rec.category.localeCompare(b.rec.category) || a.rec.name.localeCompare(b.rec.name));
  const { counts } = writeOutputs(unique, { osmTimestamp: raw.osm3s?.timestamp_osm_base, excluded, dropped, enrichStats });
  log('Counts per category:', JSON.stringify(counts));

  log('Building story-map landmarks…');
  const landmarks = await buildLandmarks(unique, elements);
  writeFileSync(join(OUT_PUBLIC, 'landmarks.json'), JSON.stringify({ generated_at: new Date().toISOString(), attribution: 'Coordinates © OpenStreetMap contributors (ODbL); texts adapted from Wikipedia (CC BY-SA 4.0); photos: Wikimedia Commons (see image_credit).', chapters: landmarks }, null, 2));
  log(`Landmarks: ${landmarks.length} chapters (${landmarks.filter((l) => l.image_url).length} with photos)`);
  log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
