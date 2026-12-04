import { isIP } from "node:net";

/** An IPv6 address in its shortest standard form ("2001:db8::1"), as the URL parser writes it. */
const shortest = (ipv6: string) => new URL(`http://[${ipv6}]`).hostname.slice(1, -1);

/**
 * The key the sign-in IP ban counts and blocks by. IPv6 is its /64 network ("2001:db8:1:2::/64"), since one
 * connection gets a whole /64 and could change address inside it at will; IPv4 (also written as IPv4-mapped IPv6,
 * "::ffff:192.0.2.1") is the full address. Any form of the same /64 gives the same key, and a key is its own key.
 * Anything that is not an address ("unknown") is returned as it is.
 */
export function ipBanKey(address: string): string {
  const a = address.trim().toLowerCase();
  const bare = (a.endsWith("/64") ? a.slice(0, -3) : a).split("%")[0];
  if (isIP(bare) !== 6) return a;
  const [head, tail = ""] = shortest(bare).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...new Array<string>(8 - left.length - right.length).fill("0"), ...right].map((g) => Number.parseInt(g, 16));
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join(".");
  }
  return `${shortest([...groups.slice(0, 4), 0, 0, 0, 0].map((g) => g.toString(16)).join(":"))}/64`;
}
