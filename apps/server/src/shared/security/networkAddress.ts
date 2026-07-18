import ipaddr from 'ipaddr.js';

/** Allow only ordinary public unicast IPs, including after IPv4-mapped IPv6 unwrapping. */
export function isPublicAddress(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!ipaddr.isValid(normalized)) return false;
  const parsed = ipaddr.parse(normalized);
  const address = parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()
    ? (parsed as ipaddr.IPv6).toIPv4Address()
    : parsed;
  return address.range() === 'unicast';
}

export function isPrivateIp(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (normalized === 'localhost') return true;
  return ipaddr.isValid(normalized) && !isPublicAddress(normalized);
}
