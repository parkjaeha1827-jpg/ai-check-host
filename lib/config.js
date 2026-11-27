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

export const EXTRA_COMMON_SUBDOMAINS = [
  'www',
  'my',
  'mail',
  'webmail',
  'cdn',
  'static',
  'shop',
  'store',
  'pay',
  'care',
  'support',
  'login',
  'sso',
  'auth',
  'admin',
  'blog',
  'news',
  'tv',
  'game',
  'cloud',
  'mobile',
  'selfcare',
  'esim',
  'fiber',
  'emoney',
  'camid',
  'lms',
];

export const MAX_SUBDOMAINS_TO_TEST = 25;
export const MAX_DNS_PREFILTER_CANDIDATES = 100;
export const DNS_TIMEOUT_MS = 1000;
export const HTTP_TIMEOUT_MS = 2000;
export const CRTSH_TIMEOUT_MS = 7000;
export const AUX_DISCOVERY_TIMEOUT_MS = 4500;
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

/**
 * Cloudflare IPv4 CIDR prefixes (used to supplement Server / CF-Ray header detection).
 */
export const CLOUDFLARE_IPV4_CIDRS = [
  ['173.245.48.0', 20],
  ['103.21.244.0', 22],
  ['103.22.200.0', 22],
  ['103.31.4.0', 22],
  ['141.101.64.0', 18],
  ['108.162.192.0', 18],
  ['190.93.240.0', 20],
  ['188.114.96.0', 20],
  ['197.234.240.0', 22],
  ['198.41.128.0', 17],
  ['162.158.0.0', 15],
  ['104.16.0.0', 13],
  ['104.24.0.0', 14],
  ['172.64.0.0', 13],
  ['131.0.72.0', 22],
];
