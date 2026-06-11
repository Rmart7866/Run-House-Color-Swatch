'use strict';

// The Run House colorway parser.
//
// One universal title parser handles model, color, and gender for every brand.
// Width is the only genuinely per brand fact, so only the brands that bury width
// inside the SKU (Brooks, HOKA, and New Balance) get a brand specific width rule.
// Everyone else reads width from the title marker.
//
// Output of parseProduct() is the raw, factual breakdown of one product. It does
// NOT decide siblings, that is the grouping step. It just answers: what is the
// style code, color code, gender, model key, color name, and width of this product.
//
// House style: no em dashes anywhere, in code or comments. Use commas, periods,
// or the word "to".

// ---------------------------------------------------------------------------
// Brand normalization
// ---------------------------------------------------------------------------
// Vendor string to a canonical brand key plus the brand tokens to strip out of
// the title when building the model key. ON is the awkward one: the vendor is
// "ON Running" but the titles say "ON", so we strip both (longest first).
const BRANDS = {
  'asics':        { key: 'ASICS',       titleTokens: ['ASICS'] },
  'brooks':       { key: 'BROOKS',      titleTokens: ['Brooks'] },
  'hoka':         { key: 'HOKA',        titleTokens: ['HOKA ONE ONE', 'HOKA'] },
  'hoka one one': { key: 'HOKA',        titleTokens: ['HOKA ONE ONE', 'HOKA'] },
  'on running':   { key: 'ON',          titleTokens: ['ON Running', 'ON'] },
  'on':           { key: 'ON',          titleTokens: ['ON Running', 'ON'] },
  'puma':         { key: 'PUMA',        titleTokens: ['Puma'] },
  'saucony':      { key: 'SAUCONY',     titleTokens: ['Saucony'] },
  'new balance':  { key: 'NEW_BALANCE', titleTokens: ['New Balance'] },
};

function brandFor(vendor) {
  const k = String(vendor || '').trim().toLowerCase();
  return BRANDS[k] || { key: 'UNKNOWN', titleTokens: [String(vendor || '')] };
}

// ---------------------------------------------------------------------------
// Shared regexes
// ---------------------------------------------------------------------------
const GENDER_RE = /\b(Men's|Women's|Unisex|Kids'|Youth|Boys'|Girls')\b/i;

// A width marker anywhere in a title. Catches parentheticals like (Wide),
// (Extra Wide), (X-Wide), (Narrow), (2E), (4E), (D), and a bare "Wide".
const TITLE_WIDTH_RE =
  /\(\s*(extra ?wide|x-?wide|wide|narrow|[0-9]?[a-e]{1,4})\s*\)|\bwide\b/i;

// Same pattern, used to scrub width markers back out of the model and color text.
const WIDTH_SCRUB_RE =
  /\(\s*(?:extra ?wide|x-?wide|wide|narrow|[0-9]?[a-e]{1,4})\s*\)/gi;

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function canonGender(raw) {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s.startsWith('men')) return "Men's";
  if (s.startsWith('women')) return "Women's";
  if (s.startsWith('unisex')) return 'Unisex';
  if (s.startsWith('youth')) return 'Youth';
  if (s.startsWith('kid')) return "Kids'";
  if (s.startsWith('boy')) return "Boys'";
  if (s.startsWith('girl')) return "Girls'";
  return raw;
}

// Normalize a free text width label to a short pill code. Letter codes such as
// D, B, 2E, 4E, 2A, EE, EEEE pass straight through, uppercased.
function normWidthLabel(raw) {
  if (!raw) return null;
  const s = String(raw).replace(/[()]/g, '').trim().toUpperCase();
  const map = {
    'WIDE': 'WIDE',
    'EXTRA WIDE': 'XWIDE', 'EXTRAWIDE': 'XWIDE', 'X-WIDE': 'XWIDE', 'XWIDE': 'XWIDE',
    'NARROW': 'NARROW',
  };
  return map[s] || s;
}

