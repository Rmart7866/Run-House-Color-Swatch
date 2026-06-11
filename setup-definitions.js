'use strict';

// One-time setup: create the product metafield definitions the backfill writes
// into. metafieldsSet can set values without a definition (we pass the type
// inline), but a real definition makes the fields visible in admin and exposes
// them cleanly to Liquid. Safe to re-run: an already-exists error is ignored.
//
// Run: node setup-definitions.js
//
// House style: no em dashes. Use commas, periods, or the word "to".

const { graphql } = require('./shopify');

const DEFINITIONS = [
  { key: 'style_siblings', name: 'Style siblings (color swatches)', type: 'list.product_reference', description: 'Same shoe, same width, other colors.' },
  { key: 'width_siblings', name: 'Width siblings (same color)',     type: 'list.product_reference', description: 'Same shoe, same color, other widths.' },
  { key: 'gender_sibling', name: 'Gender sibling',                  type: 'list.product_reference', description: 'Same model, the other gender.' },
  { key: 'model_widths',   name: 'Model widths',                    type: 'list.single_line_text_field', description: 'Every width class this model comes in.' },
  { key: 'width_code',     name: 'Width code',                      type: 'single_line_text_field', description: 'This product width code, eg D, 2E, EE, WIDE.' },
  { key: 'color_name',     name: 'Color name',                      type: 'single_line_text_field', description: 'Parsed color name from the title.' },
];

const CREATE = `
mutation($def: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $def) {
    createdDefinition { id key }
    userErrors { field message code }
  }
}`;

async function main() {
  for (const d of DEFINITIONS) {
    const def = {
      name: d.name,
      namespace: 'custom',
      key: d.key,
      description: d.description,
      type: d.type,
      ownerType: 'PRODUCT',
    };
    const body = await graphql(CREATE, { def });
    const r = body.data.metafieldDefinitionCreate;
    const errs = r.userErrors || [];
    const taken = errs.some((e) => e.code === 'TAKEN' || /taken|already/i.test(e.message || ''));
    if (r.createdDefinition) console.log('created custom.' + d.key);
    else if (taken) console.log('exists  custom.' + d.key);
    else console.log('ERROR   custom.' + d.key, JSON.stringify(errs));
  }
}

main().catch((err) => { console.error('FATAL:', err.message); process.exit(1); });
