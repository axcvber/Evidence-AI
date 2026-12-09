import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

export interface ClientIpOptions {
  /** Header the proxy in front sets (`CLIENT_IP_HEADER`, x-forwarded-for by default). */
  header: string;
  /** Proxy hops that may appear in it (`TRUSTED_PROXIES`: IPs or CIDRs). */
  trustedProxies?: string[] | undefined;
}

/**
 * Which addresses are our own proxies. Entries that aren't an IP or CIDR are ignored, so a typo
 * trusts less, never more.
 */
function trustedList(entries: string[] = []): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', prefix] = entry.split('/');
    const type = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (!isIP(address)) continue;
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return list;
}

function isTrusted(list: BlockList, address: string): boolean {
  const type = isIP(address);
  return type !== 0 && list.check(address, type === 6 ? 'ipv6' : 'ipv4');
}

/**
 * The client's IP, for per-IP rate limits before sign-in: the right-most address in the header
 * that isn't one of our proxies (everything left of it the client could have written), else the
 * socket's address. Better Auth resolves the IP for its own limits from the same settings.
 */
export function createClientIp(options: ClientIpOptions): (req: IncomingMessage) => string {
  const trusted = trustedList(options.trustedProxies);
  const header = options.header.toLowerCase();
  return (req) => {
    const raw = req.headers[header];
    const value = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
    const hops = value
      .split(',')
      .map((hop) => hop.trim())
      .filter((hop) => isIP(hop) !== 0);
    for (let i = hops.length - 1; i >= 0; i--) {
      const hop = hops[i];
      if (hop && !isTrusted(trusted, hop)) return hop;
    }
    return hops[0] ?? req.socket.remoteAddress ?? 'unknown';
  };
}
