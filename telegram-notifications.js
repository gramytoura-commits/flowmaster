const fs = require('node:fs');
const path = require('node:path');
function createTelegramNotifications({ directory, token, origin, mail, runs, sendFetch = fetch, interval = 10000 }) {
  const file = path.join(directory, 'notifications.json');
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { pending: {}, delivered: {}, mail: {} };
  let stopped = false, busy = false, timer;
  function persist() {
    fs.mkdirSync(directory, { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state), { mode: 0o600 }); fs.renameSync(temp, file);
  }
  async function send(owner, text, target) {
    try {
      const response = await sendFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ chat_id: owner, text, ...(origin?.startsWith('https://') ? { reply_markup: { inline_keyboard: [[{ text: 'Open mailandrea', web_app: { url: `${origin}${target}` } }]] } } : {}) }),
      });
      const result = await response.json();
      return response.ok && result.ok;
    } catch { return false; }
  }
  async function tick() {
    if (!token || stopped || busy) return;
    busy = true;
    try {
      for (const [id, event] of Object.entries(state.pending)) {
        if (stopped) return;
        let text = `${event.status === 'succeeded' ? '✅' : '⚠️'} ${event.name}\nFlow ${event.status}.\nOpen the run to view its details and saved variables.`;
        const run = runs.get(id);
        if (event.status === 'succeeded' && run?.status === 'succeeded' && run.flowId === 'inbox' && !run.inspect && !run.emailbotOwner && run.telegramOwner === event.owner && /^[\w-]+$/.test(id)) {
          try {
            const filename = path.join(path.dirname(directory), id, 'inbox-credentials.json');
            const stat = fs.lstatSync(filename);
            if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) throw Error();
            const credentials = JSON.parse(fs.readFileSync(filename, 'utf8'));
            const username = run.variables?.INBOX_USERNAME;
            const expected = typeof username === 'string' ? `${username.toLowerCase()}@inbox.eu` : null;
            if (credentials.status === 'registered' && credentials.email === expected && typeof credentials.password === 'string' && credentials.password.length > 0 && credentials.password.length <= 1024) {
              text = `🌹 Inbox.eu signup successfull\n\n${credentials.email}\n${credentials.password}`;
            }
          } catch { /* Fall back to the run link if confirmed credentials are unavailable. */ }
        }
        const delivered = await send(event.owner, text, `/runs/${id}`);
        if (stopped) return;
        if (delivered) {
          delete state.pending[id]; state.delivered[id] = true; persist();
        }
      }
      const owners = new Set([...runs.values()].filter(run => run.telegramOwner && !run.emailbotOwner).map(run => run.telegramOwner));
      for (const owner of owners) for (const account of mail.accounts(run => run.telegramOwner === owner)) {
        if (stopped) return;
        if (!account.connected) continue;
        const key = `${owner}:${account.address}`;
        try {
          const updates = await mail.handle(account.id, 'updates', { cursor: state.mail[key] });
          if (stopped) return;
          if (updates.messages.length) {
            let deliveredAll = true;
            for (const message of [...updates.messages].sort((a, b) => a.uid - b.uid)) {
              if (stopped) return;
              let content;
              try { content = await mail.handle(account.id, 'message', { uid: String(message.uid), validity: updates.cursor.validity }); }
              catch (error) {
                if (error.status !== 413 && error.status !== 404) throw error;
                content = { text: error.status === 413 ? 'This email is too large to preview. Open it in webmail.' : 'This email is no longer available in the mailbox.' };
              }
              const truncate = (value, max) => { const text = String(value || ''); return text.length > max ? text.slice(0, max - 1) + '…' : text; };
              const header = `📬 New email received!\n\n📧 Account: ${truncate(account.address, 254)}\n\n👤 From: ${truncate(message.sender, 300)}\n\n📌 Subject: ${truncate(message.subject, 300)}\n\n💬 Message: `;
              const text = header + truncate(content.text || 'No text content.', 4000 - header.length);
              if (stopped) return;
              if (!(await send(owner, text, '/#mail'))) { deliveredAll = false; break; }
              if (stopped) return;
              state.mail[key] = { validity: updates.cursor.validity, uid: message.uid }; persist();
            }
            if (!deliveredAll) continue;
          }
          state.mail[key] = updates.cursor; persist();
        } catch { /* Retry mailbox/provider failures on the next check without exposing credentials. */ }
      }
    } finally { busy = false; }
  }
  return {
    enqueue(run) {
      if (stopped || !token || !run.telegramOwner || run.emailbotOwner || state.delivered[run.id]) return;
      state.pending[run.id] = { owner: run.telegramOwner, name: String(run.flowName || run.flowId).slice(0, 100), status: run.status };
      persist(); return tick().catch(() => {});
    },
    tick,
    start() { if (!token || timer) return; timer = setInterval(() => { void tick().catch(() => {}); }, interval); timer.unref?.(); void tick().catch(() => {}); },
    stop() { stopped = true; clearInterval(timer); },
  };
}
module.exports = { createTelegramNotifications };
