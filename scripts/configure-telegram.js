const fs = require('node:fs');
const path = require('node:path');
const env = path.join(__dirname, '..', '.env');
if (fs.existsSync(env)) process.loadEnvFile(env);
async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const url = new URL(process.env.APP_ORIGIN);
  if (!token || url.protocol !== 'https:') throw Error();
  const response = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ menu_button: { type: 'web_app', text: 'Open mailandrea', web_app: { url: url.origin } } }),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw Error();
  console.log('Bot menu configured: Open mailandrea. Set the same URL as the Main Mini App in BotFather.');
}
main().catch(() => { console.error('Could not configure Telegram. Verify TELEGRAM_BOT_TOKEN, HTTPS APP_ORIGIN and network access.'); process.exitCode = 1; });
