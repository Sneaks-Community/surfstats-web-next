import 'server-only';
import { isIPv6 } from 'node:net';
import type { NextRequest } from 'next/server';
import logger from './logger';
import { getEnv } from './env';

// Use a CDN's header when the CDN, not the local proxy, is the trust boundary.
const TRUSTED_HEADER = getEnv().TRUSTED_CLIENT_IP_HEADER;

let warned = false;

// Once per process: the fix is a config change, so repeats would only bury other logs.
function warnUntrusted(hasFallback: boolean): void {
  if (warned) return;
  warned = true;
  logger.warn(
    hasFallback
      ? `[ClientIP] No usable '${TRUSTED_HEADER}' header; keying rate limits on client-supplied x-real-ip. Set TRUSTED_CLIENT_IP_HEADER to the header your proxy overwrites.`
      : `[ClientIP] No usable '${TRUSTED_HEADER}' or x-real-ip header; every request shares one rate-limit bucket. The app must be reached through a proxy that sets a client-IP header.`
  );
}

/**
 * From the trusted header, else `x-real-ip`. Takes the right-most entry (the hop the proxy
 * appended; clients can forge the left-most), so it assumes one trusted hop.
 * `null` = no forwarding header; `''` = present but unusable. Trust gates must tell them apart.
 */
export function getClientIp(request: NextRequest): string | null {
  const forwarded = request.headers.get(TRUSTED_HEADER);
  const realIp = request.headers.get('x-real-ip');
  const trusted = forwarded?.split(',').pop()?.trim();
  const fallback = realIp?.trim();
  if (!trusted) warnUntrusted(Boolean(fallback));
  if (forwarded === null && realIp === null) return null;
  return trusted || fallback || '';
}

/** Rate-limit key: IPv6 by its /64, since one host can rotate through the whole block; others unchanged. */
export function rateLimitKey(ip: string): string {
  const address = ip.split('%')[0]; // URL rejects a zone id
  if (!isIPv6(address)) return ip;
  // Canonical form: lowercase, no leading zeros, a dotted IPv4 tail as two hex groups.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [head, tail] = canonical.split('::').map(part => (part ? part.split(':') : []));
  const groups = canonical.includes('::')
    ? [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail]
    : head;
  const prefix = groups.slice(0, 4).join(':');
  // ::/64 holds IPv4-mapped and loopback addresses, so one bucket there would merge unrelated clients.
  return prefix === '0:0:0:0' ? ip : `${prefix}::/64`;
}
