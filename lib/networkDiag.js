import net from 'node:net';
import tls from 'node:tls';
import { performance } from 'node:perf_hooks';
import {
  ALLOWED_HTTP_STATUSES,
  CLOUDFLARE_ANYCAST_IPS,
  CLOUDFLARE_HTTP_PORTS,
  CLOUDFLARE_HTTPS_PORTS,
  CRTSH_TIMEOUT_MS,
  FAST_LATENCY_THRESHOLD_MS,
  HTTP_TIMEOUT_MS,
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

/**
 * Extract unique valid subdomains for `domain` from crt.sh JSON entries.
 */
export function parseCrtShEntries(entries, domain) {
  const results = new Set();
  if (!Array.isArray(entries)) return [];

  const targetSuffix = `.${domain}`;

  for (const entry of entries) {
    const rawValues = [];
    if (typeof entry?.name_value === 'string') {
      rawValues.push(...entry.name_value.split(/\r?\n/));
    }
    if (typeof entry?.common_name === 'string') {
      rawValues.push(entry.common_name);
    }

    for (let candidate of rawValues) {
      candidate = candidate.trim().toLowerCase().replace(/^\*\./, '').replace(/\.+$/, '');
      if (!candidate) continue;
      if (candidate !== domain && !candidate.endsWith(targetSuffix)) continue;
      if (!DOMAIN_REGEX.test(candidate)) continue;
      results.add(candidate);
    }
  }

  return Array.from(results);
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
 * Combine root domain, standard subdomains, and crt.sh subdomains up to `limit` (default 25).
 * Standard subdomains are prioritized so they are always tested.
 */
export function buildSubdomainList(domain, crtSubdomains = [], limit = MAX_SUBDOMAINS_TO_TEST) {
  const ordered = new Set();

  // Prioritize root domain & standard network subdomains
  ordered.add(domain);
  for (const prefix of STANDARD_SUBDOMAINS) {
    ordered.add(`${prefix}.${domain}`);
  }
  ordered.add(`www.${domain}`);

  for (const host of crtSubdomains) {
    if (ordered.size >= limit) break;
    ordered.add(host);
  }

  return Array.from(ordered).slice(0, limit);
}

/**
 * Detect whether a host response is behind Cloudflare CDN.
 */
export function isCloudflareResponse(serverHeader, headers) {
  const serverLower = (serverHeader || '').toLowerCase();
  if (serverLower.includes('cloudflare')) return true;

  if (headers && typeof headers.get === 'function') {
    if (headers.get('cf-ray') || headers.get('cf-cache-status')) {
      return true;
    }
  }
  return false;
}

/**
 * Perform a single HTTP/HTTPS probe with AbortController timeout.
 */
async function probeUrl(url, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Moon-Network-Diag-Bot/1.0',
      },
    });
    const latencyMs = Math.round(performance.now() - start);

    // Cancel body download immediately; we only need status & headers.
    if (response.body && typeof response.body.cancel === 'function') {
      response.body.cancel().catch(() => {});
    }

    const serverHeader = (response.headers?.get('server') || '').trim() || 'unknown';
    const isCloudflare = isCloudflareResponse(serverHeader, response.headers);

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
 * Test a single host (HTTPS first, optional fast HTTP fallback if remaining budget allows).
 * Returns host info only if HTTP status is in ALLOWED_HTTP_STATUSES (200, 301, 302, 403).
 */
export async function checkHttpHost(host, options = {}) {
  const {
    timeoutMs = HTTP_TIMEOUT_MS,
    fetchImpl = fetch,
    baseUrlOverride = null,
  } = options;

  if (baseUrlOverride) {
    const res = await probeUrl(baseUrlOverride, timeoutMs, fetchImpl);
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

  const start = performance.now();
  let result = await probeUrl(`https://${host}`, timeoutMs, fetchImpl);

  // If HTTPS failed quickly (e.g. TLS error or connection refused on 443), try HTTP with remaining time
  if (!result.ok) {
    const elapsed = performance.now() - start;
    const remainingMs = Math.floor(timeoutMs - elapsed);
    if (remainingMs >= 300) {
      result = await probeUrl(`http://${host}`, remainingMs, fetchImpl);
    }
  }

  if (!result.ok || !ALLOWED_HTTP_STATUSES.has(result.status)) {
    return null;
  }

  return {
    host,
    status: result.status,
    server: result.server,
    isCloudflare: result.isCloudflare,
    latencyMs: result.latencyMs,
    protocol: result.protocol,
  };
}

/**
 * Full domain diagnostic: fetch crt.sh subdomains + standard subdomains, test 25 concurrently.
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
    fetchImpl = fetch,
  } = options;

  const totalStart = performance.now();
  const crtResult = await fetchCrtShSubdomains(domain, {
    timeoutMs: crtShTimeoutMs,
    fetchImpl,
  });

  const candidates = buildSubdomainList(domain, crtResult.subdomains, maxSubdomains);
  const probeResults = await Promise.all(
    candidates.map((host) => checkHttpHost(host, { timeoutMs: httpTimeoutMs, fetchImpl }))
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
    testedCount: candidates.length,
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

  // Also keep fastest overall reachable endpoints in case network latency > 150ms everywhere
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
