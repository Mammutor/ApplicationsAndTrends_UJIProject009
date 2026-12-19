/**
 * Pure formatting helpers for POI cards, lists and the location picker.
 * No DOM, no MapLibre — safe to import anywhere and unit-tested in format.test.ts.
 */
import type { Poi, PriceLevel } from '../lib/types';
import { safeUrl } from '../lib/dom';

// ---------------------------------------------------------------------------------------------
// Opening hours (OSM `opening_hours` subset)
// ---------------------------------------------------------------------------------------------

const DAY_CODES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
type DayCode = (typeof DAY_CODES)[number];
const DAY_NAMES: Record<DayCode, string> = {
  Mo: 'Mon',
  Tu: 'Tue',
  We: 'Wed',
  Th: 'Thu',
  Fr: 'Fri',
  Sa: 'Sat',
  Su: 'Sun',
};

/** Minutes since midnight; `end` may exceed 1440 for spans that run past midnight. */
export interface TimeSpan {
  start: number;
  end: number;
}

/** One parsed rule: the days it applies to (0 = Monday) and its spans (empty = closed). */
export interface OpeningRule {
  /** Weekday indexes 0 (Mon) … 6 (Sun). Empty when only public holidays were selected. */
  days: number[];
  /** True when the rule had no weekday selector (applies every day). */
  allDays: boolean;
  publicHolidays: boolean;
  spans: TimeSpan[];
  closed: boolean;
  /** Display label of the day selector, e.g. "Mon–Fri, Sun" ('' when allDays). */
  dayLabel: string;
  /** `,`-joined additional rule (does not override earlier rules for its days). */
  additional: boolean;
}

export interface ParsedOpeningHours {
  alwaysOpen: boolean;
  rules: OpeningRule[];
}

const DAY_RANGE_RE = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/;
const TIME_RE = /^([01]?\d|2[0-8]):([0-5]\d)$/;
const SPAN_RE = /^([0-2]?\d:[0-5]\d)-([0-4]?\d:[0-5]\d)$/;

