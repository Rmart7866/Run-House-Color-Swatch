'use strict';

// Catalog cleanup audit.
//
// Runs the same fetch + parse as the backfill, but instead of writing anything
// it flags every footwear product the parser could not cleanly handle and
// writes them to cleanup-list.csv as a punch list. Nothing is written to the
// store. Read only.
//
// Run: node --env-file=.env audit.js
//
// Categories flagged:
//   no-sku            product has no first variant SKU
//   bad-separator     color name did not split cleanly (wrong " - ", or a
//                     trailing (STYLECODE) glued onto the color)
//   mashed-sku        SKU did not yield a color code (not hyphen delimited)
//   no-model          model key came out empty
//
// House style: no em dashes. Use commas, periods, or the word "to".

const fs = require('fs');
const { parseProduct } = require('./parsers');
const { fetchAllProducts, SHOP } = require('./shopify');

// Heuristics for "this title is not in the clean Gender Brand Model - Color form".
function titleProblems(title, parsed) {
  const problems = [];
  const t = String(title || '');

  // No clean " - " separator at all (color parse will be unreliable).
  if (!t.includes(' - ')) problems.push('bad-separator');

  // A trailing (CODE) stuck on the color name, eg "Alloy/Topaz (S20720-15)".
  if (/\([A-Za-z0-9.\-]+\)\s*$/.test(t)) problems.push('trailing-code');

  // Parsed color still contains a parenthetical, a strong sign of glue.
  if (parsed.colorName && /\(/.test(parsed.colorName)) problems.push('color-has-parens');

  return problems;
}

function csvCell(s) {
  const v = String(s == null ? '' : s);
  return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

async function main() {
  console.log('Fetching products (read only)...');
  const all = await fetchAllProducts();
  const shoes = all.filter((p) => /shoes$/i.test(p.productType || ''));
  console.log(`  ${all.length} products, ${shoes.length} footwear`);

  const rows = [];
  const tally = {};
  const bump = (k) => (tally[k] = (tally[k] || 0) + 1);

  for (const p of shoes) {
    const reasons = [];

    if (!p.sku) {
      reasons.push('no-sku');
    } else {
      const parsed = parseProduct({ title: p.title, sku: p.sku, vendor: p.vendor });
      if (!parsed.colorCode) reasons.push('mashed-sku');
      if (!parsed.colorName) reasons.push('no-color');
      if (!parsed.modelKeyGenderless) reasons.push('no-model');
      for (const tp of titleProblems(p.title, parsed)) reasons.push(tp);
    }

    if (reasons.length) {
      const deduped = [...new Set(reasons)];
      deduped.forEach(bump);
      rows.push({
        vendor: p.vendor || '',
        type: p.productType || '',
        title: p.title || '',
        sku: p.sku || '',
        handle: p.handle || '',
        admin: p.id ? `https://admin.shopify.com/store/${SHOP.replace('.myshopify.com','')}/products/${p.id.split('/').pop()}` : '',
        reasons: deduped.join('|'),
      });
    }
  }

  // Sort by vendor then reason so the list is easy to grind through by brand.
  rows.sort((a, b) => (a.vendor + a.reasons).localeCompare(b.vendor + b.reasons));

  const header = ['vendor', 'type', 'title', 'sku', 'handle', 'admin', 'reasons'];
  const csv = [header.join(',')]
    .concat(rows.map((r) => header.map((h) => csvCell(r[h])).join(',')))
    .join('\n');
  fs.writeFileSync('cleanup-list.csv', csv);

  console.log(`\nFlagged ${rows.length} products. Breakdown by reason:`);
  for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(5)}  ${k}`);
  }
  console.log('\nBy vendor:');
  const byVendor = {};
  for (const r of rows) byVendor[r.vendor] = (byVendor[r.vendor] || 0) + 1;
  for (const [k, v] of Object.entries(byVendor).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(5)}  ${k}`);
  }
  console.log('\nWrote cleanup-list.csv');
}

main().catch((err) => { console.error('FATAL:', err.message); process.exit(1); });
