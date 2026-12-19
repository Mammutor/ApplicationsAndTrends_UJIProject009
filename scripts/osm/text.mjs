// @ts-check
/**
 * Text helpers for the OpenStreetMap pipeline — pure and dependency-free.
 *
 * Baghdad's OSM data mixes Modern Standard Arabic, Iraqi dialect spellings (گ/چ for
 * g/ch, ة written as ه), Persian/Kurdish letters, Latin transliterations in any case and
 * presentation-form glyphs. `foldText()` maps all of that onto one comparable form, and
 * `keywordRegex()` matches words in it with Arabic-aware word boundaries.
 */

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** True if the string contains Arabic-script characters. */
export function hasArabic(s) {
  return typeof s === 'string' && ARABIC_SCRIPT.test(s);
}

/** True if the string contains Latin letters. */
export function hasLatin(s) {
  return typeof s === 'string' && /[A-Za-z\u00C0-\u024F]/.test(s);
}

const LETTER_MAP = /** @type {Record<string, string>} */ ({
  'ى': 'ي', // alef maksura
  'ی': 'ي', // Farsi yeh
  'ة': 'ه', // ta marbuta (often written as ه in Iraqi usage)
  'ک': 'ك', // keheh
  'گ': 'ك', // gaf (Iraqi "g": گهوة = قهوة = coffee house)
  'ڤ': 'ف',
  'چ': 'ج', // tcheh (Iraqi "ch": چاي = tea)
  'پ': 'ب',
  'ژ': 'ز',
  'ٱ': 'ا',
});

/**
 * Fold text for comparison: NFKC (presentation forms, superscript digits), lower case,
 * no Latin diacritics, no Arabic diacritics/tatweel/hamza seats (أ إ آ ؤ ئ → ا ا ا و ي),
 * unified letter variants, ASCII digits, single spaces.
 * @param {unknown} s
 * @returns {string}
 */
export function foldText(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036F\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .normalize('NFC')
    .replace(/[ىیةکگڤچپژٱ]/g, (c) => LETTER_MAP[c] ?? c)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Compact key for exact-name comparisons: folded, letters and digits only. */
export function nameKey(s) {
  return foldText(s).replace(/[^\p{L}\p{N}]+/gu, '');
}

const ARABIC_CLITICS = '(?:و|ف|ب|ل)?(?:ال|لل)?';

/**
 * Build one case-insensitive regex that finds any of `words` in FOLDED text.
 *  - Words are folded too, so they can be written naturally ("حديقة", "Café").
 *  - Every word must start at a word boundary. Arabic words may carry the usual
 *    clitics (و ف ب ل + ال), so "حديقة" also matches "والحديقة".
 *  - A leading "=" requires a whole word ("=مكتب" = office, not "مكتبة" = bookshop).
 *  - Without "=", the word is a prefix/stem ("restaurant" matches "restaurants").
 * @param {readonly string[]} words
 * @returns {RegExp}
 */
export function keywordRegex(words) {
  const parts = words.map((w) => {
    const exact = w.startsWith('=');
    const folded = foldText(exact ? w.slice(1) : w);
    const body = folded.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
    const prefix = hasArabic(folded) ? ARABIC_CLITICS : '';
    return prefix + body + (exact ? '(?![\\p{L}\\p{N}])' : '');
  });
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})`, 'u');
}

/**
 * Build a regex that matches when the folded text STARTS with one of `words`
 * (after optional Arabic clitics or the English article).
 * @param {readonly string[]} words
 */
export function leadingWordRegex(words) {
  const parts = words.map((w) => {
    const folded = foldText(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (hasArabic(folded) ? ARABIC_CLITICS : '(?:the\\s+)?') + folded;
  });
  return new RegExp(`^(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'u');
}

/**
 * Does any of the strings (folded) match the regex?
 * @param {RegExp} re
 * @param {ReadonlyArray<string | undefined | null>} strings
 */
export function anyMatch(re, strings) {
  return strings.some((s) => typeof s === 'string' && s !== '' && re.test(foldText(s)));
}

/** Collapse whitespace (incl. newlines and NBSP) and trim. */
export function squish(s) {
  return String(s ?? '')
    .replace(/[\s\u00A0\u200B]+/g, ' ')
    .trim();
}

