import { CALLBACK_CDN_PORTS, PRESET_TARGETS } from '../lib/config.js';
import {
  executeCdnPortsDiagnosis,
  executeDomainDiagnosis,
} from '../lib/botHandler.js';
import {
  formatFindHostMenu,
  getFindHostKeyboard,
} from '../lib/formatter.js';

/**
 * Register /findhost and diagnostic callbacks on a node-telegram-bot-api instance.
 *
 * Example:
 *   import TelegramBot from 'node-telegram-bot-api';
 *   import { registerFindHostNodeTelegram } from './adapters/nodeTelegramBotApi.js';
 *   const bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN);
 *   registerFindHostNodeTelegram(bot);
 */
export function registerFindHostNodeTelegram(bot, deps = {}) {
  bot.onText(/^\/findhost(?:@[a-zA-Z0-9_]+)?(?:\s+(.+))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const domainArg = (match?.[1] || '').trim();

    if (!domainArg) {
      await bot.sendMessage(chatId, formatFindHostMenu(), {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: getFindHostKeyboard(),
      });
      return;
    }

    const transport = {
      async replyHtml(html, replyMarkup) {
        await bot.sendMessage(chatId, html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      },
      async sendOrUpdateStatus(html) {
        const sent = await bot.sendMessage(chatId, html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
        return sent?.message_id ?? null;
      },
      async finalizeStatus(messageId, html, replyMarkup) {
        if (messageId) {
          await bot.editMessageText(html, {
            chat_id: chatId,
            message_id: messageId,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
        } else {
          await bot.sendMessage(chatId, html, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
        }
      },
    };

    await executeDomainDiagnosis(domainArg, transport, deps);
  });

  bot.on('callback_query', async (cq) => {
    const data = cq.data;
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;

    if (!chatId || !data) return;

    const isHandled =
      data === 'diag_menu' ||
      data === CALLBACK_CDN_PORTS ||
      Boolean(PRESET_TARGETS[data]);

    if (!isHandled) return;

    await bot.answerCallbackQuery(cq.id).catch(() => {});

    if (data === 'diag_menu') {
      if (messageId) {
        await bot.editMessageText(formatFindHostMenu(), {
          chat_id: chatId,
          message_id: messageId,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: getFindHostKeyboard(),
        });
      } else {
        await bot.sendMessage(chatId, formatFindHostMenu(), {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: getFindHostKeyboard(),
        });
      }
      return;
    }

    const transport = {
      async replyHtml(html, replyMarkup) {
        await bot.sendMessage(chatId, html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      },
      async sendOrUpdateStatus(html) {
        if (messageId) {
          try {
            await bot.editMessageText(html, {
              chat_id: chatId,
              message_id: messageId,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
            });
            return messageId;
          } catch {
            // Fall back to sending a new message
          }
        }
        const sent = await bot.sendMessage(chatId, html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
        return sent?.message_id ?? null;
      },
      async finalizeStatus(targetMessageId, html, replyMarkup) {
        if (targetMessageId) {
          await bot.editMessageText(html, {
            chat_id: chatId,
            message_id: targetMessageId,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
        } else {
          await bot.sendMessage(chatId, html, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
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
  });
}
