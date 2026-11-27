import { CALLBACK_CDN_PORTS, PRESET_TARGETS } from './config.js';
import {
  checkCloudflarePorts,
  diagnoseDomain,
  normalizeDomain,
} from './networkDiag.js';
import {
  escapeHtml,
  formatCdnPortsLoadingMessage,
  formatCdnPortsReport,
  formatDomainLoadingMessage,
  formatDomainReport,
  formatFindHostMenu,
  formatWelcomeMessage,
  getFindHostKeyboard,
  getResultActionKeyboard,
} from './formatter.js';

/**
 * Parse a Telegram command text, handling optional @BotUsername suffixes.
 */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;

  const parts = trimmed.split(/\s+/);
  const rawCmd = parts[0].split('@')[0].toLowerCase();
  const args = parts.slice(1).join(' ').trim();
  return { command: rawCmd, args };
}

/**
 * Shared diagnostic execution helper that works with any Telegram transport
 * (raw Bot API, Telegraf, grammY, node-telegram-bot-api).
 */
export async function executeDomainDiagnosis(rawDomain, transport, options = {}) {
  const {
    retryCallbackData = null,
    diagnoseDomainImpl = diagnoseDomain,
  } = options;

  const domain = normalizeDomain(rawDomain);
  if (!domain) {
    await transport.replyHtml(
      `❌ Domain មិនត្រឹមត្រូវ៖ <code>${escapeHtml(rawDomain)}</code>\n` +
        'សូមបញ្ចូល Domain ត្រឹមត្រូវ ឧទាហរណ៍៖ <code>/findhost smart.com.kh</code>'
    );
    return;
  }

  const statusMsgId = await transport.sendOrUpdateStatus(formatDomainLoadingMessage(domain));

  try {
    const report = await diagnoseDomainImpl(domain);
    const html = formatDomainReport(report);
    const replyMarkup = getResultActionKeyboard(retryCallbackData);
    await transport.finalizeStatus(statusMsgId, html, replyMarkup);
  } catch (err) {
    await transport.finalizeStatus(
      statusMsgId,
      `❌ មានបញ្ហាក្នុងការពិនិត្យ <code>${escapeHtml(domain)}</code>៖ ${escapeHtml(err.message)}`,
      getResultActionKeyboard(retryCallbackData)
    );
  }
}

/**
 * Shared Cloudflare Anycast IP & Port speed test helper.
 */
export async function executeCdnPortsDiagnosis(transport, options = {}) {
  const { checkCloudflarePortsImpl = checkCloudflarePorts } = options;

  const statusMsgId = await transport.sendOrUpdateStatus(formatCdnPortsLoadingMessage());

  try {
    const report = await checkCloudflarePortsImpl();
    const html = formatCdnPortsReport(report);
    const replyMarkup = getResultActionKeyboard(CALLBACK_CDN_PORTS);
    await transport.finalizeStatus(statusMsgId, html, replyMarkup);
  } catch (err) {
    await transport.finalizeStatus(
      statusMsgId,
      `❌ មានបញ្ហាក្នុងការវាស់ល្បឿន Cloudflare IP &amp; Port៖ ${escapeHtml(err.message)}`,
      getResultActionKeyboard(CALLBACK_CDN_PORTS)
    );
  }
}

/**
 * Handle an incoming Telegram Update object using the zero-dependency raw API client.
 */
export async function handleTelegramUpdate(update, telegram, deps = {}) {
  if (!update || typeof update !== 'object') return;

  // 1) Handle text commands (/start, /help, /findhost, /findhost <domain>)
  if (update.message?.text) {
    const chatId = update.message.chat?.id;
    if (!chatId) return;

    const parsed = parseCommand(update.message.text);
    if (!parsed) return;

    if (parsed.command === '/start' || parsed.command === '/help') {
      await telegram.sendMessage(chatId, formatWelcomeMessage());
      return;
    }

    if (parsed.command === '/findhost') {
      if (!parsed.args) {
        await telegram.sendMessage(chatId, formatFindHostMenu(), {
          reply_markup: getFindHostKeyboard(),
        });
        return;
      }

      const transport = {
        async replyHtml(html, replyMarkup) {
          await telegram.sendMessage(chatId, html, replyMarkup ? { reply_markup: replyMarkup } : {});
        },
        async sendOrUpdateStatus(html) {
          const sent = await telegram.sendMessage(chatId, html);
          return sent?.message_id ?? null;
        },
        async finalizeStatus(messageId, html, replyMarkup) {
          if (messageId) {
            await telegram.editMessageText(chatId, messageId, html, {
              reply_markup: replyMarkup,
            });
          } else {
            await telegram.sendMessage(chatId, html, { reply_markup: replyMarkup });
          }
        },
      };

      await executeDomainDiagnosis(parsed.args, transport, deps);
    }
    return;
  }

  // 2) Handle Inline Keyboard callbacks
  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;
    const data = cq.data;

    if (!chatId || !data) return;

    // Immediately acknowledge callback to clear Telegram loading spinner
    await telegram.answerCallbackQuery(cq.id).catch(() => {});

    if (data === 'diag_menu') {
      if (messageId) {
        await telegram.editMessageText(chatId, messageId, formatFindHostMenu(), {
          reply_markup: getFindHostKeyboard(),
        });
      } else {
        await telegram.sendMessage(chatId, formatFindHostMenu(), {
          reply_markup: getFindHostKeyboard(),
        });
      }
      return;
    }

    const transport = {
      async replyHtml(html, replyMarkup) {
        await telegram.sendMessage(chatId, html, replyMarkup ? { reply_markup: replyMarkup } : {});
      },
      async sendOrUpdateStatus(html) {
        if (messageId) {
          try {
            await telegram.editMessageText(chatId, messageId, html);
            return messageId;
          } catch {
            // Fall back to sending a new message if edit fails (e.g. message unchanged)
          }
        }
        const sent = await telegram.sendMessage(chatId, html);
        return sent?.message_id ?? null;
      },
      async finalizeStatus(targetMessageId, html, replyMarkup) {
        if (targetMessageId) {
          await telegram.editMessageText(chatId, targetMessageId, html, {
            reply_markup: replyMarkup,
          });
        } else {
          await telegram.sendMessage(chatId, html, { reply_markup: replyMarkup });
        }
      },
    };

    if (PRESET_TARGETS[data]) {
      await executeDomainDiagnosis(PRESET_TARGETS[data].domain, transport, {
        ...deps,
        retryCallbackData: data,
      });
      return;
    }

    if (data === CALLBACK_CDN_PORTS) {
      await executeCdnPortsDiagnosis(transport, deps);
    }
  }
}