/**
 * Title-case a Latin name that was typed entirely in lower case ("cafe hmada" → "Cafe Hmada").
 * Names with any capital letter, or with Arabic script, are returned unchanged.
 * @param {string} s
 */
export function tidyLatinCase(s) {
  if (!/[a-z]/.test(s) || /[A-Z]/.test(s) || hasArabic(s)) return s;
  return s.replace(/(^|[\s\-–—/(&])(\p{Ll})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

/**
 * Shorten to at most `max` UTF-16 units, cutting at a word boundary and adding "…".
 * @param {string} s
 * @param {number} max
 */
export function truncate(s, max) {
  if (s.length <= max) return s;
  let cut = s.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > max * 0.6) cut = cut.slice(0, lastSpace);
  // Never leave half of a surrogate pair at the end.
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.replace(/[\s,;:–—-]+$/, '')}…`;
}

const ENTITIES = /** @type {Record<string, string>} */ ({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
});

/** Decode the HTML entities that appear in Wikimedia metadata. */
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    const c = String(code);
    if (c[0] === '#') {
      const n = c[1] === 'x' || c[1] === 'X' ? Number.parseInt(c.slice(2), 16) : Number.parseInt(c.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[c.toLowerCase()] ?? m;
  });
}

/** HTML fragment (e.g. Commons "Artist") → plain text. */
export function htmlToText(html) {
  if (typeof html !== 'string') return '';
  const noTags = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  return squish(decodeEntities(noTags));
}

// Abbreviations after which a period does NOT end a sentence.
const ABBREVIATION = /(?:^|[\s(.])(?:c|ca|approx|est|St|Dr|Mr|Mrs|Ms|Prof|Jr|Sr|No|Nos|vs|etc|e\.g|i\.e|Mt|Gen|Lt|Col|Capt|Rev|Inc|Ltd|Co|[A-Z])\.$/;

/**
 * Split English prose into sentences (good enough for Wikipedia lead paragraphs).
 * @param {string} text
 * @returns {string[]}
 */
export function splitSentences(text) {
  const t = squish(text);
  /** @type {string[]} */
  const out = [];
  const re = /[.!?]["'”’)\]]*\s+(?=["'“‘(]?[A-Z0-9\u00C0-\u024F])/g;
  let start = 0;
  /** @type {RegExpExecArray | null} */
  let m;
  while ((m = re.exec(t))) {
    const end = m.index + m[0].trimEnd().length;
    const candidate = t.slice(start, end);
    if (ABBREVIATION.test(candidate.replace(/["'”’)\]]+$/, ''))) continue;
    out.push(candidate.trim());
    start = m.index + m[0].length;
  }
  if (start < t.length) out.push(t.slice(start).trim());
  return out.filter(Boolean);
}

/**
 * Remove parentheticals that only carry foreign-script names, transliterations or
 * pronunciation ("(Arabic: جامع …, romanized: …)") — noise in a short card text.
 * @param {string} text
 */
export function stripForeignParentheticals(text) {
  let s = String(text);
  for (let i = 0; i < 3; i++) {
    const next = s.replace(/\s*\(([^()]*)\)/g, (m, inner) => {
      const x = String(inner);
      if (hasArabic(x) || /^\s*(?:arabic|persian|kurdish|turkish|syriac|hebrew|aramaic|lit\.|transl\.|romani[sz]ed|also (?:spelled|known)|pronounced|listen)\b/i.test(x)) {
        return '';
      }
      return m;
    });
    if (next === s) break;
    s = next;
  }
  return squish(s.replace(/\s+([,.;:])/g, '$1'));
}

/**
 * The first 1–`maxSentences` sentences of `text` that fit in `maxChars`
 * (a single over-long first sentence is truncated at a word boundary).
 * @param {string} text
 * @param {{ maxChars?: number, maxSentences?: number }} [opts]
 */
export function firstSentences(text, opts = {}) {
  const { maxChars = 400, maxSentences = 3 } = opts;
  const sentences = splitSentences(stripForeignParentheticals(text));
  let out = '';
  for (const s of sentences.slice(0, maxSentences)) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > maxChars) break;
    out = next;
  }
  if (!out && sentences[0]) out = truncate(sentences[0], maxChars);
  return out;
}
