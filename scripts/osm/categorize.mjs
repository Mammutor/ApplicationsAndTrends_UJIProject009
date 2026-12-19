// @ts-check
/**
 * OpenStreetMap tags → Salam Baghdad category + readable subcategory
 * (category ids and OSM tags: docs/ARCHITECTURE.md §3, src/lib/categories.ts).
 *
 *   categorize(tags) → { category, subcategory } | null
 *   classify(tags)   → the same, or { excluded: '<reason>' } (used for pipeline statistics)
 *
 * PRECEDENCE — the first matching rule wins. Principle: what a visitor can DO at the place
 * decides the category; `historic=*` only qualifies the subcategory of a functioning place.
 *
 *   1. Accommodation  tourism=hotel|motel → hotel · tourism=hostel|guest_house|apartment → hostel.
 *                     A hotel in a historic building stays a hotel; its restaurant does not count.
 *   2. Museums        tourism=museum|gallery, amenity=arts_centre → museum (a museum in a palace
 *                     is a museum).
 *   3. Food & drink   amenity=cafe → cafe · amenity=restaurant|fast_food|food_court → restaurant
 *                     (historic=* gives "Historic café", e.g. Shabandar Café).
 *   4. Shopping       amenity=marketplace, shop=mall|department_store|books|gift|art|craft|antiques.
 *   5. Worship        amenity=place_of_worship → religious, ONLY if notable (wikidata, wikipedia,
 *                     name:en, historic, heritage or tourism tag). DECISION — historic mosques:
 *                     an ACTIVE place of worship stays in "Mosques & Shrines" (where visitors look
 *                     for it, with prayer-time etiquette) and gets the subcategory "Historic mosque"
 *                     / "Historic church"; a historic=* mosque WITHOUT amenity=place_of_worship
 *                     (ruin, former mosque) is heritage "Historic mosque".
 *   6. Venues         tourism=theme_park|zoo, amenity=theatre|cinema → attraction (before parks
 *                     and heritage: an amusement park inside a park is the amusement park).
 *   7. Parks          leisure=park|garden → park (historic=* gives "Historic park/garden").
 *   8. Heritage       historic=* (except battlefield, boundary_stone, milestone, plaques) → heritage.
 *                     Heritage beats the generic tourism=attraction|viewpoint.
 *   9. Attractions    tourism=attraction|viewpoint → attraction.
 *  10. Anything else (incl. place=* nodes, which only provide district names) → excluded.
 *
 * QUALITY GATES. Every POI needs a meaningful, non-generic name ("مطعم", "Mall" are not names).
 * Closed / disused / abandoned venues are dropped (except heritage). fast_food needs name:en,
 * cuisine or brand. In Baghdad several tags are widely misused by mobile-app edits — e.g.
 * tourism=viewpoint on police stations, historic=ruins on private houses, tourism=guest_house
 * on factories — so these "noisy" tags are kept only with EVIDENCE (wikidata / wikipedia /
 * Commons image / heritage tag) or a category KEYWORD in one of the names (Arabic or English)
 * and no JUNK keyword (street, company, police, hospital, factory…). Events mapped as places
 * ("Execution of …", "Battle of …") are always dropped. All word lists are below.
 */
import { anyMatch, foldText, keywordRegex, leadingWordRegex } from './text.mjs';

/** @typedef {Readonly<Record<string, string | undefined>>} Tags */
/** @typedef {'hotel'|'hostel'|'cafe'|'restaurant'|'museum'|'heritage'|'religious'|'park'|'shopping'|'attraction'|'other'} CategoryId */
/** @typedef {{ category: CategoryId, subcategory: string }} Categorization */
/** @typedef {Categorization | { excluded: string }} Classification */

// ──────────────────────────────────────────────────────────────────────────────
// Vocabulary (written naturally; keywordRegex() folds Arabic variants and case).
// "=word" = whole word only; otherwise the word is a stem/prefix.
// ──────────────────────────────────────────────────────────────────────────────

/** Not a junk-free name for any noisy tag: businesses, offices, institutions. */
const JUNK_CORE = keywordRegex([
  'شركة', '=مكتب', 'مكاتب', 'دائرة', 'مديرية', 'وزارة', 'هيئة', 'مركز شرطة', 'شرطة', 'مستشفى',
  'مستوصف', 'عيادة', 'مختبر', 'صيدلية', 'معمل', 'مصنع', 'ورشة', 'مخزن', 'مخازن', 'كراج', 'محطة',
  'مولدة', '=مولد', '=محل', 'محلات', 'صيرفة', 'مصرف', '=بنك', 'مجمع سكني', 'سكني', '=سكن', 'عمارة',
  'بناية', 'لواء', '=فوج', 'معسكر', 'قيادة', 'استخبارات', '=مقر', 'سيطرة', 'ثكنة', 'مدرسة', 'روضة',
  'كلية', 'جامعة', 'معهد', 'بلدية', 'company', '=co', 'office', 'police', 'hospital', 'clinic',
  'pharmacy', 'laborator', 'factory', 'workshop', 'warehouse', 'garage', '=station', 'generator',
  '=bank', 'ministry', 'directorate', 'department', 'authority', 'residential', 'brigade', 'regiment',
  '=camp', 'checkpoint', 'headquarter', '=hq', 'command', 'school', 'college', 'universit', 'institute',
  'municipal',
]);

/** Places that are not destinations: streets, entrances, neighbourhoods (not used for parks). */
const JUNK_PLACE = keywordRegex([
  'شارع', 'طريق', 'مدخل', 'مخرج', 'تقاطع', 'مجسر', '=جسر', '=حي', 'محلة', 'منطقة', 'قرية', 'مسار',
  'street', '=st', 'road', 'entrance', '=exit', 'intersection', 'bridge', 'neighborhood',
  'neighbourhood', '=district', 'village', 'pipeline',
]);

