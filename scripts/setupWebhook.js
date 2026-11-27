import { createTelegramClient } from '../lib/telegramApi.js';

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const webhookUrl = process.env.WEBHOOK_URL;
const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!botToken || !webhookUrl) {
  console.error('Usage:');
  console.error('  TELEGRAM_BOT_TOKEN=<token> WEBHOOK_URL=https://<app>.vercel.app/api/webhook npm run setup-webhook');
  process.exit(1);
}

const telegram = createTelegramClient(botToken);

async function main() {
  const webhookParams = secretToken ? { secret_token: secretToken } : {};
  await telegram.setWebhook(webhookUrl, webhookParams);
  console.log(`Webhook set successfully: ${webhookUrl}`);

  await telegram.setMyCommands([
    { command: 'findhost', description: 'ពិនិត្យ Domain, Subdomain & វាស់ល្បឿន Cloudflare IP/Port' },
    { command: 'help', description: 'បង្ហាញសេចក្តីណែនាំការប្រើប្រាស់' },
  ]);
  console.log('Bot commands registered successfully (/findhost, /help)');
}

main().catch((err) => {
  console.error('Failed to configure webhook:', err.message);
  process.exit(1);
});
