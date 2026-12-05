import type { VercelRequest, VercelResponse } from '@vercel/node';
import { assertSafeHttpsUrl, requireUser } from '../_lib/security';
import { checkRateLimit, applyRateLimitHeaders, clientIpFromRequest } from '../_lib/rateLimit';
import { requireIntegrationManager } from '../_lib/rbacServer';
import { createClient } from '@supabase/supabase-js';
import { decryptCredentials, isVaultConfigured } from '../_lib/credentials';
import { signSpApiRequest, SP_API_HOSTS } from '../_lib/awsSigV4';

type Channel = 'shopify' | 'woocommerce' | 'amazon' | 'ebay' | 'etsy';

interface SyncBody {
  channel: Channel;
  store_url?: string;
  api_key?: string;
  api_secret?: string;
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  marketplace_id?: string;
  region?: 'na' | 'eu' | 'fe';
  created_after?: string;
  limit?: number;
  aws_access_key_id?: string;
  aws_secret_access_key?: string;
  shop_id?: string;
}

export interface NormalizedOrder {
  external_id: string;
  order_number: string;
  channel: Channel;
  customer_name: string;
  customer_email?: string;
  customer_phone?: string;
  status: string;
  payment_status: string;
  currency: string;
  subtotal: number;
  total_amount: number;
  shipping_address: {
    address_line1?: string;
    city?: string;
    state_province_region?: string;
    postal_zip_code?: string;
    country?: string;
    country_code?: string;
  };
  items: Array<{ product_title: string; sku?: string; quantity: number; unit_price: number; total_price: number }>;
  created_at: string;
  raw?: unknown;
}

function serviceClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) throw Object.assign(new Error('Server database not configured'), { status: 503 });
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function loadVaultCreds(businessId: string, channel: string): Promise<Partial<SyncBody> | null> {
  if (!isVaultConfigured()) return null;
  const db = serviceClient();
  const { data, error } = await db
    .from('ecommerce_integrations')
    .select('store_url, credentials_encrypted, is_connected')
    .eq('business_id', businessId)
    .eq('channel', channel)
    .maybeSingle();
  if (error || !data?.credentials_encrypted || !data.is_connected) return null;
  try {
    const plain = JSON.parse(decryptCredentials(data.credentials_encrypted));
    return {
      store_url: plain.store_url || data.store_url || undefined,
      api_key: plain.api_key || undefined,
      api_secret: plain.api_secret || undefined,
      client_id: plain.client_id || undefined,
      client_secret: plain.client_secret || undefined,
      refresh_token: plain.refresh_token || undefined,
      marketplace_id: plain.marketplace_id || undefined,
      region: plain.region || undefined,
      aws_access_key_id: plain.aws_access_key_id || undefined,
      aws_secret_access_key: plain.aws_secret_access_key || undefined,
      shop_id: plain.shop_id || undefined
    };
  } catch { return null; }
}

