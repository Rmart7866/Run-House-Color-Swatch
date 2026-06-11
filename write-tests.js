'use strict';
const fs = require('fs');
const { parseProduct } = require('./parsers');
const { groupProducts } = require('./group');
const { buildMetafieldInputs, chunk } = require('./index');

const products = JSON.parse(fs.readFileSync('./products.json', 'utf8'));

// Map handles to synthetic product GIDs so we exercise real GID-shaped values.
const gid = {};
products.forEach((p, i) => { gid[p.handle] = `gid://shopify/Product/${1000 + i}`; });

const records = products.map((p) => ({ id: gid[p.handle], title: p.title, ...parseProduct(p) }));
const { plan } = groupProducts(records);
const inputs = buildMetafieldInputs(plan);
const batches = chunk(inputs, 25);

console.log('=== PAYLOAD SUMMARY ===');
console.log('products      :', Object.keys(plan).length);
console.log('metafields    :', inputs.length);
console.log('batches of 25 :', batches.length);
const byKey = {};
for (const i of inputs) byKey[i.key] = (byKey[i.key] || 0) + 1;
console.log('by key        :', byKey);

console.log('\n=== ASSERTIONS ===');
let pass = 0, fail = 0;
const check = (label, cond) => { console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}`); cond ? pass++ : fail++; };

check('every input has ownerId, custom namespace, key, type, value',
  inputs.every((i) => i.ownerId && i.namespace === 'custom' && i.key && i.type && i.value !== undefined));

check('product_reference values are JSON arrays of GID strings',
  inputs.filter((i) => i.type === 'list.product_reference').every((i) => {
    try { const a = JSON.parse(i.value); return Array.isArray(a) && a.every((x) => /^gid:\/\/shopify\/Product\//.test(x)); }
    catch { return false; }
  }));

check('model_widths values are JSON arrays of strings',
  inputs.filter((i) => i.key === 'model_widths').every((i) => {
    try { const a = JSON.parse(i.value); return Array.isArray(a) && a.every((x) => typeof x === 'string'); }
    catch { return false; }
  }));

check('helper fields (model_widths, width_code, color_name) exist for every product',
  byKey.model_widths === Object.keys(plan).length &&
  byKey.width_code === Object.keys(plan).length &&
  byKey.color_name === Object.keys(plan).length);

check('no batch exceeds 25 metafields', batches.every((b) => b.length <= 25));

check('style_siblings present for products that have a swatch group',
  inputs.some((i) => i.key === 'style_siblings'));

// Show one full product payload
const sampleOwner = Object.values(gid)[0];
console.log('\n=== SAMPLE PAYLOAD (one product) ===');
const sample = products[0];
console.log('  ', sample.title);
for (const i of inputs.filter((x) => x.ownerId === sampleOwner)) {
  const v = i.value.length > 90 ? i.value.slice(0, 90) + '...' : i.value;
  console.log(`   ${i.key} (${i.type}) = ${v}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