/** Events mapped as places — never a POI. Matched at the START of a name. */
const EVENT = leadingWordRegex([
  'اغتيال', 'اعدام', 'إعدام', 'انقلاب', 'حرب', 'معركة', 'مجزرة', 'تفجير', 'غزو', 'ثورة',
  'assassination', 'execution', 'coup', 'war', 'battle', 'massacre', 'bombing', 'invasion', 'revolution', 'siege',
]);

const W = {
  stay: keywordRegex([
    'فندق', 'فنادق', '=نزل', 'ضيافة', 'مضيف', 'شقق', 'شقة', 'استراحة', 'موتيل', 'هوتيل', 'منتجع', 'سويت',
    'hotel', 'hostel', 'motel', '=inn', 'guest', 'apartment', 'suites', 'lodge', 'resort', '=bnb', 'b&b',
  ]),
  apartHotel: keywordRegex(['شقق فندقية', 'apart', 'suites', 'سويت']),
  resort: keywordRegex(['منتجع', 'resort']),
  museum: keywordRegex(['متحف', 'متاحف', 'museum', 'gallery', 'كاليري', 'غاليري', 'جاليري', 'معرض', '=فن', 'فنون', 'فنان', 'art']),
  mall: keywordRegex([
    '=مول', 'مولات', '=mall', 'سنتر', 'center', 'centre', 'plaza', 'بلازا', 'مجمع تجاري', 'مركز تسوق',
    'shopping', 'hypermarket', 'هايبر', 'اورزدي', 'orosdi', 'department store',
  ]),
  mallOnly: keywordRegex(['=مول', 'مولات', '=mall', 'سنتر', 'center', 'centre', 'plaza', 'بلازا', 'مجمع تجاري', 'مركز تسوق', 'shopping']),
  book: keywordRegex(['مكتبة', 'مكتبات', '=كتب', '=كتاب', 'book', 'comic', 'دار نشر', 'publish', 'وراقين', 'library']),
  bookJunk: keywordRegex(['استنساخ', 'طباعة', 'مطبعة', 'قرطاسية', 'ترجمة', 'ساعات', 'copy', 'print', 'stationer', 'translat']),
  theatre: keywordRegex(['مسرح', 'مسارح', 'theat', 'سيرك', 'circus', 'اوبرا', 'opera', 'قاعة', '=hall', 'auditorium', 'concert', 'حفلات']),
  cinema: keywordRegex(['سينما', 'سينمه', 'سينمات', 'cinema', 'movie', 'imax', '=film']),
  park: keywordRegex([
    'حديقة', 'حدائق', 'متنزه', 'منتزه', 'بارك', '=park', '=parks', 'garden', 'كورنيش', 'corniche', 'جزيرة',
    'island', 'غابة', 'غابات', 'forest', 'ساحة', 'square', 'بستان', 'بساتين', 'نخيل', 'palm', 'riverside',
    'شاطئ', '=شط',
  ]),
  attraction: keywordRegex([
    'بارك', '=park', 'متنزه', 'منتزه', 'العاب', 'ملاهي', 'ملاهى', 'games', '=fun', 'kids', 'اطفال', '=land',
    'لاند', 'جزيرة', 'island', 'برج', 'tower', 'نصب', 'تمثال', 'statue', 'monument', 'متحف', 'museum',
    'aquarium', 'حديقة حيوان', 'zoo', 'شلال', 'waterfall', 'بحيرة', 'lake', 'كورنيش', 'corniche', 'نافورة',
    'fountain', '=قصر', 'palace', 'ساعة', 'clock', 'مدينة العاب', 'theme',
  ]),
  viewpoint: keywordRegex(['مطل', 'اطلالة', 'إطلالة', 'view', 'panoram', 'بانوراما', 'برج', 'tower', 'observation', 'مرصد']),
  heritage: keywordRegex([
    'نصب', 'تمثال', '=باب', 'بوابة', '=سور', 'اسوار', '=قصر', 'قصور', '=خان', 'مرقد', 'ضريح', '=قبر',
    'مقبرة', '=حمام', '=تل', 'تلول', 'اثري', 'اثار', 'آثار', 'قوس', 'برج', 'قلعة', 'منارة', 'مأذنة',
    'شناشيل', 'قشلة', 'ساعة', 'ملجأ', 'ملجئ', 'كنيسة', '=كنيس', '=جامع', 'مسجد', '=دير', 'monument',
    'memorial', 'statue', 'gate', '=bab', '=wall', 'walls', 'palace', '=khan', 'caravanserai', 'shrine',
    'tomb', 'mausoleum', 'grave', 'cemetery', '=tell', 'mound', '=arch', 'tower', 'minaret', 'madras',
    'hammam', 'bathhouse', 'ruin', 'archaeolog', 'citadel', '=fort', 'castle', 'church', 'synagogue',
    'mosque', 'locomotive', 'heritage', 'historic', 'ancient', 'kingdom', 'clock',
  ]),
  ruins: keywordRegex(['اثري', 'اثار', 'آثار', 'اطلال', 'خرائب', '=تل', '=قصر', '=باب', '=سور', '=خان', 'ruin', 'archaeolog', 'ancient', '=tell', 'palace', 'gate']),
  // Cafés
  shisha: keywordRegex(['شيشة', 'نركيلة', 'اركيلة', 'ناركيلة', 'shisha', 'hookah', 'nargil', 'argil', 'hubbly']),
  iceCream: keywordRegex(['ايسكريم', 'ايس كريم', 'آيس كريم', 'ice cream', 'icecream', 'gelato', 'جيلاتو', 'بوظة', 'دوندرمة']),
  juice: keywordRegex(['عصير', 'عصائر', 'juice', 'smoothie']),
  sweets: keywordRegex(['حلويات', '=كيك', 'كعك', 'sweets', 'dessert', '=cake', 'cakes', 'donut', 'waffle', 'كنافة', 'بقلاوة', 'baklava', 'kunafa', 'crepe', 'كريب']),
  bookCafe: keywordRegex(['=كتاب', '=كتب', 'book', 'library', 'مكتبة']),
  tea: keywordRegex(['=شاي', '=جاي', 'چاي', '=tea', '=chai', '=chay']),
  traditionalCafe: keywordRegex(['مقهى', 'مقاهي', '=قهوة', '=كهوة', 'گهوة', 'جايخانة', 'چايخانة', 'chaikhana', 'gahwa', 'qahwa', 'kahwa']),
  coffee: keywordRegex(['كوفي', 'كافيه', '=كافي', 'coffee', '=cafe', 'cafe', 'espresso', 'barista', 'roaster']),
  // Worship
  shrine: keywordRegex(['مرقد', 'مراقد', 'ضريح', 'مقام', 'عتبة', 'حضرة', '=مشهد', 'shrine', 'mausoleum', '=tomb', 'mashhad', 'maqam', 'marqad']),
  mosque: keywordRegex(['=جامع', 'جوامع', 'مسجد', 'مساجد', 'mosque', 'masjid', '=jami']),
  husseiniya: keywordRegex(['حسينية', 'husseiniy', 'hussainiy', 'husayniy', 'hussainia', 'husseinia', 'hussiniya']),
  church: keywordRegex(['كنيسة', 'كنائس', 'كاتدرائية', '=دير', 'church', 'cathedral', 'chapel', 'monastery', 'basilica', 'parish']),
  cathedral: keywordRegex(['كاتدرائية', 'cathedral']),
  monastery: keywordRegex(['=دير', 'monastery']),
  synagogue: keywordRegex(['=كنيس', 'synagogue']),
  mandaean: keywordRegex(['=مندي', 'mandi', 'mandaean', 'صابئة', 'صابئي', 'مندائي']),
  // Tombs
  shrineTomb: keywordRegex(['مرقد', 'مقام', 'عتبة', 'حضرة', 'shrine', 'maqam', 'marqad']),
  mausoleum: keywordRegex(['ضريح', 'mausoleum']),
  grave: keywordRegex(['=قبر', 'grave']),
  // Parks / attractions
  riverside: keywordRegex(['كورنيش', 'corniche', 'riverside', 'شاطئ', '=شط', 'دجلة', 'tigris']),
  island: keywordRegex(['جزيرة', 'island']),
  familyPark: keywordRegex(['عائلي', 'العائلة', 'family']),
  leisurePark: keywordRegex(['ترفيهي', 'ترفيه', 'recreation', 'entertainment']),
  amusement: keywordRegex(['العاب', 'ملاهي', 'ملاهى', 'games', '=fun', 'kids', 'اطفال', '=land', 'لاند', 'مدينة العاب', 'theme']),
  tower: keywordRegex(['برج', 'tower']),
  palace: keywordRegex(['=قصر', 'قصور', 'palace']),
  monumentWord: keywordRegex(['نصب', 'تمثال', 'statue', 'monument']),
  circus: keywordRegex(['سيرك', 'circus']),
  theatreWord: keywordRegex(['مسرح', 'مسارح', 'theat']),
  concert: keywordRegex(['اوبرا', 'opera', 'concert', 'حفلات موسيقية', 'موسيقى', 'symphony']),
  hall: keywordRegex(['قاعة', '=hall', 'auditorium']),
  // Museums
  artMuseum: keywordRegex(['=فن', 'فنون', 'تشكيلي', 'كولبنكيان', 'art', 'gulbenkian']),
  nationalMuseum: keywordRegex(['وطني', 'national']),
  folkMuseum: keywordRegex(['تراث', 'فلكلور', 'فولكلور', 'شعبي', 'ازياء', 'folk', 'heritage', 'costume']),
  militaryMuseum: keywordRegex(['حربي', 'عسكري', 'طيران', 'طائرات', 'military', 'aviation', 'aircraft', '=war']),
  naturalMuseum: keywordRegex(['جيولوج', 'طبيعي', 'geolog', 'natural history']),
};

