const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const ipaddr = require('ipaddr.js');

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const IPV6_GLOBAL = ipaddr.parseCIDR('2000::/3');

function isPublicIp(address) {
  const ip = ipaddr.process(address);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(IPV6_GLOBAL));
}

function publicUrl(input) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Expected a public HTTP or HTTPS URL on its default port');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) && !isPublicIp(host)) throw new Error('Expected a public host');
  return url;
}

// Validate the addresses used by the actual socket, including redirects and asset requests.
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, family: options.family }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(({ address }) => !isPublicIp(address))) {
      return callback(new Error('Expected a public host'));
    }
    if (options.all) return callback(null, addresses);
    const { address, family } = addresses[0];
    callback(null, address, family);
  });
}

function request(url, method, headers, signal) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(url, { method, headers, signal, lookup: publicLookup, agent: false }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function publicRequest(input, { method = 'GET', headers, timeout }) {
  let url = publicUrl(input);
  const signal = AbortSignal.timeout(timeout);
  for (let redirects = 0; redirects <= 4; redirects++) {
    const response = await request(url, method, headers, signal);
    const { statusCode, headers: responseHeaders } = response;
    if (REDIRECT_CODES.has(statusCode) && responseHeaders.location) {
      response.destroy();
      url = publicUrl(new URL(responseHeaders.location, url));
      continue;
    }
    if (statusCode < 200 || statusCode >= 300) {
      response.destroy();
      throw new Error(`Page returned HTTP ${statusCode}`);
    }
    if (method === 'HEAD') {
      response.destroy();
      return { headers: responseHeaders };
    }
    if (Number(responseHeaders['content-length']) > MAX_BODY_BYTES) {
      response.destroy();
      throw new Error('Page exceeds the download limit');
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) throw new Error('Page exceeds the download limit');
      chunks.push(chunk);
    }
    return { url, body: Buffer.concat(chunks, bytes) };
  }
  throw new Error('Page exceeded the redirect limit');
}

module.exports = { publicRequest, publicUrl };
