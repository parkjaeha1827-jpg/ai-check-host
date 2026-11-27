import {
  CALLBACK_CDN_PORTS,
  CDN_PORTS_LABEL,
  PRESET_TARGETS,
} from './config.js';

const TELEGRAM_MAX_LENGTH = 4096;

/**
 * Escape special HTML characters for Telegram HTML parse_mode.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Inline keyboard for /findhost with the 4 diagnostic target buttons.
 */
export function getFindHostKeyboard() {
  return {
    inline_keyboard: [
      [{ text: PRESET_TARGETS.diag_smart.label, callback_data: 'diag_smart' }],
      [{ text: PRESET_TARGETS.diag_metfone.label, callback_data: 'diag_metfone' }],
      [{ text: PRESET_TARGETS.diag_cellcard.label, callback_data: 'diag_cellcard' }],
      [{ text: CDN_PORTS_LABEL, callback_data: CALLBACK_CDN_PORTS }],
    ],
  };
}

/**
 * Compact action keyboard attached to completed diagnostic reports.
 */
export function getResultActionKeyboard(retryCallbackData = null) {
  const row = [];
  if (retryCallbackData) {
    row.push({ text: '🔄 តេស្តម្តងទៀត', callback_data: retryCallbackData });
  }
  row.push({ text: '📋 ម៉ឺនុយ /findhost', callback_data: 'diag_menu' });
  return { inline_keyboard: [row] };
}

/**
 * Welcome / help text for /start and /help.
 */
export function formatWelcomeMessage() {
  return [
    '🛠️ <b>Network &amp; DNS Diagnostic Bot</b>',
    '',
    'សួស្តី! Bot នេះជួយត្រួតពិនិត្យស្ថានភាពគេហទំព័រ ស្វែងរក Subdomain និងវាស់ល្បឿន Cloudflare Anycast IP/Port។',
    '',
    '<b>ពាក្យបញ្ជាដែលអាចប្រើបាន៖</b>',
    '• <code>/findhost</code> — បង្ហាញប៊ូតុងជ្រើសរើស Domain គោលដៅ និងតេស្ត Cloudflare IP/Port',
    '• <code>/findhost example.com</code> — ពិនិត្យ Subdomain និង Server Header របស់ Domain ណាមួយតាមចិត្ត',
    '• <code>/help</code> — បង្ហាញសេចក្តីណែនាំ',
  ].join('\n');
}

/**
 * Menu prompt text for /findhost.
 */
export function formatFindHostMenu() {
  return [
    '🔎 <b>Network &amp; DNS Diagnostic Tool</b>',
    '',
    'សូមជ្រើសរើស Domain គោលដៅខាងក្រោម ឬវាយ <code>/findhost &lt;domain&gt;</code> ដើម្បីពិនិត្យ Domain ផ្សេងទៀត (ឧទាហរណ៍៖ <code>/findhost google.com</code>)៖',
  ].join('\n');
}

/**
 * Loading message shown while running a domain scan.
 */
export function formatDomainLoadingMessage(domain) {
  return [
    `⏳ <b>កំពុងពិនិត្យ Domain៖</b> <code>${escapeHtml(domain)}</code>`,
    '• កំពុងទាញយក Subdomain ពី Certificate Transparency (crt.sh)...',
    '• កំពុងតេស្ត HTTP Request និង Server Header (អតិបរមា 25 Host)...',
  ].join('\n');
}

/**
 * Loading message shown while probing Cloudflare Anycast IPs & Ports.
 */
export function formatCdnPortsLoadingMessage() {
  return [
    '⏳ <b>កំពុងវាស់ល្បឿន Cloudflare Anycast IP &amp; Port...</b>',
    '• តេស្ត TCP (HTTP Ports) និង TLS (HTTPS Ports) ជាមួយ timeout 1500ms...',
  ].join('\n');
}

/**
 * Safely truncate HTML text line-by-line so we never cut inside a <code>...</code> tag
 * and always stay within Telegram's 4096-character limit.
 */
export function joinLinesWithinLimit(lines, footerLines = [], maxLength = TELEGRAM_MAX_LENGTH) {
  const footer = footerLines.length ? `\n${footerLines.join('\n')}` : '';
  const ellipsis = '\n<i>... (លទ្ធផលខ្លះត្រូវបានកាត់បន្ថយដោយសារដែនកំណត់ Telegram)</i>';
  const budget = maxLength - footer.length - ellipsis.length;

  const kept = [];
  let currentLength = 0;
  let truncated = false;

  for (const line of lines) {
    const addition = (kept.length ? 1 : 0) + line.length;
    if (currentLength + addition > budget) {
      truncated = true;
      break;
    }
    kept.push(line);
    currentLength += addition;
  }

  return kept.join('\n') + (truncated ? ellipsis : '') + footer;
}

function formatHostLine(item) {
  const statusIcon = item.status === 200 ? '🟢' : item.status === 403 ? '🟡' : '🔵';
  return (
    `${statusIcon} <code>${escapeHtml(item.host)}</code> | ` +
    `<b>${item.status}</b> | ${escapeHtml(item.server)} | ⏱ ${item.latencyMs}ms`
  );
}

/**
 * Format domain diagnostic report in Telegram HTML with Tap-to-Copy <code> tags,
 * clearly separated into Cloudflare CDN vs Direct Server groups.
 */