/** Heritage subcategory from words in the name, in priority order. */
const HERITAGE_BY_NAME = /** @type {Array<[RegExp, string]>} */ ([
  [keywordRegex(['ساعة', 'clock']), 'Clock tower'],
  [keywordRegex(['=باب', 'بوابة', 'gate', '=bab']), 'City gate'],
  [keywordRegex(['=سور', 'اسوار', 'city wall', 'walls']), 'City walls'],
  [keywordRegex(['=خان', 'caravanserai', '=khan']), 'Caravanserai'],
  [keywordRegex(['مدرسة', 'madras']), 'Historic madrasa'],
  [keywordRegex(['=حمام', 'hammam', 'bathhouse', '=bath']), 'Historic bathhouse'],
  [keywordRegex(['=قصر', 'قصور', 'palace']), 'Palace'],
  [keywordRegex(['تمثال', 'statue', '=bust']), 'Statue'],
  [keywordRegex(['نصب', 'قوس', 'monument', '=arch']), 'Monument'],
  [keywordRegex(['مرقد', 'ضريح', 'مقام', 'shrine', 'mausoleum']), 'Shrine'],
  [keywordRegex(['=جامع', 'مسجد', 'mosque']), 'Historic mosque'],
  [keywordRegex(['كنيسة', '=دير', 'church', 'monastery']), 'Historic church'],
  [keywordRegex(['=كنيس', 'synagogue']), 'Historic synagogue'],
  [keywordRegex(['=تل', 'تلول', '=tell', 'mound']), 'Archaeological site'],
  [keywordRegex(['locomotive', 'قاطرة', 'قطار']), 'Historic locomotive'],
  [keywordRegex(['شناشيل', 'shanasheel', 'shanashil']), 'Historic house'],
]);