// ---------------------------------------------------------------------------
// Title parser (universal)
// ---------------------------------------------------------------------------
// Returns gender, color name, gendered + genderless model key, and any width
// marker found in the title. Position independent: it removes known tokens
// (brand, gender, width) wherever they sit, so it does not care whether a brand
// writes "Brand Gender Model" (ASICS, Brooks, HOKA, ON) or "Gender Brand Model"
// (Puma, Saucony).
function parseTitle(title, brand) {
  const t = String(title || '').trim();
  const dash = t.lastIndexOf(' - ');
  const pre = dash >= 0 ? t.slice(0, dash) : t;
  let color = dash >= 0 ? t.slice(dash + 3) : '';

  // Gender (prefer the pre-dash region, fall back to whole title).
  const gm = pre.match(GENDER_RE) || t.match(GENDER_RE);
  const gender = gm ? canonGender(gm[1]) : null;

  // Width marker anywhere in the title.
  const wm = t.match(TITLE_WIDTH_RE);
  const titleWide = !!wm;
  const titleWidthCode = wm ? normWidthLabel(wm[1] || wm[0]) : null;

  // Color name: strip any trailing width marker. Covers HOKA "(Wide)" after the
  // color and Saucony " Wide" after the color. Puma/Brooks/ON put the marker
  // before the dash, so their color is already clean.
  color = color
    .replace(WIDTH_SCRUB_RE, '')
    .replace(/\s*\bwide\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Model key: from the pre-dash region, scrub width markers, then strip brand
  // tokens, then strip gender. What survives is the model.
  let model = pre.replace(WIDTH_SCRUB_RE, '').replace(/\bwide\b/gi, '');
  for (const tok of brand.titleTokens) {
    if (tok) model = model.replace(new RegExp('\\b' + escapeRe(tok) + '\\b', 'i'), ' ');
  }
  const modelGenderless = model.replace(GENDER_RE, ' ').replace(/\s+/g, ' ').trim();
  const modelGendered = gender ? (gender + ' ' + modelGenderless).trim() : modelGenderless;

  return {
    gender,
    colorName: color,
    modelKey: modelGendered,
    modelKeyGenderless: modelGenderless,
    titleWide,
    titleWidthCode,
  };
}

// ---------------------------------------------------------------------------
// Per brand SKU shape
// ---------------------------------------------------------------------------
// Each returns { styleCode, colorCode, skuWidth }. skuWidth is only populated
// for the brands that bury width inside the SKU.
const BROOKS_WIDTH = /^(2A|B|D|2E|4E|6E|EE|EEEE)$/i;
const HOKA_WIDTH = /(EEEE|EE|2E|4E|[B-E])$/i;

const SKU_PARSERS = {
  ASICS(sku) {
    const p = sku.split('-');
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth: null };
  },
  PUMA(sku) {
    const p = sku.split('-');
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth: null };
  },
  SAUCONY(sku) {
    const p = sku.split('-');
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth: null };
  },
  ON(sku) {
    const p = sku.replace(/^ON-/i, '').split('-');
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth: null };
  },
  // Brooks: style-color-XXX-WIDTH. Same style code spans D, 2E, 4E, so the width
  // token (last segment) is load bearing for splitting the swatch row.
  BROOKS(sku) {
    const p = sku.split('-');
    const last = p[p.length - 1] || '';
    const skuWidth = BROOKS_WIDTH.test(last) ? last.toUpperCase() : null;
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth };
  },
  // HOKA: width is letters appended to the numeric size token, eg 07D, 05B, 07EE,
  // 08EEEE. Only treat trailing letters as width when there is a numeric size in
  // front, so apparel sizes like S/M or XS do not get misread.
  HOKA(sku) {
    const p = sku.split('-');
    const sizeTok = p[p.length - 1] || '';
    let skuWidth = null;
    if (/\d/.test(sizeTok)) {
      const m = sizeTok.match(HOKA_WIDTH);
      if (m) skuWidth = m[1].toUpperCase();
    }
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth };
  },
  // New Balance: width is encoded in the SKU (same style code, different width).
  // STUB until we have regular + wide NB samples. Falls back to title width.
  NEW_BALANCE(sku) {
    const p = sku.split('-');
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth: null };
  },
  UNKNOWN(sku) {
    const p = sku.split('-');
    return { styleCode: p[0] || null, colorCode: p[1] || null, skuWidth: null };
  },
};

// ---------------------------------------------------------------------------
// Top level
// ---------------------------------------------------------------------------
// parseProduct({ title, sku, vendor }) -> the factual breakdown of one product.
//   width        resolved width code, used as part of the swatch grouping key
//   widthSource  where the width came from: 'sku', 'title', or 'default'
//   warnings     any soft problems worth logging during a backfill run
function parseProduct(input) {
  const { title, sku, vendor } = input || {};
  const brand = brandFor(vendor);
  const warnings = [];

  const t = parseTitle(title, brand);
  const skuParse = (SKU_PARSERS[brand.key] || SKU_PARSERS.UNKNOWN)(String(sku || ''));

  // Resolve width: a precise SKU code wins, then a title marker, else standard.
  let width = 'STD';
  let widthSource = 'default';
  if (skuParse.skuWidth) {
    width = skuParse.skuWidth;
    widthSource = 'sku';
  } else if (t.titleWidthCode) {
    width = t.titleWidthCode;
    widthSource = 'title';
  } else if (t.titleWide) {
    width = 'WIDE';
    widthSource = 'title';
  }

  if (!skuParse.styleCode) warnings.push('no style code parsed from SKU');
  if (!skuParse.colorCode) warnings.push('no color code parsed from SKU');
  if (!t.colorName) warnings.push('no color name parsed from title');
  if (!t.modelKeyGenderless) warnings.push('empty model key');

  return {
    ok: warnings.length === 0,
    brand: brand.key,
    styleCode: skuParse.styleCode,
    colorCode: skuParse.colorCode,
    gender: t.gender,
    colorName: t.colorName,
    modelKey: t.modelKey,                   // gendered, eg "Women's Triumph 24"  (width axis)
    modelKeyGenderless: t.modelKeyGenderless, // eg "Triumph 24"                   (gender axis)
    width,
    widthSource,
    warnings,
  };
}

module.exports = { parseProduct, parseTitle, brandFor, BRANDS };
