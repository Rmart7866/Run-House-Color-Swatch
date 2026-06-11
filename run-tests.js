'use strict';
const fs = require('fs');
const { parseProduct } = require('./parsers');

const products = JSON.parse(fs.readFileSync('./products.json', 'utf8'));

// ---- Run across everything, tally per brand ----
const byBrand = {};
const failures = [];
for (const p of products) {
  const r = parseProduct(p);
  const b = (byBrand[r.brand] ||= { n: 0, ok: 0, widths: {}, genders: {}, models: new Set() });
  b.n++;
  if (r.ok) b.ok++; else failures.push({ ...p, warnings: r.warnings, parsed: r });
  b.widths[r.width] = (b.widths[r.width] || 0) + 1;
  b.genders[r.gender] = (b.genders[r.gender] || 0) + 1;
  b.models.add(r.modelKeyGenderless);
}

console.log('=== PARSE COVERAGE (all ' + products.length + ' products) ===');
for (const [brand, b] of Object.entries(byBrand)) {
  console.log(`\n${brand}: ${b.ok}/${b.n} ok, ${b.models.size} distinct models`);
  console.log('  widths :', b.widths);
  console.log('  genders:', b.genders);
}
console.log('\nTotal failures:', failures.length);
for (const f of failures.slice(0, 12)) {
  console.log('  FAIL', f.warnings.join('; '), '|', f.sku, '|', f.title);
}

// ---- Targeted assertions on the products we have been discussing ----
console.log('\n=== ASSERTIONS ===');
let pass = 0, fail = 0;
function expect(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) console.log('        got ', JSON.stringify(got), '\n        want', JSON.stringify(want));
  ok ? pass++ : fail++;
}
function pick(fields, r) {
  const o = {}; for (const k of fields) o[k] = r[k]; return o;
}
const F = ['styleCode', 'colorCode', 'gender', 'colorName', 'modelKey', 'modelKeyGenderless', 'width', 'widthSource'];

// Saucony regular
expect('Saucony Triumph 24 Black Silver (regular)',
  pick(F, parseProduct({ vendor: 'Saucony', sku: 'S100999-1016-5.0', title: "Women's Saucony Triumph 24 - Black Silver" })),
  { styleCode: 'S100999', colorCode: '1016', gender: "Women's", colorName: 'Black Silver', modelKey: "Women's Triumph 24", modelKeyGenderless: 'Triumph 24', width: 'STD', widthSource: 'default' });

// Saucony wide (separate style code, title " Wide" after color)
expect('Saucony Triumph 24 Black Silver Wide',
  pick(F, parseProduct({ vendor: 'Saucony', sku: 'S100994-1003-5.0', title: "Women's Saucony Triumph 24 - Black Silver Wide" })),
  { styleCode: 'S100994', colorCode: '1003', gender: "Women's", colorName: 'Black Silver', modelKey: "Women's Triumph 24", modelKeyGenderless: 'Triumph 24', width: 'WIDE', widthSource: 'title' });

// Brooks regular (width D in SKU last segment)
expect('Brooks Ghost Max 3 (regular, D)',
  pick(F, parseProduct({ vendor: 'Brooks', sku: '110464417-417-750-D', title: 'Brooks Men\'s Ghost Max 3 - Bluewash/Atomizer/Orange' })),
  { styleCode: '110464417', colorCode: '417', gender: "Men's", colorName: 'Bluewash/Atomizer/Orange', modelKey: "Men's Ghost Max 3", modelKeyGenderless: 'Ghost Max 3', width: 'D', widthSource: 'sku' });

// Brooks 2E (same style code, width from SKU)
expect('Brooks Ghost Max 3 (Wide, 2E)',
  pick(F, parseProduct({ vendor: 'Brooks', sku: '110464417-069-750-2E', title: 'Brooks Men\'s Ghost Max 3 (Wide) - Primer Grey/Ebony' })),
  { styleCode: '110464417', colorCode: '069', gender: "Men's", colorName: 'Primer Grey/Ebony', modelKey: "Men's Ghost Max 3", modelKeyGenderless: 'Ghost Max 3', width: '2E', widthSource: 'sku' });

// Brooks 4E (Extra Wide)
expect('Brooks Ghost Max 3 (Extra Wide, 4E)',
  pick(F, parseProduct({ vendor: 'Brooks', sku: '110464417-069-750-4E', title: 'Brooks Men\'s Ghost Max 3 (Extra Wide) - Primer Grey/Ebony' })),
  { styleCode: '110464417', colorCode: '069', gender: "Men's", colorName: 'Primer Grey/Ebony', modelKey: "Men's Ghost Max 3", modelKeyGenderless: 'Ghost Max 3', width: '4E', widthSource: 'sku' });

// HOKA wide (width EE in size suffix, color must be clean of "(Wide)")
expect('HOKA Anacapa 2 Low GTX (Wide, EE)',
  pick(F, parseProduct({ vendor: 'HOKA', sku: '1155253-BBLC-07EE', title: 'HOKA Men\'s Anacapa 2 Low GTX - BLACK / BLACK (Wide)' })),
  { styleCode: '1155253', colorCode: 'BBLC', gender: "Men's", colorName: 'BLACK / BLACK', modelKey: "Men's Anacapa 2 Low GTX", modelKeyGenderless: 'Anacapa 2 Low GTX', width: 'EE', widthSource: 'sku' });

// ON wide ("Wide" attached to model before the dash, separate style code)
expect('ON Cloud 6 Wide',
  pick(F, parseProduct({ vendor: 'ON Running', sku: 'ON-3MG10430070-GLA-7', title: 'ON Men\'s Cloud 6 Wide - Glacier White' })),
  { styleCode: '3MG10430070', colorCode: 'GLA', gender: "Men's", colorName: 'Glacier White', modelKey: "Men's Cloud 6", modelKeyGenderless: 'Cloud 6', width: 'WIDE', widthSource: 'title' });

// Puma wide ("(Wide)" before the dash, gender-first title order)
expect('Puma Deviate Nitro 3 (Wide)',
  pick(F, parseProduct({ vendor: 'Puma', sku: '378449-06-7', title: 'Men\'s Puma DEVIATE NITRO 3 (Wide) - PUMA BLACK' })),
  { styleCode: '378449', colorCode: '06', gender: "Men's", colorName: 'PUMA BLACK', modelKey: "Men's DEVIATE NITRO 3", modelKeyGenderless: 'DEVIATE NITRO 3', width: 'WIDE', widthSource: 'title' });

// ASICS regular (brand-first title order, no width)
expect('ASICS Gel-Nimbus 28 (regular)',
  pick(F, parseProduct({ vendor: 'ASICS', sku: '1011C127-001-6', title: 'ASICS Men\'s GEL-NIMBUS 28 - BLACK/GRAPHITE GREY' })),
  { styleCode: '1011C127', colorCode: '001', gender: "Men's", colorName: 'BLACK/GRAPHITE GREY', modelKey: "Men's GEL-NIMBUS 28", modelKeyGenderless: 'GEL-NIMBUS 28', width: 'STD', widthSource: 'default' });

console.log(`\n${pass} passed, ${fail} failed`);
