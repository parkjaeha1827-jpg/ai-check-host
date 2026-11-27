import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

import {
  buildSubdomainList,
  checkCloudflarePorts,
  diagnoseDomain,
  normalizeDomain,
  parseCrtShEntries,
  probeTcpPort,
} from '../lib/networkDiag.js';
import {
  formatCdnPortsReport,
  formatDomainReport,
  getFindHostKeyboard,
  joinLinesWithinLimit,
} from '../lib/formatter.js';
import { handleTelegramUpdate, parseCommand } from '../lib/botHandler.js';
import webhookHandler from '../api/webhook.js';
import { registerFindHostTelegraf } from '../adapters/telegraf.js';
import { registerFindHostGrammy } from '../adapters/grammy.js';
import { registerFindHostNodeTelegram } from '../adapters/nodeTelegramBotApi.js';

test('normalizeDomain validates and cleans domains properly', () => {
  assert.equal(normalizeDomain('https://Smart.com.kh/path?a=1'), 'smart.com.kh');
  assert.equal(normalizeDomain('  http://metfone.com.kh:443/  '), 'metfone.com.kh');
  assert.equal(normalizeDomain('cellcard.com.kh'), 'cellcard.com.kh');
  assert.equal(normalizeDomain('localhost'), null);
  assert.equal(normalizeDomain('127.0.0.1'), null);
  assert.equal(normalizeDomain('104.16.132.229'), null);
  assert.equal(normalizeDomain('not a domain'), null);
  assert.equal(normalizeDomain(''), null);
});

test('parseCrtShEntries and buildSubdomainList deduplicate, include standards, and cap at 25', () => {
  const crtEntries = [
    { name_value: '*.smart.com.kh\nportal.smart.com.kh\nblog.smart.com.kh', common_name: 'shop.smart.com.kh' },
    { name_value: 'evil-other.com\nmail.smart.com.kh' },
    ...Array.from({ length: 40 }, (_, i) => ({ name_value: `sub${i}.smart.com.kh` })),
  ];

  const parsed = parseCrtShEntries(crtEntries, 'smart.com.kh');
  assert.ok(parsed.includes('smart.com.kh'));
  assert.ok(parsed.includes('blog.smart.com.kh'));
  assert.ok(parsed.includes('shop.smart.com.kh'));
  assert.ok(!parsed.includes('evil-other.com'));

  const list = buildSubdomainList('smart.com.kh', parsed, 25);
  assert.equal(list.length, 25);

  for (const std of ['portal', 'api', 'app', 'm', 'vas', 'elearning', 'speedtest']) {
    assert.ok(list.includes(`${std}.smart.com.kh`), `Missing standard subdomain ${std}`);
  }
});

test('diagnoseDomain filters allowed HTTP statuses (200/301/302/403) and separates Cloudflare vs Direct', async () => {
  const mockFetch = async (url) => {
    if (url.startsWith('https://crt.sh/')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return [
            { name_value: 'cdn.example.com\ndirect.example.com\nnotfound.example.com\nforbidden.example.com' },
          ];
        },
      };
    }

    const host = new URL(url).hostname;
    const makeRes = (status, headersObj) => ({
      status,
      headers: new Headers(headersObj),
      body: { cancel: async () => {} },
    });

    if (host === 'cdn.example.com') return makeRes(200, { server: 'cloudflare', 'cf-ray': '123-SIN' });
    if (host === 'portal.example.com') return makeRes(301, { server: 'Cloudflare' });
    if (host === 'direct.example.com') return makeRes(302, { server: 'nginx/1.25' });
    if (host === 'forbidden.example.com') return makeRes(403, { server: 'cloudfront' });
    if (host === 'notfound.example.com') return makeRes(404, { server: 'nginx' });
    if (host === 'api.example.com') return makeRes(500, { server: 'Apache' });
    throw new Error('ECONNREFUSED');
  };

  const report = await diagnoseDomain('example.com', {
    fetchImpl: mockFetch,
    httpTimeoutMs: 500,
    skipDnsPrefilter: true,
  });
  assert.equal(report.domain, 'example.com');
  assert.equal(report.crtShOk, true);
  assert.equal(report.activeCount, 4);

  const cfHosts = report.cloudflareHosts.map((h) => h.host);
  const directHosts = report.directHosts.map((h) => h.host);

  assert.ok(cfHosts.includes('cdn.example.com'));
  assert.ok(cfHosts.includes('portal.example.com'));
  assert.ok(directHosts.includes('direct.example.com'));
  assert.ok(directHosts.includes('forbidden.example.com'));
  assert.ok(!directHosts.includes('notfound.example.com'));
  assert.ok(!directHosts.includes('api.example.com'));

  const html = formatDomainReport(report);
  assert.ok(html.includes('<code>cdn.example.com</code>'));
  assert.ok(html.includes('<code>direct.example.com</code>'));
  assert.ok(html.includes('Cloudflare CDN (2)'));
  assert.ok(html.includes('Direct Server / Other (2)'));
});