/** historic=<value> → subcategory (when no name rule applies). */
const HISTORIC_LABELS = /** @type {Record<string, string>} */ ({
  monument: 'Monument',
  memorial: 'Memorial',
  archaeological_site: 'Archaeological site',
  ruins: 'Ruins',
  building: 'Historic building',
  castle: 'Castle',
  palace: 'Palace',
  fort: 'Fort',
  citywalls: 'City walls',
  city_gate: 'City gate',
  gate: 'Historic gate',
  tomb: 'Tomb',
  mosque: 'Historic mosque',
  church: 'Historic church',
  minaret: 'Minaret',
  house: 'Historic house',
  manor: 'Historic mansion',
  bridge: 'Historic bridge',
  tower: 'Historic tower',
  district: 'Historic district',
  heritage: 'Heritage site',
  locomotive: 'Historic locomotive',
  railway_car: 'Historic railway car',
  aircraft: 'Historic aircraft',
  tank: 'Historic tank',
  cannon: 'Historic cannon',
  ship: 'Historic ship',
  wreck: 'Shipwreck',
  school: 'Historic school',
  cemetery: 'Historic cemetery',
});

const MEMORIAL_LABELS = /** @type {Record<string, string>} */ ({
  statue: 'Statue',
  bust: 'Statue',
  sculpture: 'Sculpture',
  war_memorial: 'War memorial',
  obelisk: 'Obelisk',
  stele: 'Stele',
});

const CASTLE_LABELS = /** @type {Record<string, string>} */ ({
  palace: 'Palace',
  stately: 'Historic mansion',
  fortress: 'Fortress',
  defensive: 'Fortress',
  citadel: 'Citadel',
});

/** historic=* values that are not places to visit. */
const HISTORIC_SKIP = new Set(['no', 'battlefield', 'boundary_stone', 'milestone', 'wayside_cross', 'stone', 'optical_telegraph', 'event']);
const MEMORIAL_SKIP = new Set(['plaque', 'blue_plaque', 'stolperstein', 'ghost_bike']);

/** OSM cuisine value → subcategory. Unknown values (there are odd ones) are ignored. */
const CUISINE_LABELS = /** @type {Record<string, string>} */ ({
  iraqi: 'Iraqi cuisine',
  local: 'Iraqi cuisine',
  regional: 'Iraqi cuisine',
  arab: 'Arabic cuisine',
  arabic: 'Arabic cuisine',
  middle_eastern: 'Middle Eastern cuisine',
  oriental: 'Middle Eastern cuisine',
  lebanese: 'Levantine cuisine',
  syrian: 'Levantine cuisine',
  levantine: 'Levantine cuisine',
  turkish: 'Turkish cuisine',
  persian: 'Persian cuisine',
  iranian: 'Persian cuisine',
  kurdish: 'Kurdish cuisine',
  yemeni: 'Yemeni cuisine',
  egyptian: 'Egyptian cuisine',
  moroccan: 'Moroccan cuisine',
  mediterranean: 'Mediterranean cuisine',
  greek: 'Greek cuisine',
  indian: 'Indian cuisine',
  pakistani: 'Indian cuisine',
  chinese: 'Chinese cuisine',
  japanese: 'Japanese cuisine',
  sushi: 'Japanese cuisine',
  ramen: 'Japanese cuisine',
  korean: 'Korean cuisine',
  thai: 'Thai cuisine',
  asian: 'Asian cuisine',
  italian: 'Italian cuisine',
  pasta: 'Italian cuisine',
  italian_pizza: 'Pizza',
  pizza: 'Pizza',
  french: 'French cuisine',
  american: 'American cuisine',
  mexican: 'Mexican cuisine',
  international: 'International cuisine',
  burger: 'Burgers',
  chicken: 'Chicken',
  fried_chicken: 'Chicken',
  friture: 'Fried food',
  kebab: 'Grill & kebab',
  grill: 'Grill & kebab',
  barbecue: 'Grill & kebab',
  bbq: 'Grill & kebab',
  steak_house: 'Steakhouse',
  shawarma: 'Shawarma',
  falafel: 'Falafel',
  sandwich: 'Sandwiches',
  deli: 'Sandwiches',
  saj: 'Sandwiches',
  fish: 'Fish & seafood',
  seafood: 'Fish & seafood',
  fish_and_chips: 'Fish & seafood',
  breakfast: 'Breakfast',
  fine_dining: 'Fine dining',
  diner: 'Diner',
  dessert: 'Desserts & sweets',
  cake: 'Desserts & sweets',
  donut: 'Desserts & sweets',
  crepe: 'Desserts & sweets',
  ice_cream: 'Ice cream',
  juice: 'Juices',
});

