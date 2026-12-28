import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Read when lib/origin-guard is imported.
vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://stats.example');
const { isTrustedRequest } = await import('../lib/origin-guard');

const trusted = (headers: Record<string, string>) =>
  isTrustedRequest(new NextRequest('https://stats.example/api/search', { headers }));

describe('origin guard', () => {
  it.each([
    ['a browser on the site', { 'sec-fetch-site': 'same-origin' }],
    ['an older browser sending Origin', { origin: 'https://stats.example' }],
    ['an older browser sending Referer', { referer: 'https://stats.example/maps' }],
  ])('accepts %s', (_name, headers) => {
    expect(trusted(headers)).toBe(true);
  });

  it.each([
    ['another website', { origin: 'https://clan.example', 'sec-fetch-site': 'cross-site' }],
    ['another subdomain', { origin: 'https://forum.stats.example', 'sec-fetch-site': 'same-site' }],
    ['a typed-in address', { 'sec-fetch-site': 'none' }],
    ['an older browser on another website', { referer: 'https://clan.example/?https://stats.example' }],
    ['a script sending nothing', {}],
    // No browser sends this pair.
    ['a cross-site request naming the site as its origin', { origin: 'https://stats.example', 'sec-fetch-site': 'cross-site' }],
  ])('refuses %s', (_name, headers) => {
    expect(trusted(headers)).toBe(false);
  });
});