function cors(req: VercelRequest, res: VercelResponse) {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = String(req.headers.origin || '');
  if (allowed.length && origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function normalizeShopifyHost(storeUrl: string): string {
  let host = storeUrl.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!host.includes('.')) host = `${host}.myshopify.com`;
  return host;
}

async function syncShopify(body: SyncBody): Promise<NormalizedOrder[]> {
  const host = normalizeShopifyHost(body.store_url || '');
  const token = body.api_key || '';
  const limit = Math.min(body.limit || 50, 100);
  const params = new URLSearchParams({ status: 'any', limit: String(limit), order: 'created_at desc' });
  if (body.created_after) params.set('created_at_min', body.created_after);
  const url = `https://${host}/admin/api/2024-10/orders.json?${params}`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 20_000);
  try {
    const r = await fetch(url, { headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' }, signal: controller.signal, redirect: 'error' });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.errors || data?.error || `Shopify orders failed (${r.status})`);
    return (data.orders || []).map((o: any): NormalizedOrder => {
      const addr = o.shipping_address || o.billing_address || {};
      return {
        external_id: String(o.id), order_number: o.name || String(o.order_number || o.id), channel: 'shopify',
        customer_name: [addr.first_name, addr.last_name].filter(Boolean).join(' ') || o.email || 'Customer',
        customer_email: o.email || addr.email, customer_phone: addr.phone || o.phone,
        status: o.fulfillment_status === 'fulfilled' ? 'shipped' : o.fulfillment_status === 'partial' ? 'processing' : 'pending',
        payment_status: o.financial_status === 'paid' ? 'paid' : o.financial_status === 'refunded' ? 'refunded' : 'unpaid',
        currency: o.currency || 'USD', subtotal: parseFloat(o.subtotal_price || '0'), total_amount: parseFloat(o.total_price || '0'),
        shipping_address: { address_line1: addr.address1, city: addr.city, state_province_region: addr.province, postal_zip_code: addr.zip, country: addr.country, country_code: addr.country_code },
        items: (o.line_items || []).map((li: any) => ({ product_title: li.title || li.name, sku: li.sku, quantity: li.quantity || 1, unit_price: parseFloat(li.price || '0'), total_price: parseFloat(li.price || '0') * (li.quantity || 1) })),
        created_at: o.created_at, raw: { id: o.id, name: o.name }
      };
    });
  } finally { clearTimeout(t); }
}

async function syncWooCommerce(body: SyncBody): Promise<NormalizedOrder[]> {
  const base = (body.store_url || '').trim().replace(/\/$/, '');
  const auth = Buffer.from(`${body.api_key || ''}:${body.api_secret || ''}`).toString('base64');
  const limit = Math.min(body.limit || 50, 100);
  const params = new URLSearchParams({ per_page: String(limit), orderby: 'date', order: 'desc' });
  if (body.created_after) params.set('after', body.created_after);
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 20_000);
  try {
    const r = await fetch(`${base}/wp-json/wc/v3/orders?${params}`, { headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' }, signal: controller.signal, redirect: 'error' });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.message || `WooCommerce orders failed (${r.status})`);
    const statusMap: Record<string, string> = { pending: 'pending', processing: 'processing', 'on-hold': 'pending', completed: 'delivered', cancelled: 'cancelled', refunded: 'cancelled', failed: 'cancelled' };
    return (Array.isArray(data) ? data : []).map((o: any): NormalizedOrder => {
      const ship = o.shipping || {}; const bill = o.billing || {};
      const items = (o.line_items || []).map((li: any) => ({ product_title: li.name, sku: li.sku, quantity: li.quantity || 1, unit_price: parseFloat(li.price || '0'), total_price: parseFloat(li.total || '0') }));
      return {
        external_id: String(o.id), order_number: o.number ? `#${o.number}` : String(o.id), channel: 'woocommerce',
        customer_name: [ship.first_name || bill.first_name, ship.last_name || bill.last_name].filter(Boolean).join(' ') || bill.email || 'Customer',
        customer_email: bill.email, customer_phone: bill.phone || ship.phone, status: statusMap[o.status] || 'pending',
        payment_status: o.date_paid ? 'paid' : 'unpaid', currency: o.currency || 'USD',
        subtotal: items.reduce((s: number, it: any) => s + it.total_price, 0), total_amount: parseFloat(o.total || '0'),
        shipping_address: { address_line1: ship.address_1 || bill.address_1, city: ship.city || bill.city, state_province_region: ship.state || bill.state, postal_zip_code: ship.postcode || bill.postcode, country: ship.country || bill.country, country_code: ship.country || bill.country },
        items, created_at: o.date_created_gmt || o.date_created, raw: { id: o.id, number: o.number }
      };
    });
  } finally { clearTimeout(t); }
}

async function getAmazonAccessToken(clientId: string, clientSecret: string, refreshToken: string, region: 'na' | 'eu' | 'fe') {
  const tokenHosts: Record<string, string> = { na: 'https://api.amazon.com/auth/o2/token', eu: 'https://api.amazon.co.uk/auth/o2/token', fe: 'https://api.amazon.co.jp/auth/o2/token' };
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });
  const r = await fetch(tokenHosts[region] || tokenHosts.na, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const data = await r.json();
  if (!r.ok || !data.access_token) throw new Error(data.error_description || data.error || 'Amazon LWA failed');
  return data.access_token as string;
}

async function syncAmazon(body: SyncBody): Promise<NormalizedOrder[]> {
  const clientId = body.client_id || body.api_key || '';
  const clientSecret = body.client_secret || body.api_secret || '';
  const refreshToken = body.refresh_token || '';
  if (!clientId || !clientSecret || !refreshToken) throw new Error('Amazon requires client_id, client_secret, and refresh_token');
  const region = body.region || 'na';
  const accessToken = await getAmazonAccessToken(clientId, clientSecret, refreshToken, region);
  const awsKey = body.aws_access_key_id || process.env.AMAZON_AWS_ACCESS_KEY_ID || '';
  const awsSecret = body.aws_secret_access_key || process.env.AMAZON_AWS_SECRET_ACCESS_KEY || '';
  if (!awsKey || !awsSecret) throw new Error('Amazon order sync requires AWS IAM keys (form fields or AMAZON_AWS_ACCESS_KEY_ID / AMAZON_AWS_SECRET_ACCESS_KEY env)');
  const ep = SP_API_HOSTS[region] || SP_API_HOSTS.na;
  const marketplace = body.marketplace_id || 'ATVPDKIKX0DER';
  const createdAfter = body.created_after || new Date(Date.now() - 30 * 864e5).toISOString();
  const limit = Math.min(body.limit || 50, 100);
  const path = `/orders/v0/orders?MarketplaceIds=${encodeURIComponent(marketplace)}&CreatedAfter=${encodeURIComponent(createdAfter)}&MaxResultsPerPage=${limit}`;
  const signed = signSpApiRequest({ method: 'GET', serviceHost: ep.host, pathWithQuery: path, region: ep.region, accessKeyId: awsKey, secretAccessKey: awsSecret, accessToken });
  const r = await fetch(signed.url, { headers: signed.headers, redirect: 'error' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.errors?.[0]?.message || data?.message || `Amazon SP-API orders failed (${r.status})`);
  return (data?.payload?.Orders || []).map((o: any): NormalizedOrder => {
    const ship = o.ShippingAddress || {};
    return {
      external_id: String(o.AmazonOrderId), order_number: String(o.AmazonOrderId), channel: 'amazon',
      customer_name: ship.Name || 'Amazon Customer', customer_phone: ship.Phone,
      status: o.OrderStatus === 'Shipped' ? 'shipped' : o.OrderStatus === 'Canceled' ? 'cancelled' : 'processing',
      payment_status: o.OrderTotal ? 'paid' : 'unpaid', currency: o.OrderTotal?.CurrencyCode || 'USD',
      subtotal: parseFloat(o.OrderTotal?.Amount || '0'), total_amount: parseFloat(o.OrderTotal?.Amount || '0'),
      shipping_address: { address_line1: ship.AddressLine1, city: ship.City, state_province_region: ship.StateOrRegion, postal_zip_code: ship.PostalCode, country: ship.CountryCode, country_code: ship.CountryCode },
      items: [], created_at: o.PurchaseDate || new Date().toISOString(), raw: { AmazonOrderId: o.AmazonOrderId, OrderStatus: o.OrderStatus }
    };
  });
}

async function syncEbay(body: SyncBody): Promise<NormalizedOrder[]> {
  const token = body.api_key || '';
  if (!token) throw new Error('eBay OAuth user access token required');
  const limit = Math.min(body.limit || 50, 100);
  const params = new URLSearchParams({ limit: String(limit) });
  if (body.created_after) params.set('filter', `creationdate:[${body.created_after}..]`);
  const r = await fetch(`https://api.ebay.com/sell/fulfillment/v1/order?${params}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, redirect: 'error' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.errors?.[0]?.message || data?.message || `eBay orders failed (${r.status})`);
  return (data.orders || []).map((o: any): NormalizedOrder => {
    const buyer = o.buyer || {};
    const ship = o.fulfillmentStartInstructions?.[0]?.shippingStep?.shipTo || {};
    const items = (o.lineItems || []).map((li: any) => ({ product_title: li.title || 'Item', sku: li.sku, quantity: li.quantity || 1, unit_price: parseFloat(li.lineItemCost?.value || '0'), total_price: parseFloat(li.total?.value || li.lineItemCost?.value || '0') }));
    const total = parseFloat(o.pricingSummary?.total?.value || '0');
    return {
      external_id: String(o.orderId), order_number: o.orderId, channel: 'ebay',
      customer_name: ship.fullName || buyer.username || 'eBay Buyer', customer_email: buyer.buyerRegistrationAddress?.email, customer_phone: ship.primaryPhone?.phoneNumber,
      status: o.orderFulfillmentStatus === 'FULFILLED' ? 'shipped' : o.cancelStatus?.cancelState === 'CANCELED' ? 'cancelled' : 'processing',
      payment_status: o.orderPaymentStatus === 'PAID' ? 'paid' : 'unpaid', currency: o.pricingSummary?.total?.currency || 'USD',
      subtotal: parseFloat(o.pricingSummary?.priceSubtotal?.value || String(total)), total_amount: total,
      shipping_address: { address_line1: ship.contactAddress?.addressLine1, city: ship.contactAddress?.city, state_province_region: ship.contactAddress?.stateOrProvince, postal_zip_code: ship.contactAddress?.postalCode, country: ship.contactAddress?.countryCode, country_code: ship.contactAddress?.countryCode },
      items, created_at: o.creationDate || new Date().toISOString(), raw: { orderId: o.orderId }
    };
  });
}

async function syncEtsy(body: SyncBody): Promise<NormalizedOrder[]> {
  const accessToken = body.api_key || '';
  const apiKeyHeader = body.client_id || body.api_secret || '';
  const shopId = body.shop_id || body.marketplace_id || body.store_url || '';
  if (!accessToken) throw new Error('Etsy OAuth access token required');
  if (!apiKeyHeader) throw new Error('Etsy app API key required (client_id)');
  if (!shopId) throw new Error('Etsy shop_id required');
  const limit = Math.min(body.limit || 50, 100);
  const params = new URLSearchParams({ limit: String(limit), was_paid: 'true', sort_on: 'created', sort_order: 'desc' });
  if (body.created_after) {
    const ts = Math.floor(new Date(body.created_after).getTime() / 1000);
    if (!Number.isNaN(ts)) params.set('min_created', String(ts));
  }
  const r = await fetch(`https://openapi.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}/receipts?${params}`, {
    headers: { Authorization: `Bearer ${accessToken}`, 'x-api-key': apiKeyHeader, Accept: 'application/json' }, redirect: 'error'
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error || data?.message || `Etsy receipts failed (${r.status})`);
  return (data.results || []).map((o: any): NormalizedOrder => {
    const items = (o.transactions || []).map((tr: any) => ({
      product_title: tr.title || 'Item', sku: tr.sku || undefined, quantity: tr.quantity || 1,
      unit_price: (tr.price?.amount || 0) / (tr.price?.divisor || 100),
      total_price: ((tr.price?.amount || 0) / (tr.price?.divisor || 100)) * (tr.quantity || 1)
    }));
    const total = (o.grandtotal?.amount || o.total_price?.amount || 0) / (o.grandtotal?.divisor || o.total_price?.divisor || 100);
    return {
      external_id: String(o.receipt_id), order_number: String(o.receipt_id), channel: 'etsy',
      customer_name: o.name || 'Etsy Buyer', customer_email: o.buyer_email,
      status: o.is_shipped ? 'shipped' : o.is_paid ? 'processing' : 'pending', payment_status: o.is_paid ? 'paid' : 'unpaid',
      currency: o.grandtotal?.currency_code || o.currency_code || 'USD', subtotal: total, total_amount: total,
      shipping_address: { address_line1: o.first_line, city: o.city, state_province_region: o.state, postal_zip_code: o.zip, country: o.country_iso, country_code: o.country_iso },
      items, created_at: o.created_timestamp ? new Date(o.created_timestamp * 1000).toISOString() : new Date().toISOString(),
      raw: { receipt_id: o.receipt_id }
    };
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, message: 'POST only' });
  try {
    const ip = clientIpFromRequest(req);
    const rl = await checkRateLimit(`sync:${ip}`, 15, 60_000);
    applyRateLimitHeaders(res, rl);
    if (!rl.allowed) return res.status(429).json({ ok: false, message: 'Rate limit exceeded', backend: rl.backend });
    const { accessToken } = await requireUser(req);
    const body = (req.body || {}) as SyncBody & { business_id?: string };
    if (!body.business_id) return res.status(400).json({ ok: false, message: 'business_id required' });
    await requireIntegrationManager(accessToken, body.business_id);
    const channel = body.channel;
    if (!channel) return res.status(400).json({ ok: false, message: 'channel required' });
    const vault = await loadVaultCreds(body.business_id, channel);
    const merged: SyncBody = {
      ...body,
      store_url: body.store_url || vault?.store_url,
      api_key: body.api_key || vault?.api_key,
      api_secret: body.api_secret || vault?.api_secret,
      client_id: body.client_id || vault?.client_id,
      client_secret: body.client_secret || vault?.client_secret,
      refresh_token: body.refresh_token || vault?.refresh_token,
      marketplace_id: body.marketplace_id || vault?.marketplace_id,
      region: body.region || vault?.region,
      aws_access_key_id: body.aws_access_key_id || vault?.aws_access_key_id,
      aws_secret_access_key: body.aws_secret_access_key || vault?.aws_secret_access_key,
      shop_id: body.shop_id || vault?.shop_id
    };
    if (channel === 'shopify') {
      if (!merged.store_url || !merged.api_key) return res.status(400).json({ ok: false, message: 'store_url and api_key required (connect channel first)' });
      await assertSafeHttpsUrl(merged.store_url.startsWith('http') ? merged.store_url : `https://${merged.store_url}`);
      const orders = await syncShopify(merged);
      return res.status(200).json({ ok: true, count: orders.length, orders });
    }
    if (channel === 'woocommerce') {
      if (!merged.store_url || !merged.api_key || !merged.api_secret) return res.status(400).json({ ok: false, message: 'store_url, api_key, api_secret required (connect channel first)' });
      await assertSafeHttpsUrl(merged.store_url.startsWith('http') ? merged.store_url : `https://${merged.store_url}`);
      const orders = await syncWooCommerce(merged);
      return res.status(200).json({ ok: true, count: orders.length, orders });
    }
    if (channel === 'amazon') {
      const orders = await syncAmazon(merged);
      return res.status(200).json({ ok: true, count: orders.length, orders });
    }
    if (channel === 'ebay') {
      const orders = await syncEbay(merged);
      return res.status(200).json({ ok: true, count: orders.length, orders });
    }
    if (channel === 'etsy') {
      const orders = await syncEtsy(merged);
      return res.status(200).json({ ok: true, count: orders.length, orders });
    }
    return res.status(400).json({ ok: false, message: 'Unsupported channel' });
  } catch (e: any) {
    return res.status(e?.status || 500).json({ ok: false, message: e.message || 'Sync failed' });
  }
}
