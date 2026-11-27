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
 * Register /findhost and diagnostic callbacks on a grammY Bot instance.
 *
 * Example:
 *   import { Bot } from 'grammy';
 *   import { registerFindHostGrammy } from './adapters/grammy.js';
 *   const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN);
 *   registerFindHostGrammy(bot);
 */
export function registerFindHostGrammy(bot, deps = {}) {
  bot.command('findhost', async (ctx) => {
    const domainArg = (ctx.match || '').trim();

    if (!domainArg) {
      await ctx.reply(formatFindHostMenu(), {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: getFindHostKeyboard(),
      });
      return;
    }

    const transport = {
      async replyHtml(html, replyMarkup) {
        await ctx.reply(html, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      },
      async sendOrUpdateStatus(html) {
        const sent = await ctx.reply(html, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        });
        return sent?.message_id ?? null;
      },
      async finalizeStatus(messageId, html, replyMarkup) {
        if (messageId) {
          await ctx.api.editMessageText(ctx.chat.id, messageId, html, {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: replyMarkup,
          });
        } else {
          await ctx.reply(html, {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: replyMarkup,
          });
        }
      },
    };

    await executeDomainDiagnosis(domainArg, transport, deps);
  });

  const makeCallbackTransport = (ctx) => {
    const chatId = ctx.chat?.id;
    const msgId = ctx.callbackQuery?.message?.message_id;

    return {
      async replyHtml(html, replyMarkup) {
        await ctx.reply(html, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      },
      async sendOrUpdateStatus(html) {
        if (msgId) {
          try {
            await ctx.editMessageText(html, {
              parse_mode: 'HTML',
              link_preview_options: { is_disabled: true },
            });
            return msgId;
          } catch {
            // Fall back to sending a new message
          }
        }
        const sent = await ctx.reply(html, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        });
        return sent?.message_id ?? null;
      },
      async finalizeStatus(targetMessageId, html, replyMarkup) {
        if (targetMessageId && chatId) {
          await ctx.api.editMessageText(chatId, targetMessageId, html, {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: replyMarkup,
          });
        } else {
          await ctx.reply(html, {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: replyMarkup,
          });
        }
      },
    };
  };

  bot.callbackQuery('diag_menu', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.editMessageText(formatFindHostMenu(), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: getFindHostKeyboard(),
    });
  });

  for (const [callbackKey, target] of Object.entries(PRESET_TARGETS)) {
    bot.callbackQuery(callbackKey, async (ctx) => {
      await ctx.answerCallbackQuery().catch(() => {});
      await executeDomainDiagnosis(target.domain, makeCallbackTransport(ctx), {
        ...deps,
        retryCallbackData: callbackKey,
      });
    });
  }

  bot.callbackQuery(CALLBACK_CDN_PORTS, async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    await executeCdnPortsDiagnosis(makeCallbackTransport(ctx), deps);
  });
}
