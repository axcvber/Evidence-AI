import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createClientIp } from '../src/common/client-ip.js';

const request = (headers: Record<string, string>, socket = '10.0.0.9') =>
  ({ headers, socket: { remoteAddress: socket } }) as unknown as IncomingMessage;

describe('createClientIp', () => {
  it('takes the right-most address that is not a trusted proxy', () => {
    const ip = createClientIp({ header: 'x-forwarded-for', trustedProxies: ['10.0.0.0/24'] });
    // The client wrote 6.6.6.6 itself; 203.0.113.7 is what our proxy saw.
    expect(ip(request({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 10.0.0.2' }))).toBe(
      '203.0.113.7',
    );
  });

  it('trusts exact addresses and IPv6 subnets', () => {
    const ip = createClientIp({
      header: 'x-forwarded-for',
      trustedProxies: ['172.18.0.5', 'fd00::/8', 'not-an-ip'],
    });
    expect(ip(request({ 'x-forwarded-for': '198.51.100.1, fd00::1, 172.18.0.5' }))).toBe(
      '198.51.100.1',
    );
  });

  it('without trusted proxies, takes the last hop', () => {
    const ip = createClientIp({ header: 'X-Real-IP' });
    expect(ip(request({ 'x-real-ip': '198.51.100.2' }))).toBe('198.51.100.2');
    expect(ip(request({ 'x-real-ip': '6.6.6.6, 198.51.100.2' }))).toBe('198.51.100.2');
  });

  it('falls back to the socket when the header is missing or not an IP', () => {
    const ip = createClientIp({ header: 'x-forwarded-for' });
    expect(ip(request({}))).toBe('10.0.0.9');
    expect(ip(request({ 'x-forwarded-for': 'garbage' }))).toBe('10.0.0.9');
  });
});
