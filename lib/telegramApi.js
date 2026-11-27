/**
 * Lightweight, zero-dependency Telegram Bot API client using Node.js native fetch.
 */
export function createTelegramClient(botToken, fetchImpl = fetch) {
  if (!botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is required');
  }

  const baseUrl = `https://api.telegram.org/bot${botToken}`;

  async function callApi(method, payload = {}) {
    const response = await fetchImpl(`${baseUrl}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({ ok: false, description: `HTTP ${response.status}` }));
    if (!response.ok || !data.ok) {
      const error = new Error(`Telegram API ${method} failed: ${data.description || response.status}`);
      error.response = data;
      throw error;
    }
    return data.result;
  }

  return {
    sendMessage(chatId, text, extra = {}) {
      return callApi('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...extra,
      });
    },

    editMessageText(chatId, messageId, text, extra = {}) {
      return callApi('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...extra,
      });
    },

    answerCallbackQuery(callbackQueryId, extra = {}) {
      return callApi('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        ...extra,
      });
    },

    setWebhook(url, extra = {}) {
      return callApi('setWebhook', { url, ...extra });
    },

    setMyCommands(commands) {
      return callApi('setMyCommands', { commands });
    },
  };
}
