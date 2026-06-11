'use strict';
const fs = require('fs');
const { parseProduct } = require('./parsers');
const { groupProducts } = require('./group');

const products = JSON.parse(fs.readFileSync('./products.json', 'utf8'));
const records = products.map((p) => ({ id: p.handle, title: p.title, ...parseProduct(p) }));
const byId = Object.fromEntries(records.map((r) => [r.id, r]));
const { plan, summary } = groupProducts(records);

console.log('=== GROUPING SUMMARY ===');
console.log(summary);

const titleOf = (id) => byId[id]?.title || id;
function show(label, id) {
  const g = plan[id];
  console.log(`\n--- ${label} ---`);
  console.log('  ', titleOf(id));
  console.log('   width:', g.width_code, '(' + g.width_class + ')   model widths:', g.model_widths.join(', '));
  console.log('   style_siblings (swatch row):', g.style_siblings.length, 'colors');
  console.log('     e.g.', g.style_siblings.slice(0, 5).map((i) => byId[i].colorName).join('  |  '));
  console.log('   width_siblings (same color, all widths):',
    g.width_siblings.map((i) => `${byId[i].colorName} [${byId[i].width}]`).join('  |  '));
  if (g.gender_sibling.length)
    console.log('   gender_sibling:', g.gender_sibling.map(titleOf).join(' ; '));
}

// A Saucony Triumph 24 women's color that exists in BOTH widths
const triReg = records.find((r) =>
  /Triumph 24/i.test(r.modelKeyGenderless) && r.gender === "Women's" &&
  plan[r.id].width_siblings.length > 1 && plan[r.id].width_class === 'standard');
if (triReg) show('Saucony Triumph 24, color in both widths', triReg.id);

// A Brooks Ghost Max 3 product with multiple model widths
const ghost = records.find((r) =>
  r.brand === 'BROOKS' && /Ghost Max 3/i.test(r.modelKeyGenderless) && plan[r.id].model_widths.length > 1);
if (ghost) show('Brooks Ghost Max 3', ghost.id);

// A model that has a gender sibling
const crossed = records.find((r) => plan[r.id].gender_sibling.length > 0);
if (crossed) show('Cross-gender example', crossed.id);

// Biggest swatch group, to eyeball it is colors not widths
const biggest = Object.entries(plan).sort((a, b) => b[1].style_siblings.length - a[1].style_siblings.length)[0];
console.log('\n=== BIGGEST SWATCH GROUP ===');
console.log('  ', titleOf(biggest[0]), '->', biggest[1].style_siblings.length, 'colors, all width class', biggest[1].width_class);

// ---- Assertions ----
console.log('\n=== ASSERTIONS ===');
let pass = 0, fail = 0;
const check = (label, cond) => { console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}`); cond ? pass++ : fail++; };

check('every product is in its own swatch row',
  records.every((r) => plan[r.id].style_siblings.includes(r.id)));
check('every product is in its own width set',
  records.every((r) => plan[r.id].width_siblings.includes(r.id)));
check('swatch rows never mix width classes',
  Object.values(plan).every((g) => {
    const cls = new Set(g.style_siblings.map((i) => plan[i].width_class));
    return cls.size === 1;
  }));
check('swatch rows never mix colors with themselves duplicated',
  Object.values(plan).every((g) => new Set(g.style_siblings).size === g.style_siblings.length));
if (triReg) check('Triumph 24 shared color spans 2 width classes',
  new Set(plan[triReg.id].width_siblings.map((i) => plan[i].width_class)).size === 2);
if (ghost) check('Ghost Max 3 model offers multiple width classes',
  plan[ghost.id].model_widths.length > 1);
check('at least one gender link was built', records.some((r) => plan[r.id].gender_sibling.length > 0));
check('gender links always cross gender',
  records.every((r) => plan[r.id].gender_sibling.every((i) => byId[i].gender !== r.gender)));

console.log(`\n${pass} passed, ${fail} failed`);
