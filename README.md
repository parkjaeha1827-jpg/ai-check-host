# 🛠️ Moon Network & DNS Diagnostic Telegram Bot (Vercel)

Telegram Bot សម្រាប់ការងារគ្រប់គ្រងបណ្តាញ ត្រួតពិនិត្យស្ថានភាពគេហទំព័រ ស្វែងរក Subdomain (Certificate Transparency) និងវាស់ល្បឿន Cloudflare Anycast IP/Port ដោយរចនាឡើងសម្រាប់ដំណើរការលើ **Vercel Serverless Functions** ដោយមិនចាំបាច់ដំឡើង Dependencies ច្រើន (Zero-dependency Node.js 18+) ព្រមទាំងមាន **Adapters** រួចជាស្រេចសម្រាប់ **Telegraf**, **grammY**, និង **node-telegram-bot-api**។

---

## ✨ មុខងារសំខាន់ៗ

1. **Command `/findhost` & Inline Keyboard**
   - បង្ហាញប៊ូតុងជ្រើសរើស ៤៖
     - `🟢 ពិនិត្យ smart.com.kh` (`diag_smart`)
     - `🔴 ពិនិត្យ metfone.com.kh` (`diag_metfone`)
     - `🟠 ពិនិត្យ cellcard.com.kh` (`diag_cellcard`)
     - `🌐 វាស់ល្បឿន Cloudflare IP & Port` (`diag_cdn_ports`)
   - គាំទ្រ `/findhost <domain>` សម្រាប់ពិនិត្យ Domain ណាមួយតាមចិត្ត (ឧ. `/findhost google.com`)។
2. **Subdomain Discovery & HTTP Server Header Check**
   - ទាញយក Subdomain ពី `https://crt.sh/?q=%.<domain>&output=json` បូករួម Subdomain ស្តង់ដារ (`portal`, `api`, `app`, `m`, `vas`, `elearning`, `speedtest`)។
   - តេស្ត HTTP Request ព្រមគ្នាចំនួន **២៥ Subdomain** ជាមួយ `AbortController` timeout **2000ms** (`redirect: 'manual'`)។
   - បង្ហាញតែ Host ដែលឆ្លើយតប HTTP Status **200, 301, 302, 403** ជាមួយ **Server Header** និង **Latency (ms)**។
3. **Cloudflare Anycast IP & Port TCP/TLS Latency Checker**
   - ប្រើ Node.js `net` (HTTP Ports: `80, 8080, 8880, 2052, 2082, 2086, 2095`) និង `tls` (HTTPS/TLS Ports: `443, 8443, 2053, 2083, 2087, 2096`) ជាមួយ timeout **1500ms**។
   - តេស្ត Cloudflare Public Anycast IPs (`104.16.x.x`, `104.17.x.x`, `104.18.x.x`, `172.67.x.x`, `104.21.x.x`) និងបង្ហាញបញ្ជីដែលមាន Latency **< 150ms**។
4. **Tap-to-Copy HTML Format**
   - រាល់ឈ្មោះ Host, IP និង Port ប្រើ `<code>...</code>` ដើម្បីចុច Copy ភ្លាមៗ ហើយបែងចែកក្រុម **☁️ Cloudflare CDN** និង **🖥️ Direct Server / Other** យ៉ាងច្បាស់លាស់។

---

## 📁 រចនាសម្ព័ន្ធគម្រោង

```text
Moon/
├── api/
│   └── webhook.js              # Vercel Serverless Webhook (Raw Telegram API - Ready to deploy)
├── lib/
│   ├── config.js               # ការកំណត់ Targets, Ports, IPs, និង Timeouts
│   ├── networkDiag.js          # ម៉ាស៊ីនទាញ Subdomain (crt.sh), HTTP Check, និង TCP/TLS Probe
│   ├── formatter.js            # ទម្រង់សារ HTML Tap-to-Copy និង Inline Keyboard
│   ├── telegramApi.js          # Zero-dependency Telegram Bot API Client
│   └── botHandler.js           # មុខងារគ្រប់គ្រង Commands និង Callback Queries
├── adapters/
│   ├── telegraf.js             # Adapter សម្រាប់ Telegraf
│   ├── grammy.js               # Adapter សម្រាប់ grammY
│   └── nodeTelegramBotApi.js   # Adapter សម្រាប់ node-telegram-bot-api
├── scripts/
│   └── setupWebhook.js         # ស្គ្រីបចុះឈ្មោះ Webhook និង Command Menu
├── test/
│   └── networkDiag.test.js     # Automated Unit Tests
├── vercel.json
├── package.json
└── .env.example
```

---

## 🚀 របៀបភ្ជាប់ Telegram Bot និង Deploy លើ Vercel

### ជំហានទី ១៖ បង្កើត Telegram Bot
1. បើក Telegram ហើយផ្ញើសារទៅ `@BotFather`។
2. វាយ `/newbot` រួចដាក់ឈ្មោះ និង Username ឱ្យ Bot របស់អ្នក។
3. ចម្លង **Bot Token** ដែលទទួលបាន។

### ជំហានទី ២៖ Deploy ទៅ Vercel
1. រុញ (Push) គម្រោងនេះទៅ GitHub ឬប្រើ Vercel CLI (`vercel --prod`)។
2. នៅក្នុង **Vercel Dashboard → Project Settings → Environment Variables** បន្ថែម៖
   - `TELEGRAM_BOT_TOKEN` = Token ពី `@BotFather`
   - `TELEGRAM_WEBHOOK_SECRET` = *(ស្រេចចិត្ត)* ពាក្យសម្ងាត់ចៃដន្យសម្រាប់សុវត្ថិភាព Webhook

### ជំហានទី ៣៖ ភ្ជាប់ Webhook ទៅ Telegram
ដំណើរការពាក្យបញ្ជាខាងក្រោមក្នុង PowerShell (ជំនួស `<TOKEN>` និង `<YOUR-APP>`)៖

```powershell
$env:TELEGRAM_BOT_TOKEN="<TOKEN>"
$env:WEBHOOK_URL="https://<YOUR-APP>.vercel.app/api/webhook"
# ស្រេចចិត្ត បើអ្នកបានកំណត់ TELEGRAM_WEBHOOK_SECRET លើ Vercel៖
# $env:TELEGRAM_WEBHOOK_SECRET="your_random_secret"
npm run setup-webhook
```

---

## 🔌 របៀបប្រើ Adapters (សម្រាប់ Telegraf / grammY / node-telegram-bot-api)

បើអ្នកចង់ភ្ជាប់មុខងារ `/findhost` ចូលក្នុង Bot ដែលប្រើ Library ផ្សេងៗ៖

- **Telegraf** (`adapters/telegraf.js`):
  ```js
  import { registerFindHostTelegraf } from './adapters/telegraf.js';
  registerFindHostTelegraf(bot);
  ```
- **grammY** (`adapters/grammy.js`):
  ```js
  import { registerFindHostGrammy } from './adapters/grammy.js';
  registerFindHostGrammy(bot);
  ```
- **node-telegram-bot-api** (`adapters/nodeTelegramBotApi.js`):
  ```js
  import { registerFindHostNodeTelegram } from './adapters/nodeTelegramBotApi.js';
  registerFindHostNodeTelegram(bot);
  ```

---

## 🧪 ការតេស្ត (Run Tests)

```powershell
npm test
```
