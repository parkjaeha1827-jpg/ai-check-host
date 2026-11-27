import { CALLBACK_CDN_PORTS, PRESET_TARGETS } from '../lib/config.js';
import {
  executeCdnPortsDiagnosis,
  executeDomainDiagnosis,
  parseCommand,
} from '../lib/botHandler.js';
import {
  formatFindHostMenu,
  getFindHostKeyboard,
} from '../lib/formatter.js';

/**
 * Register /findhost and diagnostic callbacks on a Telegraf bot instance.
 *
 * Example:
 *   import { Telegraf } from 'telegraf';
 *   import { registerFindHostTelegraf } from './adapters/telegraf.js';
 *   const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
 *   registerFindHostTelegraf(bot);
 */
export function registerFindHostTelegraf(bot, deps = {}) {
  bot.command('findhost', async (ctx) => {
    const parsed = parseCommand(ctx.message?.text || '');
    const domainArg = parsed?.args || '';

    if (!domainArg) {
      await ctx.reply(formatFindHostMenu(), {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: getFindHostKeyboard(),
      });
      return;
    }

    const transport = {
      async replyHtml(html, replyMarkup) {
        await ctx.reply(html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      },
      async sendOrUpdateStatus(html) {
        const sent = await ctx.reply(html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
        return sent?.message_id ?? null;
      },
      async finalizeStatus(messageId, html, replyMarkup) {
        if (messageId) {
          await ctx.telegram.editMessageText(ctx.chat.id, messageId, undefined, html, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
        } else {
          await ctx.reply(html, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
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
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      },
      async sendOrUpdateStatus(html) {
        if (msgId) {
          try {
            await ctx.editMessageText(html, {
              parse_mode: 'HTML',
              disable_web_page_preview: true,
            });
            return msgId;
          } catch {
            // Fall back to sending a new message
          }
        }
        const sent = await ctx.reply(html, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
        return sent?.message_id ?? null;
      },
      async finalizeStatus(targetMessageId, html, replyMarkup) {
        if (targetMessageId && chatId) {
          await ctx.telegram.editMessageText(chatId, targetMessageId, undefined, html, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
        } else {
          await ctx.reply(html, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: replyMarkup,
          });
        }
      },
    };
  };

  bot.action('diag_menu', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await ctx.editMessageText(formatFindHostMenu(), {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: getFindHostKeyboard(),
    });
  });

  for (const [callbackKey, target] of Object.entries(PRESET_TARGETS)) {
    bot.action(callbackKey, async (ctx) => {
      await ctx.answerCbQuery().catch(() => {});
      await executeDomainDiagnosis(target.domain, makeCallbackTransport(ctx), {
        ...deps,
        retryCallbackData: callbackKey,
      });
    });
  }

  bot.action(CALLBACK_CDN_PORTS, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await executeCdnPortsDiagnosis(makeCallbackTransport(ctx), deps);
  });
}
