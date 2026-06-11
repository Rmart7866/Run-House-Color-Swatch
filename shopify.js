'use strict';

// Admin GraphQL client for the colorway backfill.
//
// Thin wrapper over the Shopify Admin GraphQL API: one request helper that
// understands the leaky-bucket throttle, a product paginator, and a batched
// metafieldsSet writer. No framework, matches the existing bulk-script style.
//
// Env vars:
//   SHOP_URL           therunhouse.myshopify.com  (or the full admin host)
//   ADMIN_API_TOKEN    Admin API access token (shpat_...)
//   API_VERSION        optional, defaults to 2025-01
//
// House style: no em dashes. Use commas, periods, or the word "to".

const SHOP = String(process.env.SHOP_URL || '')
  .replace(/^https?:\/\//, '')
  .replace(/\/.*$/, '')
  .trim();
const API_VERSION = process.env.API_VERSION || '2026-01';
const ENDPOINT = `https://${SHOP}/admin/api/${API_VERSION}/graphql.json`;
const TOKEN_URL = `https://${SHOP}/admin/oauth/access_token`;

function assertConfig() {
  if (!SHOP) throw new Error('SHOP_URL is not set');
  const hasStatic = !!process.env.ADMIN_API_TOKEN;
  const hasCCG = !!(process.env.CLIENT_ID && process.env.CLIENT_SECRET);
  if (!hasStatic && !hasCCG) {
    throw new Error('Set CLIENT_ID and CLIENT_SECRET (dev dashboard app), or a static ADMIN_API_TOKEN');
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Token acquisition. Dev-dashboard apps (post January 2026) no longer expose a
// permanent token. Instead we exchange Client ID + Secret for a short-lived
// token via the client credentials grant, valid for about 24 hours, and cache
// it. A legacy static ADMIN_API_TOKEN still works if you have one.
let _token = null;
let _tokenExpiry = 0;
async function getToken() {
  if (process.env.ADMIN_API_TOKEN) return process.env.ADMIN_API_TOKEN;
  if (_token && Date.now() < _tokenExpiry - 60000) return _token;
  const client_id = process.env.CLIENT_ID;
  const client_secret = process.env.CLIENT_SECRET;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id, client_secret, grant_type: 'client_credentials' }),
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed: HTTP ${res.status} ${await res.text()}`);
  }
  const j = await res.json();
  _token = j.access_token;
  _tokenExpiry = Date.now() + (j.expires_in || 86399) * 1000;
  return _token;
}

// One GraphQL request with retry. Handles the cost-based throttle (waits for the
// bucket to refill), HTTP 429, and transient 5xx / network errors.
async function graphql(query, variables = {}, attempt = 0) {
  assertConfig();
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': await getToken(),
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (err) {
    if (attempt < 5) {
      await sleep(1000 * Math.pow(2, attempt));
      return graphql(query, variables, attempt + 1);
    }
    throw err;
  }

  if (res.status === 429 || res.status >= 500) {
    if (attempt < 6) {
      const retryAfter = Number(res.headers.get('retry-after')) || Math.pow(2, attempt);
      await sleep(retryAfter * 1000);
      return graphql(query, variables, attempt + 1);
    }
    throw new Error(`HTTP ${res.status} from Shopify after retries`);
  }

  const body = await res.json();

  // Cost-based throttle: Shopify returns a THROTTLED error plus the current
  // bucket state. Wait for enough to refill, then retry.
  const throttled = (body.errors || []).some((e) => e.extensions?.code === 'THROTTLED');
  if (throttled) {
    const status = body.extensions?.cost?.throttleStatus;
    let waitMs = 1000;
    if (status) {
      const need = (body.extensions?.cost?.requestedQueryCost || 100) - status.currentlyAvailable;
      waitMs = Math.max(500, Math.ceil((need / status.restoreRate) * 1000));
    }
    if (attempt < 8) {
      await sleep(waitMs);
      return graphql(query, variables, attempt + 1);
    }
    throw new Error('Still throttled after retries');
  }

  if (body.errors && body.errors.length) {
    throw new Error('GraphQL errors: ' + JSON.stringify(body.errors));
  }
  return body;
}

// Pull throttle headroom out of a response so the caller can pace itself.
function throttleOf(body) {
  return body?.extensions?.cost?.throttleStatus || null;
}

// Page through products. queryFilter is a Shopify search string; the default
// keeps it broad and we gate on product type in the caller. Returns minimal
// fields plus the first variant SKU (our canonical key).
const PRODUCTS_QUERY = `
query($cursor: String, $q: String) {
  products(first: 100, after: $cursor, query: $q) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      handle
      vendor
      productType
      title
      variants(first: 1) { nodes { sku } }
    }
  }
}`;

async function fetchAllProducts(queryFilter = 'status:active') {
  const out = [];
  let cursor = null;
  for (;;) {
    const body = await graphql(PRODUCTS_QUERY, { cursor, q: queryFilter });
    const conn = body.data.products;
    for (const n of conn.nodes) {
      out.push({
        id: n.id,
        handle: n.handle,
        vendor: n.vendor,
        productType: n.productType,
        title: n.title,
        sku: n.variants?.nodes?.[0]?.sku || null,
      });
    }
    // Pace against the bucket so big catalogs do not trip the throttle.
    const t = throttleOf(body);
    if (t && t.currentlyAvailable < t.maximumAvailable * 0.2) {
      await sleep(Math.ceil((t.maximumAvailable * 0.5) / t.restoreRate * 1000));
    }
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  return out;
}

// Write a batch of metafields (max 25 per call). Returns { written, userErrors }.
const SET_MUTATION = `
mutation($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields { id key namespace }
    userErrors { field message }
  }
}`;

async function setMetafields(inputs) {
  if (inputs.length > 25) throw new Error('setMetafields takes at most 25 inputs per call');
  const body = await graphql(SET_MUTATION, { metafields: inputs });
  const r = body.data.metafieldsSet;
  return { written: r.metafields.length, userErrors: r.userErrors };
}

module.exports = { graphql, fetchAllProducts, setMetafields, throttleOf, SHOP, API_VERSION };
