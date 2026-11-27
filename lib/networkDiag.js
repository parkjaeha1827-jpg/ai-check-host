import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import { performance } from 'node:perf_hooks';
import {
  ALLOWED_HTTP_STATUSES,
  AUX_DISCOVERY_TIMEOUT_MS,
  CLOUDFLARE_ANYCAST_IPS,
  CLOUDFLARE_HTTP_PORTS,
  CLOUDFLARE_HTTPS_PORTS,
  CLOUDFLARE_IPV4_CIDRS,
  CRTSH_TIMEOUT_MS,
  DNS_TIMEOUT_MS,
  EXTRA_COMMON_SUBDOMAINS,
  FAST_LATENCY_THRESHOLD_MS,
  HTTP_TIMEOUT_MS,
  MAX_DNS_PREFILTER_CANDIDATES,
  MAX_SUBDOMAINS_TO_TEST,
  SOCKET_TIMEOUT_MS,
  STANDARD_SUBDOMAINS,
} from './config.js';

const DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Normalize and validate a user-provided domain string.
 * Rejects IP addresses, localhost, and malformed hostnames.
 */
export function normalizeDomain(rawInput) {
  if (typeof rawInput !== 'string') return null;

  let cleaned = rawInput.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//, '');
  cleaned = cleaned.split(/[/?#\s]/)[0];
  cleaned = cleaned.replace(/:\d+$/, '');
  cleaned = cleaned.replace(/^\.+|\.+$/g, '');

  if (!cleaned || cleaned.length > 253) return null;
  if (cleaned === 'localhost' || cleaned.endsWith('.local') || cleaned.endsWith('.internal')) {
    return null;
  }
  if (IPV4_REGEX.test(cleaned)) return null;
  if (!DOMAIN_REGEX.test(cleaned)) return null;

  return cleaned;
}

function cleanCandidateHostname(raw, domain) {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim().toLowerCase().replace(/^\*\./, '').replace(/\.+$/, '');
  if (!candidate) return null;
  if (candidate !== domain && !candidate.endsWith(`.${domain}`)) return null;
  if (!DOMAIN_REGEX.test(candidate)) return null;
  return candidate;
}

/**
 * Extract unique valid subdomains for `domain` from crt.sh JSON entries.
 */
export function parseCrtShEntries(entries, domain) {
  const results = new Set();
  if (!Array.isArray(entries)) return [];

  for (const entry of entries) {
    const rawValues = [];
    if (typeof entry?.name_value === 'string') {
      rawValues.push(...entry.name_value.split(/\r?\n/));
    }
    if (typeof entry?.common_name === 'string') {
      rawValues.push(entry.common_name);
    }

    for (const raw of rawValues) {
      const cleaned = cleanCandidateHostname(raw, domain);
      if (cleaned) results.add(cleaned);
    }
  }

  return Array.from(results);
}

/**
 * Extract unique valid subdomains from CertSpotter CT JSON entries.
 */
export function parseCertSpotterEntries(entries, domain) {
  const results = new Set();
  if (!Array.isArray(entries)) return [];

  for (const entry of entries) {
    if (!Array.isArray(entry?.dns_names)) continue;
    for (const raw of entry.dns_names) {
      const cleaned = cleanCandidateHostname(raw, domain);
      if (cleaned) results.add(cleaned);
    }
  }

  return Array.from(results);
}

/**
 * Extract unique valid subdomains (and optional IP map) from HackerTarget CSV lines.
 */
export function parseHackerTargetText(text, domain) {
  const results = new Set();
  const ipMap = new Map();
  if (typeof text !== 'string') return { subdomains: [], ipMap };

  for (const line of text.split(/\r?\n/)) {
    const [rawHost, rawIp] = line.split(',');
    const cleaned = cleanCandidateHostname(rawHost, domain);
    if (!cleaned) continue;
    results.add(cleaned);
    if (rawIp && IPV4_REGEX.test(rawIp.trim())) {
      ipMap.set(cleaned, rawIp.trim());
    }
  }

  return { subdomains: Array.from(results), ipMap };
}

/**
 * Fetch public subdomains from Certificate Transparency logs (crt.sh).
 */
export async function fetchCrtShSubdomains(domain, options = {}) {
  const { timeoutMs = CRTSH_TIMEOUT_MS, fetchImpl = fetch } = options;
  const url = `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Moon-Network-Diag-Bot/1.0',
      },
    });

    if (!response.ok) {
      return { subdomains: [], sourceOk: false, error: `HTTP ${response.status}` };
    }

    const data = await response.json();
    const subdomains = parseCrtShEntries(data, domain);
    return { subdomains, sourceOk: true, error: null };
  } catch (err) {
    const reason = err?.name === 'AbortError' ? 'Timeout' : (err?.message || 'Fetch error');
    return { subdomains: [], sourceOk: false, error: reason };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch public subdomains from CertSpotter Certificate Transparency API.
 */
export async function fetchCertSpotterSubdomains(domain, options = {}) {
  const { timeoutMs = AUX_DISCOVERY_TIMEOUT_MS, fetchImpl = fetch } = options;
  const url =
    `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}` +
    '&include_subdomains=true&expand=dns_names';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Moon-Network-Diag-Bot/1.0',
      },
    });

    if (!response.ok) {
      return { subdomains: [], sourceOk: false };
    }

    const data = await response.json();
    return { subdomains: parseCertSpotterEntries(data, domain), sourceOk: true };
  } catch {
    return { subdomains: [], sourceOk: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch active DNS subdomains from HackerTarget HostSearch API.
 */
export async function fetchHackerTargetSubdomains(domain, options = {}) {
  const { timeoutMs = AUX_DISCOVERY_TIMEOUT_MS, fetchImpl = fetch } = options;
  const url = `https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(domain)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Moon-Network-Diag-Bot/1.0',
      },
    });

    if (!response.ok) {
      return { subdomains: [], ipMap: new Map(), sourceOk: false };
    }

    const text = await response.text();
    if (!text || text.toLowerCase().includes('error') || text.toLowerCase().includes('api count exceeded')) {
      return { subdomains: [], ipMap: new Map(), sourceOk: false };
    }

    const parsed = parseHackerTargetText(text, domain);
    return { ...parsed, sourceOk: parsed.subdomains.length > 0 };
  } catch {
    return { subdomains: [], ipMap: new Map(), sourceOk: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Combine root domain, standard subdomains, and discovered subdomains up to `limit` (default 25).
 * Standard subdomains are prioritized so they are always tested.
 */
export function buildSubdomainList(domain, discoveredSubdomains = [], limit = MAX_SUBDOMAINS_TO_TEST) {
  const ordered = new Set();

  // Prioritize root domain & standard network subdomains
  ordered.add(domain);
  for (const prefix of STANDARD_SUBDOMAINS) {
    ordered.add(`${prefix}.${domain}`);
  }
  ordered.add(`www.${domain}`);

  for (const host of discoveredSubdomains) {
    if (ordered.size >= limit) break;
    ordered.add(host);
  }

  return Array.from(ordered).slice(0, limit);
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

/**
 * Check whether an IPv4 address falls inside Cloudflare's public IPv4 ranges.
 */
export function isCloudflareIp(ip) {
  if (typeof ip !== 'string') return false;
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return false;

  for (const [network, prefixLen] of CLOUDFLARE_IPV4_CIDRS) {
    const netInt = ipv4ToInt(network);
    const mask = prefixLen === 0 ? 0 : (~((1 << (32 - prefixLen)) - 1) >>> 0);
    if ((ipInt & mask) === (netInt & mask)) {
      return true;
    }
  }
  return false;
}

/**
 * Fast DNS A-record check with timeout to filter live subdomains before HTTP probing.
 */
async function resolveHostIpv4(host, timeoutMs = DNS_TIMEOUT_MS, dnsResolve4 = dns.resolve4) {
  let timer;
  try {
    const addresses = await Promise.race([
      dnsResolve4(host),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('DNS timeout')), timeoutMs);
      }),
    ]);
    if (Array.isArray(addresses) && addresses.length > 0) {
      return addresses[0];
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Detect whether a host response is behind Cloudflare CDN.
 */
export function isCloudflareResponse(serverHeader, headers, resolvedIp = null) {
  const serverLower = (serverHeader || '').toLowerCase();
  if (serverLower.includes('cloudflare')) return true;

  if (headers && typeof headers.get === 'function') {
    if (headers.get('cf-ray') || headers.get('cf-cache-status')) {
      return true;
    }
  }

  if (resolvedIp && isCloudflareIp(resolvedIp)) {
    return true;
  }

  return false;
}

/**
 * Perform a single HTTP/HTTPS probe with AbortController timeout.
 */
async function probeUrl(url, timeoutMs, fetchImpl, resolvedIp = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Moon-Network-Diag-Bot/1.0)',
      },
    });
    const latencyMs = Math.round(performance.now() - start);

    // Cancel body download immediately; we only need status & headers.
    if (response.body && typeof response.body.cancel === 'function') {
      response.body.cancel().catch(() => {});
    }

    const serverHeader = (response.headers?.get('server') || '').trim() || 'unknown';
    const isCloudflare = isCloudflareResponse(serverHeader, response.headers, resolvedIp);

    return {
      ok: true,
      status: response.status,
      server: serverHeader,
      isCloudflare,
      latencyMs,
      protocol: url.startsWith('https://') ? 'https' : 'http',
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Test a single host over HTTPS and HTTP concurrently within the 2000ms timeout.
 * Prefers HTTPS if both respond with an allowed status (200, 301, 302, 403).
 */
export async function checkHttpHost(host, options = {}) {
  const {
    timeoutMs = HTTP_TIMEOUT_MS,
    fetchImpl = fetch,
    baseUrlOverride = null,
    resolvedIp = null,
  } = options;

  if (baseUrlOverride) {
    const res = await probeUrl(baseUrlOverride, timeoutMs, fetchImpl, resolvedIp);
    if (!res.ok || !ALLOWED_HTTP_STATUSES.has(res.status)) return null;
    return {
      host,
      status: res.status,
      server: res.server,
      isCloudflare: res.isCloudflare,
      latencyMs: res.latencyMs,
      protocol: res.protocol,
    };
  }

  const [httpsRes, httpRes] = await Promise.all([
    probeUrl(`https://${host}`, timeoutMs, fetchImpl, resolvedIp),
    probeUrl(`http://${host}`, timeoutMs, fetchImpl, resolvedIp),
  ]);

  const httpsAllowed = httpsRes.ok && ALLOWED_HTTP_STATUSES.has(httpsRes.status);
  const httpAllowed = httpRes.ok && ALLOWED_HTTP_STATUSES.has(httpRes.status);

  let chosen = null;
  if (httpsAllowed) {
    chosen = httpsRes;
  } else if (httpAllowed) {
    chosen = httpRes;
  }

  if (!chosen) return null;

  return {
    host,
    status: chosen.status,
    server: chosen.server,
    isCloudflare: chosen.isCloudflare,
    latencyMs: chosen.latencyMs,
    protocol: chosen.protocol,
  };
}

/**
 * Full domain diagnostic:
 * 1. Discover subdomains in parallel from crt.sh, CertSpotter, HackerTarget + standard wordlist.
 * 2. Fast DNS pre-filter to prioritize LIVE resolving hosts.
 * 3. Test up to 25 live hosts concurrently with 2000ms AbortController timeout.
 */
export async function diagnoseDomain(rawDomain, options = {}) {
  const domain = normalizeDomain(rawDomain);
  if (!domain) {
    throw new Error(`Invalid domain: ${rawDomain}`);
  }

  const {
    maxSubdomains = MAX_SUBDOMAINS_TO_TEST,
    httpTimeoutMs = HTTP_TIMEOUT_MS,
    crtShTimeoutMs = CRTSH_TIMEOUT_MS,
    auxTimeoutMs = AUX_DISCOVERY_TIMEOUT_MS,
    dnsTimeoutMs = DNS_TIMEOUT_MS,
    fetchImpl = fetch,
    dnsResolve4 = dns.resolve4,
    skipDnsPrefilter = false,
  } = options;

  const totalStart = performance.now();

  const [crtResult, certSpotterResult, hackerTargetResult] = await Promise.all([
    fetchCrtShSubdomains(domain, { timeoutMs: crtShTimeoutMs, fetchImpl }),
    fetchCertSpotterSubdomains(domain, { timeoutMs: auxTimeoutMs, fetchImpl }),
    fetchHackerTargetSubdomains(domain, { timeoutMs: auxTimeoutMs, fetchImpl }),
  ]);

  const sourcesUsed = [];
  if (crtResult.sourceOk) sourcesUsed.push('crt.sh');
  if (certSpotterResult.sourceOk) sourcesUsed.push('CertSpotter');
  if (hackerTargetResult.sourceOk) sourcesUsed.push('HackerTarget');

  // Build ordered pool of candidate hosts:
  // 1) Root + required standard subdomains
  // 2) HackerTarget hosts (already known to have active DNS A records!)
  // 3) CertSpotter + crt.sh CT log hosts
  // 4) Extra common telecom/web subdomains
  const candidatePool = new Set();
  candidatePool.add(domain);
  for (const prefix of STANDARD_SUBDOMAINS) {
    candidatePool.add(`${prefix}.${domain}`);
  }
  candidatePool.add(`www.${domain}`);

  const sortByDepth = (list) =>
    [...list].sort((a, b) => a.split('.').length - b.split('.').length || a.length - b.length);

  for (const host of sortByDepth(hackerTargetResult.subdomains)) {
    candidatePool.add(host);
  }
  for (const host of sortByDepth(certSpotterResult.subdomains)) {
    candidatePool.add(host);
  }
  for (const host of sortByDepth(crtResult.subdomains)) {
    candidatePool.add(host);
  }
  for (const prefix of EXTRA_COMMON_SUBDOMAINS) {
    candidatePool.add(`${prefix}.${domain}`);
  }

  const discoveredTotal = new Set([
    ...hackerTargetResult.subdomains,
    ...certSpotterResult.subdomains,
    ...crtResult.subdomains,
  ]).size;

  const ipMap = new Map(hackerTargetResult.ipMap);
  let selectedHosts;

  if (skipDnsPrefilter) {
    selectedHosts = Array.from(candidatePool).slice(0, maxSubdomains);
  } else {
    const poolToCheck = Array.from(candidatePool).slice(0, MAX_DNS_PREFILTER_CANDIDATES);
    const dnsChecks = await Promise.all(
      poolToCheck.map(async (host) => {
        if (ipMap.has(host)) {
          return { host, ip: ipMap.get(host) };
        }
        const ip = await resolveHostIpv4(host, dnsTimeoutMs, dnsResolve4);
        if (ip) ipMap.set(host, ip);
        return { host, ip };
      })
    );

    const liveHosts = dnsChecks.filter((entry) => Boolean(entry.ip)).map((entry) => entry.host);

    if (liveHosts.length >= maxSubdomains) {
      selectedHosts = liveHosts.slice(0, maxSubdomains);
    } else {
      // Fill remaining slots up to maxSubdomains from the top of the candidate pool
      const merged = new Set(liveHosts);
      for (const host of poolToCheck) {
        if (merged.size >= maxSubdomains) break;
        merged.add(host);
      }
      selectedHosts = Array.from(merged).slice(0, maxSubdomains);
    }
  }

  const probeResults = await Promise.all(
    selectedHosts.map((host) =>
      checkHttpHost(host, {
        timeoutMs: httpTimeoutMs,
        fetchImpl,
        resolvedIp: ipMap.get(host) || null,
      })
    )
  );

  const activeHosts = probeResults.filter(Boolean);
  const cloudflareHosts = activeHosts
    .filter((item) => item.isCloudflare)
    .sort((a, b) => a.latencyMs - b.latencyMs);
  const directHosts = activeHosts
    .filter((item) => !item.isCloudflare)
    .sort((a, b) => a.latencyMs - b.latencyMs);

  return {
    domain,
    crtShOk: crtResult.sourceOk,
    crtShCount: crtResult.subdomains.length,
    crtShError: crtResult.error,
    sourcesUsed,
    discoveredTotal,
    testedCount: selectedHosts.length,
    activeCount: activeHosts.length,
    cloudflareHosts,
    directHosts,
    durationMs: Math.round(performance.now() - totalStart),
  };
}

/**
 * Measure TCP handshake latency to ip:port using Node.js net socket.
 */
export function probeTcpPort(ip, port, timeoutMs = SOCKET_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const start = performance.now();
    const socket = net.createConnection({ host: ip, port });

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(
        ok
          ? { ip, port, type: 'HTTP', latencyMs: Math.round(performance.now() - start), ok: true }
          : { ip, port, type: 'HTTP', latencyMs: null, ok: false }
      );
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/**
 * Measure TCP + TLS handshake latency to ip:port using Node.js tls socket.
 */
export function probeTlsPort(ip, port, timeoutMs = SOCKET_TIMEOUT_MS, servername = 'cloudflare.com') {
  return new Promise((resolve) => {
    let settled = false;
    const start = performance.now();
    const socket = tls.connect({
      host: ip,
      port,
      servername,
      rejectUnauthorized: false,
    });

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(
        ok
          ? { ip, port, type: 'HTTPS/TLS', latencyMs: Math.round(performance.now() - start), ok: true }
          : { ip, port, type: 'HTTPS/TLS', latencyMs: null, ok: false }
      );
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once('secureConnect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/**
 * Run async tasks with bounded concurrency.
 */
async function runWithConcurrency(tasks, concurrency = 35) {
  const results = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const current = nextIndex++;
      results[current] = await tasks[current]();
    }
  }

  const workerCount = Math.min(concurrency, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * Test Cloudflare Public Anycast IPs across standard HTTP & HTTPS/TLS ports.
 * Filters fast results (< thresholdMs, default 150ms) and sorts fastest first.
 */
export async function checkCloudflarePorts(options = {}) {
  const {
    ips = CLOUDFLARE_ANYCAST_IPS,
    httpPorts = CLOUDFLARE_HTTP_PORTS,
    httpsPorts = CLOUDFLARE_HTTPS_PORTS,
    timeoutMs = SOCKET_TIMEOUT_MS,
    thresholdMs = FAST_LATENCY_THRESHOLD_MS,
    concurrency = 40,
    servername = 'cloudflare.com',
  } = options;

  const totalStart = performance.now();
  const tasks = [];

  for (const ip of ips) {
    for (const port of httpPorts) {
      tasks.push(() => probeTcpPort(ip, port, timeoutMs));
    }
    for (const port of httpsPorts) {
      tasks.push(() => probeTlsPort(ip, port, timeoutMs, servername));
    }
  }

  const allResults = await runWithConcurrency(tasks, concurrency);
  const reachable = allResults.filter((r) => r.ok);

  const fastHttp = reachable
    .filter((r) => r.type === 'HTTP' && r.latencyMs < thresholdMs)
    .sort((a, b) => a.latencyMs - b.latencyMs);

  const fastHttps = reachable
    .filter((r) => r.type === 'HTTPS/TLS' && r.latencyMs < thresholdMs)
    .sort((a, b) => a.latencyMs - b.latencyMs);

  const fallbackFastest = [...reachable]
    .sort((a, b) => a.latencyMs - b.latencyMs)
    .slice(0, 10);

  return {
    totalProbes: tasks.length,
    ipsTested: ips.length,
    reachableCount: reachable.length,
    thresholdMs,
    fastHttp,
    fastHttps,
    fallbackFastest,
    durationMs: Math.round(performance.now() - totalStart),
  };
}
