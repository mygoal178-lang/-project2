import type { VercelRequest } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import dns from 'dns/promises';
import net from 'net';
import { rateLimit as sharedRateLimit } from './rateLimit';

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

type CorsResponse = {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => CorsResponse;
  end: () => void;
  json: (body: unknown) => void;
};

export function applyCors(req: VercelRequest, res: CorsResponse) {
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
  // Cloud metadata / cluster hostnames
  if (h === 'metadata' || h.endsWith('.metadata.google.internal')) return true;
  if (h === 'instance-data' || h === 'kubernetes.default' || h === 'kubernetes.default.svc') return true;
  // IPv6 literals as hostname
  if (h.includes(':') && (h === '::' || h.startsWith('fe80') || h.startsWith('fc') || h.startsWith('fd'))) return true;
  return false;
}

/** True for private, loopback, link-local, CGNAT, benchmark, multicast, and reserved IPv4/IPv6. */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    if (parts[0] === 0) return true; // 0.0.0.0/8
    if (parts[0] === 10) return true; // 10.0.0.0/8
    if (parts[0] === 127) return true; // 127.0.0.0/8
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // 172.16/12
    if (parts[0] === 192 && parts[1] === 168) return true; // 192.168/16
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64/10
    if (parts[0] === 192 && parts[1] === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (parts[0] === 192 && parts[1] === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true; // benchmark
    if (parts[0] === 198 && parts[1] === 51 && parts[2] === 100) return true; // TEST-NET-2
    if (parts[0] === 203 && parts[1] === 0 && parts[2] === 113) return true; // TEST-NET-3
    if (parts[0] >= 224) return true; // multicast + reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('ff')) {
      return true;
    }
    // IPv4-mapped
    if (lower.startsWith('::ffff:')) {
      const v4 = lower.slice(7);
      if (v4.includes('.')) return isPrivateIp(v4);
      const hexParts = v4.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const a = (hi >> 8) & 0xff;
          const b = hi & 0xff;
          const c = (lo >> 8) & 0xff;
          const d = lo & 0xff;
          return isPrivateIp(`${a}.${b}.${c}.${d}`);
        }
      }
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
