/**
 * SSRF helper unit tests (no network).
 * Validates hostname blocks and private IP classification used by assertSafeHttpsUrl.
 */
import { describe, it, expect } from 'vitest';
import { isBlockedHostname, isPrivateIp } from '../../api/_lib/security';

describe('SSRF hostname blocks', () => {
  it('blocks localhost and internal TLDs', () => {
    expect(isBlockedHostname('localhost')).toBe(true);
    expect(isBlockedHostname('foo.localhost')).toBe(true);
    expect(isBlockedHostname('meta.local')).toBe(true);
    expect(isBlockedHostname('svc.internal')).toBe(true);
    expect(isBlockedHostname('metadata.google.internal')).toBe(true);
    expect(isBlockedHostname('169.254.169.254')).toBe(true);
    expect(isBlockedHostname('127.0.0.1')).toBe(true);
    expect(isBlockedHostname('metadata')).toBe(true);
    expect(isBlockedHostname('instance-data')).toBe(true);
    expect(isBlockedHostname('kubernetes.default')).toBe(true);
  });

  it('allows public hostnames', () => {
    expect(isBlockedHostname('example.com')).toBe(false);
    expect(isBlockedHostname('my-store.myshopify.com')).toBe(false);
  });
});

describe('SSRF private IP classification', () => {
  it('flags RFC1918 and loopback IPv4', () => {
    expect(isPrivateIp('10.0.0.1')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('172.31.255.255')).toBe(true);
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('169.254.1.1')).toBe(true);
    expect(isPrivateIp('0.0.0.0')).toBe(true);
  });

  it('flags CGNAT, TEST-NET, multicast', () => {
    expect(isPrivateIp('100.64.0.1')).toBe(true);
    expect(isPrivateIp('100.127.255.255')).toBe(true);
    expect(isPrivateIp('192.0.2.1')).toBe(true);
    expect(isPrivateIp('198.51.100.1')).toBe(true);
    expect(isPrivateIp('203.0.113.1')).toBe(true);
    expect(isPrivateIp('198.18.0.1')).toBe(true);
    expect(isPrivateIp('224.0.0.1')).toBe(true);
    expect(isPrivateIp('255.255.255.255')).toBe(true);
  });

  it('allows public IPv4', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('104.16.0.1')).toBe(false);
  });

  it('flags common private IPv6 forms', () => {
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('fe80::1')).toBe(true);
    expect(isPrivateIp('fd00::1')).toBe(true);
    expect(isPrivateIp('fc00::1')).toBe(true);
    expect(isPrivateIp('ff02::1')).toBe(true);
  });

  it('flags IPv4-mapped private addresses', () => {
    expect(isPrivateIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:10.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:192.168.0.1')).toBe(true);
  });
});
