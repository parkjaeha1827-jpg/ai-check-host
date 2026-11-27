export const PRESET_TARGETS = {
  diag_smart: {
    domain: 'smart.com.kh',
    label: '🟢 ពិនិត្យ smart.com.kh',
  },
  diag_metfone: {
    domain: 'metfone.com.kh',
    label: '🔴 ពិនិត្យ metfone.com.kh',
  },
  diag_cellcard: {
    domain: 'cellcard.com.kh',
    label: '🟠 ពិនិត្យ cellcard.com.kh',
  },
};

export const CALLBACK_CDN_PORTS = 'diag_cdn_ports';
export const CDN_PORTS_LABEL = '🌐 វាស់ល្បឿន Cloudflare IP & Port';

export const STANDARD_SUBDOMAINS = [
  'portal',
  'api',
  'app',
  'm',
  'vas',
  'elearning',
  'speedtest',
];

export const MAX_SUBDOMAINS_TO_TEST = 25;
export const HTTP_TIMEOUT_MS = 2000;
export const CRTSH_TIMEOUT_MS = 4500;
export const ALLOWED_HTTP_STATUSES = new Set([200, 301, 302, 403]);

export const SOCKET_TIMEOUT_MS = 1500;
export const FAST_LATENCY_THRESHOLD_MS = 150;

export const CLOUDFLARE_HTTP_PORTS = [80, 8080, 8880, 2052, 2082, 2086, 2095];
export const CLOUDFLARE_HTTPS_PORTS = [443, 8443, 2053, 2083, 2087, 2096];

/**
 * Representative Cloudflare Public Anycast IPs across standard ranges:
 * 104.16.x.x, 104.17.x.x, 104.18.x.x, 172.67.x.x, 104.21.x.x
 */
export const CLOUDFLARE_ANYCAST_IPS = [
  '104.16.132.229',
  '104.16.133.229',
  '104.17.2.81',
  '104.17.3.81',
  '104.18.2.161',
  '104.18.3.161',
  '172.67.1.1',
  '172.67.68.228',
  '104.21.1.1',
  '104.21.48.1',
];
