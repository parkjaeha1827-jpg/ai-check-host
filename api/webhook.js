import { createTelegramClient } from '../lib/telegramApi.js';
import { handleTelegramUpdate } from '../lib/botHandler.js';

/**
 * Vercel Serverless Function for Telegram Webhook.
 * Deploy to Vercel and set your Telegram webhook to:
 *   https://<your-vercel-app>.vercel.app/api/webhook
 */
export default async function handler(req, res) {
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      service: 'Moon Network & DNS Diagnostic Telegram Bot',
      endpoint: '/api/webhook',
    });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    console.error('Missing TELEGRAM_BOT_TOKEN environment variable');
    return res.status(500).json({ ok: false, error: 'Server misconfigured' });
  }

  // Optional Telegram Webhook Secret verification
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (expectedSecret) {
    const incomingSecret = req.headers['x-telegram-bot-api-secret-token'];
    if (incomingSecret !== expectedSecret) {
      return res.status(401).json({ ok: false, error: 'Unauthorized webhook secret' });
    }
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const telegram = createTelegramClient(botToken);
    await handleTelegramUpdate(update, telegram);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Webhook processing error:', err);
    // Return 200 after logging so Telegram does not infinitely retry malformed updates
    return res.status(200).json({ ok: false, error: 'Handled error' });
  }
}