/** Cuisine guessed from the name when no usable cuisine tag exists (first match wins). */
const CUISINE_BY_NAME = /** @type {Array<[RegExp, string]>} */ ([
  [keywordRegex(['مسكوف', 'مزكوف', 'masgouf', 'masguf', 'mazgouf', 'masgoof']), 'Fish & masgouf'],
  [keywordRegex(['=سمك', 'اسماك', '=fish', 'seafood']), 'Fish & seafood'],
  [keywordRegex(['كاهي', 'قيمر', 'kahi', 'geymar', 'gaymar', 'qaimar', 'gemar']), 'Breakfast · Kahi & geymar'],
  [keywordRegex(['باجة', 'باچة', 'pacha', 'قوزي', 'quzi', 'تشريب', 'دولمة', 'كبة', 'kubba', 'dolma', 'tashreeb', 'اكلات شعبية', 'ماكولات شعبية', 'عراقي', 'بغدادي', 'iraqi', 'baghdadi']), 'Iraqi cuisine'],
  [keywordRegex(['شاورما', 'شاورمة', 'شاورمه', 'shawarma', 'shawerma', 'shawurma']), 'Shawarma'],
  [keywordRegex(['فلافل', 'فلافيل', 'falafel', 'falafil']), 'Falafel'],
  [keywordRegex(['مشويات', 'مشاوي', 'كباب', '=تكة', 'تكه', 'مناقل', 'شواء', 'grill', 'kebab', 'kabab', '=bbq', 'barbecue', 'tikka']), 'Grill & kebab'],
  [keywordRegex(['بيتزا', 'بيتزه', 'pizza', 'pizzeria']), 'Pizza'],
  [keywordRegex(['برجر', 'برگر', 'بركر', 'برغر', 'burger']), 'Burgers'],
  [keywordRegex(['دجاج', 'جكن', 'بروستد', 'بروست', 'chicken', 'broast']), 'Chicken'],
  [keywordRegex(['=مندي', 'مندى', '=mandi', 'مظبي', 'حنيذ']), 'Yemeni cuisine'],
  [keywordRegex(['=صاج', '=saj', 'sandwich', 'سندويش', 'سندويج', 'لفات']), 'Sandwiches'],
  [keywordRegex(['لبناني', 'lebanese', 'بيروت', 'beirut', 'شامي', '=الشام', 'syrian', 'حلبي', 'دمشق']), 'Levantine cuisine'],
  [keywordRegex(['تركي', 'turkish', 'اسطنبول', 'istanbul']), 'Turkish cuisine'],
  [keywordRegex(['ايراني', 'persian', 'iranian']), 'Persian cuisine'],
  [keywordRegex(['صيني', 'chinese', 'سوشي', 'sushi', 'ياباني', 'japanese', 'كوري', 'korean', 'اسيوي', 'asian', 'هندي', 'indian']), 'Asian cuisine'],
  [keywordRegex(['ايطالي', 'italian', 'باستا', 'pasta']), 'Italian cuisine'],
  [keywordRegex(['حلويات', 'sweets', 'dessert', '=كيك', '=cake', 'كنافة', 'kunafa', 'بقلاوة', 'baklava']), 'Desserts & sweets'],
  [keywordRegex(['ستيك', 'steak']), 'Steakhouse'],
]);

/** Single-word / category-only names that do not identify a place. */
const GENERIC_NAMES = new Set(
  [
    'مطعم', 'مطاعم', 'مقهى', 'مقهي', 'كافيه', 'كافي', 'كافيتريا', 'كوفي', 'كوفي شوب', 'كوفي شاب', 'فندق',
    'فنادق', 'نزل', 'شقق', 'شقه', 'شقق فندقيه', 'سوق', 'اسواق', 'مول', 'مجمع', 'مجمع تجاري', 'مركز تجاري',
    'جامع', 'مسجد', 'حسينيه', 'كنيسه', 'حديقه', 'حدائق', 'متنزه', 'منتزه', 'بارك', 'مكتبه', 'محل', 'محلات',
    'دكان', 'سينما', 'مسرح', 'متحف', 'نصب', 'تمثال', 'ماكولات', 'مأكولات', 'اكلات', 'وجبات سريعه', 'بيت',
    'دار', 'عماره', 'بنايه', 'مبنى', 'برج', 'قصر', 'ساحه', 'شارع', 'ملعب', 'لا يوجد', 'غير معروف',
    'restaurant', 'restaurants', 'cafe', 'coffee', 'coffee shop', 'cafeteria', 'hotel', 'hostel', 'motel',
    'guest house', 'guesthouse', 'apartment', 'apartments', 'market', 'supermarket', 'mall', 'shopping center',
    'shopping centre', 'shopping mall', 'mosque', 'church', 'park', 'garden', 'cinema', 'theatre', 'theater',
    'museum', 'monument', 'statue', 'shop', 'store', 'fast food', 'food', 'building', 'house', 'tower',
    'palace', 'square', 'unknown', 'none', 'test', 'name', 'yes', 'no',
  ].map((s) => genericKey(s)),
);

/** Name tags used to READ a place's names (gates, subcategory words). */
const NAME_KEYS = [
  'name', 'name:en', 'name:ar', 'int_name', 'alt_name', 'alt_name:en', 'alt_name:ar', 'official_name',
  'official_name:en', 'official_name:ar', 'short_name', 'old_name', 'brand', 'brand:en', 'brand:ar',
];
/** Name tags that can serve as the DISPLAY name. */
const DISPLAY_NAME_KEYS = ['name:en', 'int_name', 'name', 'name:ar'];

