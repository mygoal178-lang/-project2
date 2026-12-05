import type { VercelRequest } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import dns from 'dns/promises';
import net from 'net';
import { rateLimit as sharedRateLimit } from './rateLimit';

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export function applyCors(req: VercelRequest, res: { setHeader: Function; status: Function; end: Function; json: Function }) {
  const origin = String(req.headers.origin || '');
  if (ALLOWED_ORIGINS.length === 0) {
    if (process.env.NODE_ENV !== 'production' && origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
  } else if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === 'metadata.google.internal' || h === '169.254.169.254') return true;
  if (h === '0.0.0.0' || h === '::1' || h === '127.0.0.1') return true;
  return false;
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.replace('::ffff:', ''));
    }
  }
  return false;
}

export async function assertSafeHttpsUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw Object.assign(new Error('Invalid URL'), { status: 400 });
  }
  if (u.protocol !== 'https:') {
    throw Object.assign(new Error('Only HTTPS URLs are allowed'), { status: 400 });
  }
  if (u.username || u.password) {
    throw Object.assign(new Error('URLs with credentials are not allowed'), { status: 400 });
  }
  if (isBlockedHostname(u.hostname)) {
    throw Object.assign(new Error('Host is not allowed'), { status: 400 });
  }
  if (net.isIP(u.hostname) && isPrivateIp(u.hostname)) {
    throw Object.assign(new Error('Private IP is not allowed'), { status: 400 });
  }
  try {
    const results = await dns.lookup(u.hostname, { all: true });
    for (const r of results) {
      if (isPrivateIp(r.address)) {
        throw Object.assign(new Error('Host resolves to a private address'), { status: 400 });
      }
    }
  } catch (e: any) {
    if (e?.status === 400) throw e;
    throw Object.assign(new Error('Unable to resolve host safely'), { status: 400 });
  }
  return u;
}

export async function requireUser(req: VercelRequest): Promise<{ userId: string; accessToken: string }> {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) {
    throw Object.assign(new Error('Missing bearer token'), { status: 401 });
  }
  const accessToken = auth.slice(7).trim();
  if (!accessToken) throw Object.assign(new Error('Missing bearer token'), { status: 401 });

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw Object.assign(new Error('Supabase not configured'), { status: 500 });

  const sb = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await sb.auth.getUser(accessToken);
  if (error || !data?.user) throw Object.assign(new Error('Invalid token'), { status: 401 });
  return { userId: data.user.id, accessToken };
}

export async function requireBusinessMember(
  accessToken: string,
  businessId: string
): Promise<{ role: string }> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw Object.assign(new Error('Supabase not configured'), { status: 500 });

  const sb = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await sb
    .from('business_members')
    .select('role, status')
    .eq('business_id', businessId)
    .eq('status', 'active')
    .maybeSingle();
  if (error || !data) throw Object.assign(new Error('Forbidden'), { status: 403 });
  return { role: data.role };
}

/** Shared rate limit (memory + optional Upstash). */
export function rateLimit(key: string, limit = 30, windowMs = 60_000): boolean {
  return sharedRateLimit(key, limit, windowMs);
}

export { checkRateLimit, applyRateLimitHeaders, clientIpFromRequest } from './rateLimit';
