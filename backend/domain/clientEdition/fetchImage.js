// Fetches a client's logo for their ZIP. The address was typed by a person, so
// it may only lead to a public server: every address a host name resolves to is
// checked at connection time, for each redirect as well.

import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;

const blocked = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(ip, bits, 'ipv4');

/** Public unicast only. IPv6: global addresses (2000::/3) without the ranges that wrap an IPv4 address. */
export function isPublicAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  return family === 6 && /^[23]/i.test(ip) && !/^(2002|2001:0{0,4}):/i.test(ip);
}

function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) return callback(new Error('not a public address'));
    return options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  });
}

/** The file extension of an image, from its first bytes. Null for anything else. */
export function imageType(buffer) {
  const hex = buffer.subarray(0, 12).toString('hex');
  if (hex.startsWith('89504e470d0a1a0a')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (hex.startsWith('47494638')) return 'gif';
  if (hex.startsWith('52494646') && hex.slice(16, 24) === '57454250') return 'webp';
  if (hex.startsWith('00000100')) return 'ico';
  const text = buffer.toString('utf8').trimStart();
  if (/^(<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(text) && /<svg[\s>]/i.test(text)
    && !/<script|<foreignObject|\son\w+\s*=|javascript:/i.test(text)) return 'svg';
  return null;
}

function get(url, redirects) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const literal = target.hostname.replace(/^\[|\]$/g, '');
    if (target.protocol !== 'https:' || (net.isIP(literal) && !isPublicAddress(literal))) {
      reject(new Error('not a public https address'));
      return;
    }
    const req = https.get(target, { lookup: publicLookup, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'image/*' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) reject(new Error('too many redirects'));
        else resolve(get(new URL(res.headers.location, target).toString(), redirects - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`answered ${res.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) req.destroy(new Error('larger than 1 MB'));
        else chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/** { data, type } of an image, or null when it cannot be used. */
export async function fetchImage(url) {
  if (!url) return null;
  try {
    const data = await get(url, 3);
    const type = imageType(data);
    return type ? { data, type } : null;
  } catch (err) {
    console.warn(`[client-edition] image not used: ${err.message}`);
    return null;
  }
}