export function formatDomainReport(report) {
  const sources = Array.isArray(report.sourcesUsed) && report.sourcesUsed.length > 0
    ? report.sourcesUsed.join(', ')
    : 'Standard Wordlist';

  const lines = [
    `🌐 <b>លទ្ធផលត្រួតពិនិត្យ៖</b> <code>${escapeHtml(report.domain)}</code>`,
    `📊 បានតេស្ត <b>${report.testedCount}</b> Hosts | ឆ្លើយតបសកម្ម <b>${report.activeCount}</b> Hosts | ⏱ ${report.durationMs}ms`,
    `🔍 ប្រភព Subdomain៖ <i>${escapeHtml(sources)}</i>${report.discoveredTotal ? ` (រកឃើញ ${report.discoveredTotal})` : ''}`,
  ];

  if (!report.crtShOk && (!report.sourcesUsed || report.sourcesUsed.length === 0)) {
    lines.push(
      `⚠️ <i>crt.sh មិនឆ្លើយតប (${escapeHtml(report.crtShError || 'Unavailable')}) — បានប្រើបញ្ជី Subdomain ស្តង់ដារជំនួស</i>`
    );
  }

  lines.push('');
  lines.push(`☁️ <b>Cloudflare CDN (${report.cloudflareHosts.length})</b>`);
  if (report.cloudflareHosts.length === 0) {
    lines.push('<i>— មិនមាន Host ដែលប្រើ Cloudflare CDN ទេ</i>');
  } else {
    for (const item of report.cloudflareHosts) {
      lines.push(formatHostLine(item));
    }
  }

  lines.push('');
  lines.push(`🖥️ <b>Direct Server / Other (${report.directHosts.length})</b>`);
  if (report.directHosts.length === 0) {
    lines.push('<i>— មិនមាន Direct Server ឆ្លើយតប (200/301/302/403) ទេ</i>');
  } else {
    for (const item of report.directHosts) {
      lines.push(formatHostLine(item));
    }
  }

  const footer = [
    '',
    '💡 <i>ចុចលើឈ្មោះ Host ដើម្បី Copy ភ្លាមៗ (Tap-to-Copy)</i>',
  ];

  return joinLinesWithinLimit(lines, footer);
}

function formatPortLine(item) {
  return `• <code>${escapeHtml(item.ip)}</code> | Port <code>${item.port}</code> — ⚡ <b>${item.latencyMs}ms</b>`;
}

/**
 * Format Cloudflare Anycast IP & Port speed test report in Telegram HTML.
 * Wraps every IP and Port in <code>...</code> for instant Tap-to-Copy.
 */
export function formatCdnPortsReport(report) {
  const maxItemsPerSection = 15;
  const lines = [
    '⚡ <b>លទ្ធផលវាស់ល្បឿន Cloudflare Anycast IP &amp; Port</b>',
    `📊 បានតេស្ត <b>${report.ipsTested}</b> IPs (${report.totalProbes} Probes) | តភ្ជាប់បាន <b>${report.reachableCount}</b> | ⏱ ${report.durationMs}ms`,
    `🎯 លក្ខខណ្ឌល្បឿនលឿន៖ <b>&lt; ${report.thresholdMs}ms</b>`,
  ];

  const hasFastResults = report.fastHttp.length > 0 || report.fastHttps.length > 0;

  if (hasFastResults) {
    lines.push('');
    lines.push(`🔓 <b>HTTP Ports &lt; ${report.thresholdMs}ms (${report.fastHttp.length})</b>`);
    if (report.fastHttp.length === 0) {
      lines.push(`<i>— មិនមាន HTTP Port ណាដែលលឿនជាង ${report.thresholdMs}ms ទេ</i>`);
    } else {
      for (const item of report.fastHttp.slice(0, maxItemsPerSection)) {
        lines.push(formatPortLine(item));
      }
      if (report.fastHttp.length > maxItemsPerSection) {
        lines.push(`<i>... និង ${report.fastHttp.length - maxItemsPerSection} ទៀត</i>`);
      }
    }

    lines.push('');
    lines.push(`🔒 <b>HTTPS/TLS Ports &lt; ${report.thresholdMs}ms (${report.fastHttps.length})</b>`);
    if (report.fastHttps.length === 0) {
      lines.push(`<i>— មិនមាន HTTPS/TLS Port ណាដែលលឿនជាង ${report.thresholdMs}ms ទេ</i>`);
    } else {
      for (const item of report.fastHttps.slice(0, maxItemsPerSection)) {
        lines.push(formatPortLine(item));
      }
      if (report.fastHttps.length > maxItemsPerSection) {
        lines.push(`<i>... និង ${report.fastHttps.length - maxItemsPerSection} ទៀត</i>`);
      }
    }
  } else {
    lines.push('');
    lines.push(`⚠️ <i>មិនមាន IP/Port ណាដែលមាន Latency តូចជាង ${report.thresholdMs}ms ពីទីតាំង Server នេះទេ។</i>`);

    if (report.fallbackFastest && report.fallbackFastest.length > 0) {
      lines.push('');
      lines.push('🐢 <b>លទ្ធផលលឿនបំផុតដែលរកឃើញ (Fallback)៖</b>');
      for (const item of report.fallbackFastest) {
        lines.push(
          `• [${item.type}] <code>${escapeHtml(item.ip)}</code> | Port <code>${item.port}</code> — <b>${item.latencyMs}ms</b>`
        );
      }
    }
  }

  const footer = [
    '',
    '💡 <i>ចុចលើ IP ឬ Port ដើម្បី Copy ភ្លាមៗ (Tap-to-Copy)</i>',
  ];

  return joinLinesWithinLimit(lines, footer);
}