function parseTime(s: string): number | null {
  const m = TIME_RE.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtTime(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  // keep "24:00" for an end of day
  const hh = min === 1440 ? 24 : h;
  return `${String(hh).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function expandDayRange(from: DayCode, to: DayCode | undefined): number[] {
  const a = DAY_CODES.indexOf(from);
  if (!to) return [a];
  const b = DAY_CODES.indexOf(to);
  const out: number[] = [];
  for (let i = a; ; i = (i + 1) % 7) {
    out.push(i);
    if (i === b || out.length > 7) break;
  }
  return out;
}

/**
 * Parse the common subset of the OSM opening_hours syntax:
 * `24/7`, weekday lists/ranges (`Mo-Fr`, `Mo,We`, `Fr-Mo`), `PH`, time spans (`09:00-17:00`, several
 * separated by `,`, overnight `18:00-02:00`), `off`/`closed`, rules separated by `;` and additional
 * rules separated by `,`. Returns null for anything else (months, weeks, sunrise, comments …).
 */
export function parseOpeningHours(raw: string | null | undefined): ParsedOpeningHours | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 255) return null;
  if (/^24\/7$/.test(text)) return { alwaysOpen: true, rules: [] };
  if (/["|]/.test(text)) return null; // comments and fallback rules are not supported

  const rules: OpeningRule[] = [];
  for (const part of text.split(';')) {
    const ruleText = part.trim();
    if (!ruleText) continue;
    // Normalise separators so "Mo - Fr 09:00 - 17:00 , 18:00-20:00" tokenises cleanly.
    const tokens = ruleText
      .replace(/\s*-\s*/g, '-')
      .replace(/\s*,\s*/g, ',')
      .split(' ')
      .filter(Boolean);

    let current: OpeningRule | null = null;
    let sawTime = false;
    const startRule = (additional: boolean): OpeningRule => {
      const r: OpeningRule = {
        days: [],
        allDays: true,
        publicHolidays: false,
        spans: [],
        closed: false,
        dayLabel: '',
        additional,
      };
      rules.push(r);
      sawTime = false;
      return r;
    };

    for (const token of tokens) {
      // A token may itself be a comma list mixing days and spans: "Mo,We" / "09:00-12:00,14:00-18:00"
      // or "17:00,Sa" (additional rule). Walk its comma-separated items.
      const items = token.split(',').filter(Boolean);
      for (const item of items) {
        const day = DAY_RANGE_RE.exec(item);
        if (day || item === 'PH') {
          if (!current || sawTime || current.closed) current = startRule(Boolean(current));
          current.allDays = false;
          if (item === 'PH') {
            current.publicHolidays = true;
            current.dayLabel = current.dayLabel ? `${current.dayLabel}, public holidays` : 'Public holidays';
          } else {
            const from = day![1] as DayCode;
            const to = day![2] as DayCode | undefined;
            for (const d of expandDayRange(from, to)) if (!current.days.includes(d)) current.days.push(d);
            const label = to ? `${DAY_NAMES[from]}–${DAY_NAMES[to]}` : DAY_NAMES[from];
            current.dayLabel = current.dayLabel ? `${current.dayLabel}, ${label}` : label;
          }
          continue;
        }
        const span = SPAN_RE.exec(item);
        if (span) {
          if (!current) current = startRule(false);
          const start = parseTime(span[1]!);
          let end = parseTime(span[2]!);
          if (start === null || end === null || start >= 1440) return null;
          if (end <= start) end += 1440; // overnight
          if (end - start > 1440) return null;
          current.spans.push({ start, end });
          sawTime = true;
          continue;
        }
        if (item === 'off' || item === 'closed') {
          if (!current) current = startRule(false);
          current.closed = true;
          current.spans = [];
          sawTime = true;
          continue;
        }
        if (item === 'open') {
          if (!current) current = startRule(false);
          current.spans.push({ start: 0, end: 1440 });
          sawTime = true;
          continue;
        }
        return null; // unsupported token → let callers fall back to the raw string
      }
    }
  }
  if (!rules.length) return null;
  for (const r of rules) {
    if (r.allDays) r.days = [0, 1, 2, 3, 4, 5, 6];
    // "Mo-Fr" without times means open all day on those days.
    if (!r.closed && !r.spans.length) r.spans.push({ start: 0, end: 1440 });
  }
  return { alwaysOpen: false, rules };
}

function spanLabel(s: TimeSpan): string {
  if (s.start === 0 && s.end === 1440) return '24 hours';
  return `${fmtTime(s.start)}–${s.end === 1440 ? '24:00' : fmtTime(s.end)}`;
}

/**
 * Human friendly opening hours, e.g. "Mo-Fr 09:00-17:00; Sa 10:00-14:00" →
 * "Mon–Fri 09:00–17:00 · Sat 10:00–14:00". Unknown syntax is returned unchanged (trimmed).
 */
export function prettifyOpeningHours(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const parsed = parseOpeningHours(raw);
  if (!parsed) return raw.trim();
  if (parsed.alwaysOpen) return 'Open 24/7';
  const parts = parsed.rules.map((r) => {
    const days = r.allDays || r.dayLabel === 'Mon–Sun' ? 'Daily' : r.dayLabel;
    const times = r.closed ? 'closed' : r.spans.map(spanLabel).join(', ');
    return `${days} ${times}`.trim();
  });
  return parts.join(' · ');
}

/** Baghdad is UTC+3 all year (no DST since 2008). */
const BAGHDAD_OFFSET_MIN = 180;

/** Weekday (0 = Monday) and minute of day in Baghdad local time. */
export function baghdadClock(now: Date = new Date()): { day: number; minute: number } {
  const t = new Date(now.getTime() + BAGHDAD_OFFSET_MIN * 60_000);
  const jsDay = t.getUTCDay(); // 0 = Sunday
  return { day: (jsDay + 6) % 7, minute: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/**
 * Evaluate parsed hours at a moment (Baghdad time). Rules with a weekday selector replace earlier rules
 * for those days (OSM semantics); additional rules add spans; public-holiday-only rules are ignored.
 * Returns null when it cannot be decided.
 */
export function isOpenAt(parsed: ParsedOpeningHours | null, now: Date = new Date()): boolean | null {
  if (!parsed) return null;
  if (parsed.alwaysOpen) return true;
  const week: TimeSpan[][] = [[], [], [], [], [], [], []];
  for (const r of parsed.rules) {
    if (!r.days.length) continue; // PH only
    for (const d of r.days) {
      if (r.closed) week[d] = [];
      else if (r.additional) week[d] = [...week[d]!, ...r.spans];
      else week[d] = [...r.spans];
    }
  }
  const { day, minute } = baghdadClock(now);
  const today = week[day]!;
  if (today.some((s) => minute >= s.start && minute < s.end)) return true;
  const yesterday = week[(day + 6) % 7]!;
  return yesterday.some((s) => s.end > 1440 && minute < s.end - 1440);
}

/** "Open now" / "Closed now" for simple schedules, otherwise null. */
export function openState(raw: string | null | undefined, now: Date = new Date()): { open: boolean; label: string } | null {
  const parsed = parseOpeningHours(raw);
  const open = isOpenAt(parsed, now);
  if (open === null) return null;
  if (parsed?.alwaysOpen) return { open: true, label: 'Open 24/7' };
  return { open, label: open ? 'Open now' : 'Closed now' };
}

// ---------------------------------------------------------------------------------------------
// Misc. labels & links
// ---------------------------------------------------------------------------------------------

/** "example.com" for "https://www.example.com/path" (null for unsafe / non-web URLs). */
export function websiteLabel(url: string | null | undefined): string | null {
  const safe = safeUrl(url);
  if (!safe || !/^https?:/i.test(safe)) return null;
  try {
    return new URL(safe).hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

const PRICE_TEXT: Record<PriceLevel, string> = {
  1: 'Budget',
  2: 'Moderate',
  3: 'Upscale',
  4: 'Luxury',
};

/** Price level → `{ symbols: '$$', text: 'Moderate' }`, or null when unknown. */
export function priceInfo(level: number | null | undefined): { symbols: string; text: string; level: PriceLevel } | null {
  if (level !== 1 && level !== 2 && level !== 3 && level !== 4) return null;
  return { symbols: '$'.repeat(level), text: PRICE_TEXT[level], level };
}

/** Valid hotel star rating 1–5 (rounded), or null. */
export function starCount(stars: number | null | undefined): number | null {
  if (typeof stars !== 'number' || !Number.isFinite(stars)) return null;
  const n = Math.round(stars);
  return n >= 1 && n <= 5 ? n : null;
}

/** "33.31520° N, 44.36610° E" */
export function formatLatLon(lat: number, lon: number, digits = 5): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(digits)}° ${ns}, ${Math.abs(lon).toFixed(digits)}° ${ew}`;
}

/** Google Maps directions to the POI (no API key needed). */
export function directionsUrl(poi: Pick<Poi, 'lat' | 'lon'>): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${poi.lat.toFixed(6)},${poi.lon.toFixed(6)}`;
}

/** The OSM object page when we know it, otherwise a marker link at the coordinates. */
export function openStreetMapUrl(poi: Pick<Poi, 'lat' | 'lon' | 'osmId'>): string {
  if (poi.osmId && /^(node|way|relation)\/\d+$/.test(poi.osmId)) return `https://www.openstreetmap.org/${poi.osmId}`;
  const lat = poi.lat.toFixed(6);
  const lon = poi.lon.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;
}

/** Community submissions approved within the last `days` days get a "New" badge. */
export function isNewPoi(poi: Pick<Poi, 'source' | 'status' | 'reviewedAt'>, now = Date.now(), days = 30): boolean {
  if (poi.source !== 'form' || poi.status !== 'approved' || !poi.reviewedAt) return false;
  const age = now - poi.reviewedAt;
  return age >= -86_400_000 && age <= days * 86_400_000;
}