function genericKey(s) {
  return foldText(s)
    .replace(/[\p{P}\p{S}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .map((w) => w.replace(/^(?:ال|لل)(?=\p{L}{2,})/u, ''))
    .filter((w) => w !== 'the' && w !== 'al')
    .join(' ');
}

/**
 * True when `name` does not identify a place: empty, fewer than two letters, or only
 * generic words ("مطعم", "Coffee shop", "المسرح 2").
 * @param {unknown} name
 */
export function isGenericName(name) {
  if (typeof name !== 'string') return true;
  if (!/\p{L}.*\p{L}/su.test(name)) return true;
  const key = genericKey(name);
  return key === '' || GENERIC_NAMES.has(key);
}

/**
 * All name strings of an element (multi-values split on ";"), for keyword matching.
 * @param {Tags} tags
 * @returns {string[]}
 */
export function nameVariants(tags) {
  /** @type {string[]} */
  const out = [];
  for (const k of NAME_KEYS) {
    const v = tags[k];
    if (typeof v !== 'string') continue;
    for (const part of v.split(';')) {
      const p = part.trim();
      if (p && !out.includes(p)) out.push(p);
    }
  }
  return out;
}

/**
 * Meaningful display-name candidates (name:en, int_name, name, name:ar; generic ones removed).
 * @param {Tags} tags
 */
export function displayNameCandidates(tags) {
  /** @type {string[]} */
  const out = [];
  for (const k of DISPLAY_NAME_KEYS) {
    const v = tags[k];
    if (typeof v === 'string' && v.trim() && !isGenericName(v) && !out.includes(v.trim())) out.push(v.trim());
  }
  return out;
}

/** @param {Tags} t */
function isClosed(t) {
  return (
    t.closed === 'yes' ||
    t.disused === 'yes' ||
    t.abandoned === 'yes' ||
    t.demolished === 'yes' ||
    /^\s*(closed|off)\s*$/i.test(t.opening_hours ?? '')
  );
}

/** Evidence that a place is real and notable, independent of how it is tagged. @param {Tags} t */
function hasStrongEvidence(t) {
  return Boolean(t.wikidata || t.wikipedia || t.wikimedia_commons || t.image || t.heritage || t['heritage:operator']);
}

/** @param {Tags} t */
function hasContact(t) {
  return Boolean(
    t.website || t['contact:website'] || t.url || t.phone || t['contact:phone'] || t['contact:mobile'] ||
      t.email || t['contact:email'] || t['contact:facebook'] || t.facebook || t['contact:instagram'],
  );
}

/** Mapper-supplied detail typical of genuine heritage records. @param {Tags} t */
function hasHeritageDetail(t) {
  return Boolean(
    t.description || t['description:en'] || t.inscription || t.start_date || t.construction_date ||
      t.architect || t.artwork_type || t.castle_type || t.tomb ||
      (t.memorial && MEMORIAL_LABELS[t.memorial]),
  );
}

/** @param {Tags} t */
function cuisines(t) {
  return (t.cuisine ?? '')
    .split(/[;,]/)
    .map((c) => c.trim().toLowerCase().replace(/\s+/g, '_'))
    .filter(Boolean);
}

/** @param {Tags} t @param {string[]} names */
function cuisineLabel(t, names) {
  const fromName = CUISINE_BY_NAME.find(([re]) => anyMatch(re, names))?.[1];
  // A masgouf or kahi place is better described by its name than by a generic "fish"/"breakfast" tag.
  if (fromName === 'Fish & masgouf' || fromName === 'Breakfast · Kahi & geymar') return fromName;
  for (const c of cuisines(t)) {
    const label = CUISINE_LABELS[c];
    if (label) return label;
  }
  return fromName;
}

/** @param {Tags} t @param {string[]} names */
function cafeSub(t, names) {
  const cs = cuisines(t);
  if (t.historic || t.heritage) return 'Historic café';
  if (t.shisha === 'yes' || cs.includes('shisha') || anyMatch(W.shisha, names)) return 'Shisha café';
  if (cs.includes('ice_cream') || anyMatch(W.iceCream, names)) return 'Ice cream parlour';
  if (cs.includes('juice') || cs.includes('bubble_tea') || anyMatch(W.juice, names)) return 'Juice bar';
  if (cs.some((c) => ['dessert', 'cake', 'donut', 'crepe', 'pastry', 'waffle', 'chocolate'].includes(c)) || anyMatch(W.sweets, names)) {
    return 'Desserts & sweets';
  }
  if (t.shop === 'books' || anyMatch(W.bookCafe, names)) return 'Book café';
  if (cs.includes('tea') || anyMatch(W.tea, names)) return 'Tea house';
  if (anyMatch(W.traditionalCafe, names)) return 'Traditional café';
  if (cs.includes('coffee_shop') || anyMatch(W.coffee, names)) return 'Coffee shop';
  return 'Café';
}

/** @param {Tags} t @param {string[]} names */
function museumSub(t, names) {
  if (t.tourism === 'gallery') return 'Art gallery';
  if (t.amenity === 'arts_centre') return 'Arts centre';
  if (anyMatch(W.artMuseum, names)) return 'Art museum';
  if (anyMatch(W.nationalMuseum, names)) return 'National museum';
  const byTag = /** @type {Record<string, string>} */ ({
    history: 'History museum',
    art: 'Art museum',
    military: 'Military museum',
    war: 'Military museum',
    aerospace: 'Aviation museum',
    aviation: 'Aviation museum',
    transport: 'Transport museum',
    railway: 'Railway museum',
    natural_history: 'Natural history museum',
    geology: 'Natural history museum',
    science: 'Science museum',
    technology: 'Science museum',
    archaeological: 'Archaeology museum',
    archaeology: 'Archaeology museum',
    ethnography: 'Folk & heritage museum',
    local: 'Local history museum',
    person: 'Biographical museum',
    children: 'Children’s museum',
  })[(t.museum ?? '').split(';')[0]?.trim() ?? ''];
  if (byTag) return byTag;
  if (anyMatch(W.folkMuseum, names)) return 'Folk & heritage museum';
  if (anyMatch(W.militaryMuseum, names)) return 'Military museum';
  if (anyMatch(W.naturalMuseum, names)) return 'Natural history museum';
  return 'Museum';
}

/** @param {Tags} t @param {string[]} names */
function worshipSub(t, names) {
  const historic = Boolean(t.historic || t.heritage);
  const religion = (t.religion ?? '').toLowerCase();
  const building = (t.building ?? '').toLowerCase();
  if (t.historic === 'tomb' || building === 'shrine' || anyMatch(W.shrine, names)) return 'Shrine';
  const mosqueWord = anyMatch(W.mosque, names);
  if (anyMatch(W.husseiniya, names) && !mosqueWord) return 'Husseiniya';
  if (religion === 'muslim' || building === 'mosque' || mosqueWord) return historic ? 'Historic mosque' : 'Mosque';
  if (religion === 'christian' || ['church', 'cathedral', 'chapel', 'monastery'].includes(building) || anyMatch(W.church, names)) {
    if (building === 'cathedral' || anyMatch(W.cathedral, names)) return 'Cathedral';
    if (building === 'monastery' || anyMatch(W.monastery, names)) return 'Monastery';
    return historic ? 'Historic church' : 'Church';
  }
  if (religion === 'jewish' || building === 'synagogue' || anyMatch(W.synagogue, names)) return historic ? 'Historic synagogue' : 'Synagogue';
  if (religion === 'mandaean' || anyMatch(W.mandaean, names)) return 'Mandaean temple';
  if (religion === 'yazidi') return 'Yazidi temple';
  if (religion === 'zoroastrian') return 'Zoroastrian temple';
  return 'Place of worship';
}

/** @param {Tags} t @param {string[]} names */
function tombSub(t, names) {
  if (anyMatch(W.shrineTomb, names)) return 'Shrine';
  if (anyMatch(W.grave, names)) return 'Grave';
  if (t.tomb === 'mausoleum' || anyMatch(W.mausoleum, names)) return 'Mausoleum';
  return 'Tomb';
}

/** @param {Tags} t @param {string[]} names */
function heritageSub(t, names) {
  const v = t.historic ?? '';
  const towerType = (t['tower:type'] ?? '').toLowerCase();
  if (t.man_made === 'tower' || v === 'tower') {
    if (towerType === 'clock' || anyMatch(W.clockWord ?? keywordRegex(['ساعة', 'clock']), names)) return 'Clock tower';
    if (towerType === 'observation') return 'Observation tower';
  }
  if (v === 'tomb') return tombSub(t, names);
  const memorial = t.memorial ? MEMORIAL_LABELS[t.memorial] : undefined;
  if (memorial) return memorial;
  if (t.artwork_type === 'statue' || t.artwork_type === 'bust') return 'Statue';
  for (const [re, label] of HERITAGE_BY_NAME) if (anyMatch(re, names)) return label;
  if (v === 'archaeological_site' && t.building && t.building !== 'ruins' && t.building !== 'no') return 'Historic building';
  if (v === 'castle' && t.castle_type && CASTLE_LABELS[t.castle_type]) return CASTLE_LABELS[t.castle_type];
  return HISTORIC_LABELS[v] ?? 'Historic site';
}

/** @param {Tags} t @param {string[]} names */
function parkSub(t, names) {
  const garden = t.leisure === 'garden';
  if (t.historic || t.heritage) return garden ? 'Historic garden' : 'Historic park';
  if (anyMatch(W.riverside, names)) return 'Riverside park';
  if (anyMatch(W.island, names)) return 'Island park';
  if (anyMatch(W.familyPark, names)) return 'Family park';
  if (anyMatch(W.leisurePark, names)) return 'Leisure park';
  return garden ? 'Garden' : 'Park';
}

/** @param {Tags} t @param {string[]} names */
function attractionSub(t, names) {
  if (t.man_made === 'tower' || anyMatch(W.tower, names)) return 'Tower';
  if (anyMatch(W.palace, names)) return 'Palace';
  if (anyMatch(W.amusement, names)) return 'Amusement park';
  if (anyMatch(W.monumentWord, names)) return 'Monument';
  if (anyMatch(W.island, names)) return 'Island';
  if (anyMatch(W.park, names)) return 'Family park';
  return 'Attraction';
}

/** @param {Tags} t @param {string[]} names */
function theatreSub(t, names) {
  const prefix = t.historic ? 'Historic ' : '';
  if (anyMatch(W.circus, names)) return 'Circus';
  if (t['theatre:type'] === 'open_air' || t['theatre:type'] === 'amphi') return 'Open-air theatre';
  if (anyMatch(W.theatreWord, names)) return `${prefix}${prefix ? 'theatre' : 'Theatre'}`;
  if (anyMatch(W.concert, names)) return 'Concert hall';
  if (anyMatch(W.hall, names)) return 'Event hall';
  return `${prefix}${prefix ? 'theatre' : 'Theatre'}`;
}

/** @param {string} reason @returns {{ excluded: string }} */
const excluded = (reason) => ({ excluded: reason });

const STAY = /** @type {Record<string, [CategoryId, string]>} */ ({
  hotel: ['hotel', 'Hotel'],
  motel: ['hotel', 'Motel'],
  hostel: ['hostel', 'Hostel'],
  guest_house: ['hostel', 'Guest house'],
  apartment: ['hostel', 'Serviced apartment'],
});

/**
 * Categorize an OSM element, or say why it is excluded.
 * @param {Tags | null | undefined} tags
 * @returns {Classification}
 */
export function classify(tags) {
  if (!tags || typeof tags !== 'object') return excluded('no-tags');
  const t = tags;
  if (t.place) return excluded('place-node');
  if (displayNameCandidates(t).length === 0) return excluded('no-name');

  const names = nameVariants(t);
  const strong = hasStrongEvidence(t);
  const junkCore = anyMatch(JUNK_CORE, names);
  const junk = junkCore || anyMatch(JUNK_PLACE, names);
  const event = names.some((n) => EVENT.test(foldText(n)));
  const { tourism = '', amenity = '', historic = '', leisure = '', shop = '' } = t;

  // 1. Accommodation
  const stay = STAY[tourism];
  if (stay) {
    if (isClosed(t)) return excluded('closed');
    const kw = anyMatch(W.stay, names);
    const ok = tourism === 'hotel' ? !junk || kw || strong : strong || (kw && (!junk || hasContact(t)));
    if (!ok) return excluded(`gate:tourism=${tourism}`);
    let sub = stay[1];
    if (tourism === 'hotel' && anyMatch(W.resort, names)) sub = 'Resort';
    else if (tourism === 'hotel' && anyMatch(W.apartHotel, names)) sub = 'Apartment hotel';
    return { category: stay[0], subcategory: sub };
  }

  // 2. Museums & galleries
  if (tourism === 'museum' || tourism === 'gallery' || amenity === 'arts_centre') {
    if (isClosed(t)) return excluded('closed');
    if (junkCore && !strong && !anyMatch(W.museum, names)) return excluded(`gate:${tourism ? `tourism=${tourism}` : 'amenity=arts_centre'}`);
    return { category: 'museum', subcategory: museumSub(t, names) };
  }

  // 3. Food & drink
  if (amenity === 'cafe') {
    if (isClosed(t)) return excluded('closed');
    return { category: 'cafe', subcategory: cafeSub(t, names) };
  }
  if (amenity === 'restaurant' || amenity === 'fast_food' || amenity === 'food_court') {
    if (isClosed(t)) return excluded('closed');
    if (amenity === 'food_court') return { category: 'restaurant', subcategory: 'Food court' };
    const label = cuisineLabel(t, names);
    if (amenity === 'restaurant') return { category: 'restaurant', subcategory: label ?? 'Restaurant' };
    if (!(t['name:en'] || t.cuisine || t.brand || t['brand:en'] || t['brand:wikidata'])) return excluded('fast-food-unbranded');
    return { category: 'restaurant', subcategory: label ? `Fast food · ${label}` : 'Fast food' };
  }

  // 4. Shopping
  if (amenity === 'marketplace') {
    if (isClosed(t)) return excluded('closed');
    if (junkCore && !strong) return excluded('gate:amenity=marketplace');
    return { category: 'shopping', subcategory: historic || t.heritage ? 'Historic souq' : 'Market / Souq' };
  }
  if (['mall', 'department_store', 'books', 'gift', 'art', 'craft', 'antiques'].includes(shop)) {
    if (isClosed(t)) return excluded('closed');
    const gate = `gate:shop=${shop}`;
    switch (shop) {
      case 'mall':
        if (junkCore && !strong && !anyMatch(W.mall, names)) return excluded(gate);
        return { category: 'shopping', subcategory: 'Shopping mall' };
      case 'department_store': {
        if (!(strong || t.brand || t['brand:wikidata'] || anyMatch(W.mall, names))) return excluded(gate);
        return { category: 'shopping', subcategory: anyMatch(W.mallOnly, names) ? 'Shopping mall' : 'Department store' };
      }
      case 'books':
        if (!anyMatch(W.book, names) || anyMatch(W.bookJunk, names) || (junkCore && !strong)) return excluded(gate);
        return { category: 'shopping', subcategory: 'Bookshop' };
      default:
        if (junkCore && !strong) return excluded(gate);
        return {
          category: 'shopping',
          subcategory: /** @type {Record<string, string>} */ ({ gift: 'Gift shop', art: 'Art shop', craft: 'Handicrafts', antiques: 'Antiques' })[shop] ?? 'Shop',
        };
    }
  }

  // 5. Places of worship (notable ones only)
  if (amenity === 'place_of_worship') {
    const notable = Boolean(t.wikidata || t.wikipedia || t['name:en'] || historic || t.heritage || tourism);
    if (!notable) return excluded('worship-not-notable');
    if (event) return excluded('event');
    return { category: 'religious', subcategory: worshipSub(t, names) };
  }

  // 6. Entertainment venues, theme parks and zoos
  if (tourism === 'theme_park' || tourism === 'zoo') {
    if (isClosed(t)) return excluded('closed');
    if (junk && !strong) return excluded(`gate:tourism=${tourism}`);
    return { category: 'attraction', subcategory: tourism === 'zoo' ? 'Zoo' : 'Amusement park' };
  }
  if (amenity === 'theatre' || amenity === 'cinema') {
    if (isClosed(t)) return excluded('closed');
    const kw = anyMatch(amenity === 'theatre' ? W.theatre : W.cinema, names) || Boolean(t.brand || t['theatre:type']);
    if (!(strong || (kw && !junk))) return excluded(`gate:amenity=${amenity}`);
    if (amenity === 'cinema') return { category: 'attraction', subcategory: historic ? 'Historic cinema' : 'Cinema' };
    return { category: 'attraction', subcategory: theatreSub(t, names) };
  }

  // 7. Parks & gardens
  if (leisure === 'park' || leisure === 'garden') {
    if (!(strong || (anyMatch(W.park, names) && !junkCore))) return excluded(`gate:leisure=${leisure}`);
    return { category: 'park', subcategory: parkSub(t, names) };
  }

  // 8. Heritage
  if (historic) {
    if (HISTORIC_SKIP.has(historic)) return excluded(`historic=${historic}`);
    if (t.memorial && MEMORIAL_SKIP.has(t.memorial)) return excluded(`memorial=${t.memorial}`);
    if (event) return excluded('event');
    const kw = anyMatch(historic === 'ruins' ? W.ruins : W.heritage, names);
    const detail = historic !== 'ruins' && hasHeritageDetail(t);
    if (!(strong || ((kw || detail) && !junk))) return excluded(`gate:historic=${historic}`);
    return { category: 'heritage', subcategory: heritageSub(t, names) };
  }

  // 9. Generic attractions and viewpoints
  if (tourism === 'attraction' || tourism === 'viewpoint') {
    if (isClosed(t)) return excluded('closed');
    if (event) return excluded('event');
    const kw = anyMatch(tourism === 'viewpoint' ? W.viewpoint : W.attraction, names);
    if (!(strong || (kw && !junk))) return excluded(`gate:tourism=${tourism}`);
    return { category: 'attraction', subcategory: tourism === 'viewpoint' ? 'Viewpoint' : attractionSub(t, names) };
  }

  return excluded('unsupported');
}

/**
 * Map OSM tags to a Salam Baghdad category and a readable subcategory.
 * @param {Tags | null | undefined} tags
 * @returns {Categorization | null} null when the element is not a tourist POI (see classify()).
 */
export function categorize(tags) {
  const r = classify(tags);
  return 'excluded' in r ? null : r;
}