test('probeTcpPort and checkCloudflarePorts measure real local TCP latency < 150ms', async () => {
  const server = net.createServer((socket) => {
    socket.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const res = await probeTcpPort('127.0.0.1', port, 1500);
    assert.equal(res.ok, true);
    assert.equal(res.ip, '127.0.0.1');
    assert.equal(res.port, port);
    assert.ok(res.latencyMs >= 0 && res.latencyMs < 150);

    const report = await checkCloudflarePorts({
      ips: ['127.0.0.1'],
      httpPorts: [port],
      httpsPorts: [],
      timeoutMs: 1000,
      thresholdMs: 150,
    });

    assert.equal(report.fastHttp.length, 1);
    assert.equal(report.fastHttp[0].ip, '127.0.0.1');
    assert.equal(report.fastHttp[0].port, port);

    const html = formatCdnPortsReport(report);
    assert.ok(html.includes('<code>127.0.0.1</code>'));
    assert.ok(html.includes(`<code>${port}</code>`));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('getFindHostKeyboard contains the exact 4 buttons and callback_data', () => {
  const kb = getFindHostKeyboard();
  const buttons = kb.inline_keyboard.flat();
  assert.equal(buttons.length, 4);
  assert.deepEqual(buttons, [
    { text: '🟢 ពិនិត្យ smart.com.kh', callback_data: 'diag_smart' },
    { text: '🔴 ពិនិត្យ metfone.com.kh', callback_data: 'diag_metfone' },
    { text: '🟠 ពិនិត្យ cellcard.com.kh', callback_data: 'diag_cellcard' },
    { text: '🌐 វាស់ល្បឿន Cloudflare IP & Port', callback_data: 'diag_cdn_ports' },
  ]);
});

test('joinLinesWithinLimit respects Telegram 4096-character limit without cutting tags', () => {
  const lines = Array.from({ length: 200 }, (_, i) => `• <code>host-${i}.example.com</code> | 200`);
  const result = joinLinesWithinLimit(lines, ['Footer'], 4096);
  assert.ok(result.length <= 4096);
  assert.ok(result.includes('Footer'));
});

test('handleTelegramUpdate routes /findhost, /findhost <domain>, and callbacks correctly', async () => {
  const calls = [];
  const mockTelegram = {
    async sendMessage(chatId, text, extra) {
      calls.push({ method: 'sendMessage', chatId, text, extra });
      return { message_id: 99 };
    },
    async editMessageText(chatId, messageId, text, extra) {
      calls.push({ method: 'editMessageText', chatId, messageId, text, extra });
      return { message_id: messageId };
    },
    async answerCallbackQuery(id) {
      calls.push({ method: 'answerCallbackQuery', id });
      return true;
    },
  };

  const mockDiagnose = async (domain) => ({
    domain,
    crtShOk: true,
    crtShCount: 2,
    crtShError: null,
    testedCount: 2,
    activeCount: 1,
    cloudflareHosts: [{ host: `api.${domain}`, status: 200, server: 'cloudflare', latencyMs: 32 }],
    directHosts: [],
    durationMs: 45,
  });

  const mockPorts = async () => ({
    totalProbes: 13,
    ipsTested: 1,
    reachableCount: 1,
    thresholdMs: 150,
    fastHttp: [{ ip: '104.16.132.229', port: 80, type: 'HTTP', latencyMs: 22, ok: true }],
    fastHttps: [{ ip: '104.16.132.229', port: 443, type: 'HTTPS/TLS', latencyMs: 35, ok: true }],
    fallbackFastest: [],
    durationMs: 50,
  });

  // /findhost menu
  await handleTelegramUpdate(
    { message: { chat: { id: 1001 }, text: '/findhost' } },
    mockTelegram
  );
  assert.equal(calls.at(-1).method, 'sendMessage');
  assert.equal(calls.at(-1).extra.reply_markup.inline_keyboard.length, 4);

  // /findhost <custom domain>
  await handleTelegramUpdate(
    { message: { chat: { id: 1001 }, text: '/findhost custom.org' } },
    mockTelegram,
    { diagnoseDomainImpl: mockDiagnose }
  );
  assert.equal(calls.at(-1).method, 'editMessageText');
  assert.ok(calls.at(-1).text.includes('<code>api.custom.org</code>'));

  // Callback diag_smart
  await handleTelegramUpdate(
    { callback_query: { id: 'cb1', data: 'diag_smart', message: { chat: { id: 1001 }, message_id: 50 } } },
    mockTelegram,
    { diagnoseDomainImpl: mockDiagnose }
  );
  assert.equal(calls.at(-1).method, 'editMessageText');
  assert.ok(calls.at(-1).text.includes('<code>api.smart.com.kh</code>'));

  // Callback diag_cdn_ports
  await handleTelegramUpdate(
    { callback_query: { id: 'cb2', data: 'diag_cdn_ports', message: { chat: { id: 1001 }, message_id: 51 } } },
    mockTelegram,
    { checkCloudflarePortsImpl: mockPorts }
  );
  assert.equal(calls.at(-1).method, 'editMessageText');
  assert.ok(calls.at(-1).text.includes('<code>104.16.132.229</code>'));
  assert.ok(calls.at(-1).text.includes('<code>443</code>'));
});

test('parseCommand handles @BotUsername suffixes', () => {
  assert.deepEqual(parseCommand('/findhost@MyDiagBot smart.com.kh'), {
    command: '/findhost',
    args: 'smart.com.kh',
  });
});

test('Vercel api/webhook.js responds 200 to GET health check and 405 to PUT', async () => {
  const createRes = () => {
    const out = { statusCode: 0, body: null, headers: {} };
    return {
      setHeader(k, v) { out.headers[k] = v; },
      status(code) {
        out.statusCode = code;
        return {
          json(payload) {
            out.body = payload;
            return out;
          },
        };
      },
      out,
    };
  };

  const getRes = createRes();
  await webhookHandler({ method: 'GET' }, getRes);
  assert.equal(getRes.out.statusCode, 200);
  assert.equal(getRes.out.body.ok, true);

  const putRes = createRes();
  await webhookHandler({ method: 'PUT' }, putRes);
  assert.equal(putRes.out.statusCode, 405);
});

test('Adapters (Telegraf, grammY, node-telegram-bot-api) register all expected handlers', () => {
  // Telegraf
  const telegrafRegistered = { commands: [], actions: [] };
  registerFindHostTelegraf({
    command: (name) => telegrafRegistered.commands.push(name),
    action: (name) => telegrafRegistered.actions.push(name),
  });
  assert.deepEqual(telegrafRegistered.commands, ['findhost']);
  assert.deepEqual(telegrafRegistered.actions, [
    'diag_menu',
    'diag_smart',
    'diag_metfone',
    'diag_cellcard',
    'diag_cdn_ports',
  ]);

  // grammY
  const grammyRegistered = { commands: [], callbacks: [] };
  registerFindHostGrammy({
    command: (name) => grammyRegistered.commands.push(name),
    callbackQuery: (name) => grammyRegistered.callbacks.push(name),
  });
  assert.deepEqual(grammyRegistered.commands, ['findhost']);
  assert.deepEqual(grammyRegistered.callbacks, [
    'diag_menu',
    'diag_smart',
    'diag_metfone',
    'diag_cellcard',
    'diag_cdn_ports',
  ]);

  // node-telegram-bot-api
  const ntbaRegistered = { onText: 0, events: [] };
  registerFindHostNodeTelegram({
    onText: () => { ntbaRegistered.onText += 1; },
    on: (evt) => ntbaRegistered.events.push(evt),
  });
  assert.equal(ntbaRegistered.onText, 1);
  assert.deepEqual(ntbaRegistered.events, ['callback_query']);
});
