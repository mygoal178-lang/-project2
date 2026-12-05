import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  applyCors,
  assertSafeHttpsUrl,
  requireUser
} from '../_lib/security';
import { checkRateLimit, applyRateLimitHeaders, clientIpFromRequest } from '../_lib/rateLimit';
import { requireIntegrationManager } from '../_lib/rbacServer';
import { signSpApiRequest, SP_API_HOSTS } from '../_lib/awsSigV4';

type Body = {
  business_id?: string;
  channel?: string;
  store_url?: string;
  api_key?: string;
  api_secret?: string;
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  marketplace_id?: string;
  region?: 'na' | 'eu' | 'fe';
  aws_access_key_id?: string;
  aws_secret_access_key?: string;
  shop_id?: string;
};

async function getAmazonAccessToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
  region: 'na' | 'eu' | 'fe'
) {
  const tokenHosts: Record<string, string> = {
    na: 'https://api.amazon.com/auth/o2/token',
    eu: 'https://api.amazon.co.uk/auth/o2/token',
    fe: 'https://api.amazon.co.jp/auth/o2/token'
  };
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret
  });
  const r = await fetch(tokenHosts[region] || tokenHosts.na, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await r.json();
  if (!r.ok || !data.access_token) {
    throw Object.assign(
      new Error(data.error_description || data.error || 'Amazon LWA failed'),
      { status: 400 }
    );
  }
  return data.access_token as string;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  try {
    const ip = clientIpFromRequest(req);
    const rl = await checkRateLimit(`test:${ip}`, 20, 60_000);
    applyRateLimitHeaders(res, rl);
    if (!rl.allowed) {
      return res.status(429).json({ ok: false, error: 'Rate limit exceeded', backend: rl.backend });
    }

    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    if (raw.length > 32_000) return res.status(413).json({ ok: false, error: 'Payload too large' });

    const { userId, accessToken } = await requireUser(req);
    const body = (typeof req.body === 'object' && req.body ? req.body : {}) as Body;
    if (!body.business_id) return res.status(400).json({ ok: false, error: 'business_id required' });
    if (!body.channel) return res.status(400).json({ ok: false, error: 'channel required' });

    await requireIntegrationManager(accessToken, body.business_id);
    const channel = body.channel.toLowerCase();

    if (channel === 'shopify') {
      if (!body.store_url) return res.status(400).json({ ok: false, error: 'store_url required' });
      if (!body.api_key) return res.status(400).json({ ok: false, error: 'api_key required' });
      const safeUrl = await assertSafeHttpsUrl(
        body.store_url.startsWith('http') ? body.store_url : `https://${body.store_url}`
      );
      const host = safeUrl.hostname;
      const endpoint = `https://${host}/admin/api/2024-10/shop.json`;
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 12_000);
      try {
        const r = await fetch(endpoint, {
          headers: { 'X-Shopify-Access-Token': body.api_key, Accept: 'application/json' },
          signal: controller.signal,
          redirect: 'error'
        });
        if (!r.ok) return res.status(400).json({ ok: false, connected: false, error: `Shopify returned ${r.status}` });
        const data = await r.json();
        return res.status(200).json({ ok: true, connected: true, message: `Connected to ${data?.shop?.name || host}`, shop_name: data?.shop?.name || null, user_id: userId });
      } finally { clearTimeout(t); }
    }

    if (channel === 'woocommerce') {
      if (!body.store_url) return res.status(400).json({ ok: false, error: 'store_url required' });
      if (!body.api_key || !body.api_secret) return res.status(400).json({ ok: false, error: 'api_key and api_secret required' });
      const safeUrl = await assertSafeHttpsUrl(body.store_url.startsWith('http') ? body.store_url : `https://${body.store_url}`);
      const auth = Buffer.from(`${body.api_key}:${body.api_secret}`).toString('base64');
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 12_000);
      try {
        const r = await fetch(`${safeUrl.origin}/wp-json/wc/v3/system_status`, {
          headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
          signal: controller.signal,
          redirect: 'error'
        });
        if (!r.ok) return res.status(400).json({ ok: false, connected: false, error: `WooCommerce returned ${r.status}` });
        return res.status(200).json({ ok: true, connected: true, message: 'WooCommerce connected', user_id: userId });
      } finally { clearTimeout(t); }
    }

    if (channel === 'amazon') {
      const clientId = body.client_id || body.api_key || '';
      const clientSecret = body.client_secret || body.api_secret || '';
      const refreshToken = body.refresh_token || '';
      if (!clientId || !clientSecret || !refreshToken) {
        return res.status(400).json({ ok: false, error: 'Amazon requires client_id, client_secret, and refresh_token' });
      }
      const region = body.region || 'na';
      const accessTokenLwa = await getAmazonAccessToken(clientId, clientSecret, refreshToken, region);
      const awsKey = body.aws_access_key_id || process.env.AMAZON_AWS_ACCESS_KEY_ID || '';
      const awsSecret = body.aws_secret_access_key || process.env.AMAZON_AWS_SECRET_ACCESS_KEY || '';
      if (awsKey && awsSecret) {
        const ep = SP_API_HOSTS[region] || SP_API_HOSTS.na;
        const marketplace = body.marketplace_id || 'ATVPDKIKX0DER';
        const createdAfter = new Date(Date.now() - 7 * 864e5).toISOString();
        const path = `/orders/v0/orders?MarketplaceIds=${encodeURIComponent(marketplace)}&CreatedAfter=${encodeURIComponent(createdAfter)}&MaxResultsPerPage=1`;
        const signed = signSpApiRequest({
          method: 'GET', serviceHost: ep.host, pathWithQuery: path, region: ep.region,
          accessKeyId: awsKey, secretAccessKey: awsSecret, accessToken: accessTokenLwa
        });
        const r = await fetch(signed.url, { headers: signed.headers, redirect: 'error' });
        if (!r.ok) {
          const errText = await r.text().catch(() => '');
          return res.status(400).json({ ok: false, connected: false, error: `Amazon SP-API returned ${r.status}: ${errText.slice(0, 200)}` });
        }
        return res.status(200).json({ ok: true, connected: true, message: 'Amazon LWA + SP-API OK', user_id: userId });
      }
      return res.status(200).json({
        ok: true, connected: true,
        message: 'Amazon LWA token OK. For order sync, set AWS IAM keys (form or AMAZON_AWS_* env).',
        user_id: userId
      });
    }

    if (channel === 'ebay') {
      const token = body.api_key || '';
      if (!token) return res.status(400).json({ ok: false, error: 'eBay OAuth user access token required (api_key)' });
      const r = await fetch('https://api.ebay.com/sell/fulfillment/v1/order?limit=1', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'error'
      });
      if (!r.ok) {
        const errText = await r.text().catch(() => '');
        return res.status(400).json({ ok: false, connected: false, error: `eBay API returned ${r.status}: ${errText.slice(0, 200)}` });
      }
      return res.status(200).json({ ok: true, connected: true, message: 'eBay Fulfillment API connected', user_id: userId });
    }

    if (channel === 'etsy') {
      const accessToken = body.api_key || '';
      const apiKeyHeader = body.client_id || body.api_secret || '';
      const shopId = body.shop_id || body.marketplace_id || body.store_url || '';
      if (!accessToken) return res.status(400).json({ ok: false, error: 'Etsy OAuth access token required (api_key)' });
      if (!apiKeyHeader) return res.status(400).json({ ok: false, error: 'Etsy app API key required (client_id or api_secret)' });
      if (!shopId) return res.status(400).json({ ok: false, error: 'Etsy shop_id required' });
      const r = await fetch(`https://openapi.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}`, {
        headers: { Authorization: `Bearer ${accessToken}`, 'x-api-key': apiKeyHeader, Accept: 'application/json' },
        redirect: 'error'
      });
      if (!r.ok) {
        const errText = await r.text().catch(() => '');
        return res.status(400).json({ ok: false, connected: false, error: `Etsy API returned ${r.status}: ${errText.slice(0, 200)}` });
      }
      const data = await r.json();
      return res.status(200).json({ ok: true, connected: true, message: `Etsy shop connected: ${data?.shop_name || shopId}`, shop_name: data?.shop_name || null, user_id: userId });
    }

    return res.status(400).json({ ok: false, connected: false, error: `Channel '${channel}' is not supported` });
  } catch (e: any) {
    const status = e?.status || 500;
    return res.status(status).json({ ok: false, error: e?.message || 'test_failed' });
  }
}
