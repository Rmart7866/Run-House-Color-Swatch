'use strict';

// Colorway backfill entry point.
//
// fetch (Admin API) -> parse (parsers.js) -> group (group.js) -> write metafields.
//
// Usage:
//   node index.js --dry-run     parse, group, and print what WOULD be written
//   node index.js               do it for real (writes metafields)
//   node index.js --limit 50    only process the first 50 shoe products
//
// The metafield payload builder is exported and pure, so it can be unit tested
// offline without touching the store (see write-tests.js).
//
// House style: no em dashes. Use commas, periods, or the word "to".

const { parseProduct } = require('./parsers');
const { groupProducts } = require('./group');

const NS = 'custom';

// Turn the grouping plan into MetafieldsSetInput objects.
//   product reference lists: style_siblings, width_siblings, gender_sibling
//   helper fields so Liquid never parses: model_widths, width_code, color_name
// Empty reference lists are skipped to keep writes lean. Helper fields are
// always written.
function buildMetafieldInputs(plan) {
  const inputs = [];
  for (const [ownerId, g] of Object.entries(plan)) {
    const refList = (key, ids) => {
      if (!ids || ids.length === 0) return;
      inputs.push({ ownerId, namespace: NS, key, type: 'list.product_reference', value: JSON.stringify(ids) });
    };
    refList('style_siblings', g.style_siblings);
    refList('width_siblings', g.width_siblings);
    refList('gender_sibling', g.gender_sibling);

    inputs.push({ ownerId, namespace: NS, key: 'model_widths', type: 'list.single_line_text_field', value: JSON.stringify(g.model_widths || []) });
    inputs.push({ ownerId, namespace: NS, key: 'width_code', type: 'single_line_text_field', value: String(g.width_code || '') });
    inputs.push({ ownerId, namespace: NS, key: 'color_name', type: 'single_line_text_field', value: String(g.color_name || '') });
  }
  return inputs;
}

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

async function run() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const limIdx = args.indexOf('--limit');
  const limit = limIdx >= 0 ? Number(args[limIdx + 1]) : Infinity;

  const { fetchAllProducts, setMetafields } = require('./shopify');

  console.log(dryRun ? 'DRY RUN (no writes)\n' : 'LIVE RUN (will write metafields)\n');
  console.log('Fetching products...');
  const all = await fetchAllProducts();
  const shoes = all.filter((p) => /shoes$/i.test(p.productType || '')).slice(0, limit);
  console.log(`  ${all.length} products fetched, ${shoes.length} gated to footwear`);

  const records = [];
  const skipped = [];
  const warned = [];
  for (const p of shoes) {
    if (!p.sku) { skipped.push({ ...p, reason: 'no SKU' }); continue; }
    const parsed = parseProduct({ title: p.title, sku: p.sku, vendor: p.vendor });
    if (!parsed.ok) warned.push({ title: p.title, sku: p.sku, warnings: parsed.warnings });
    records.push({ id: p.id, title: p.title, ...parsed });
  }

  const { plan, summary } = groupProducts(records);
  const inputs = buildMetafieldInputs(plan);
  const batches = chunk(inputs, 25);

  console.log('\nGrouping summary:', summary);
  console.log(`Skipped (no SKU): ${skipped.length}   Parse warnings: ${warned.length}`);
  console.log(`Metafield writes planned: ${inputs.length} across ${batches.length} batches\n`);

  if (warned.length) {
    console.log('First parse warnings to review:');
    for (const w of warned.slice(0, 10)) console.log('  ', w.warnings.join('; '), '|', w.sku, '|', w.title);
    console.log('');
  }

  if (dryRun) {
    const sampleId = Object.keys(plan)[0];
    console.log('Sample plan for one product:');
    console.log('  ', records.find((r) => r.id === sampleId)?.title);
    console.log('  ', JSON.stringify(plan[sampleId], null, 2));
    console.log('\nDry run complete. Re-run without --dry-run to write.');
    return;
  }

  let written = 0;
  const errors = [];
  for (let i = 0; i < batches.length; i++) {
    const { written: w, userErrors } = await setMetafields(batches[i]);
    written += w;
    if (userErrors.length) errors.push(...userErrors);
    if ((i + 1) % 20 === 0 || i === batches.length - 1) {
      process.stdout.write(`\r  batch ${i + 1}/${batches.length}, ${written} metafields written`);
    }
  }
  console.log('\n\nDone.');
  console.log(`Metafields written: ${written}`);
  if (errors.length) {
    console.log(`User errors: ${errors.length}`);
    for (const e of errors.slice(0, 20)) console.log('  ', (e.field || []).join('.'), e.message);
  }
}

module.exports = { buildMetafieldInputs, chunk };

if (require.main === module) {
  run().catch((err) => { console.error('\nFATAL:', err.message); process.exit(1); });
}
