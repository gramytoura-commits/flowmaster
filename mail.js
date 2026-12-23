// Postroom connected-mailbox behavior adapted for mailandrea's run-backed accounts.
// Read-only INBOX access; credentials and raw provider errors stay on the server.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function createMail({ dataDir, runs, clientFactory = options => new ImapFlow(options) }) {
  const keyPath = path.join(dataDir, '.settings', 'mail.key');
  function result(run) {
    if (!run || run.status !== 'succeeded' || run.inspect || run.emailbotOwner || run.flowId !== 'inbox') return null;
    try {
      const file = path.join(dataDir, run.id, 'inbox-credentials.json');
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) return null;
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      return value.status === 'registered' && typeof run.variables?.INBOX_USERNAME === 'string' && value.email === `${run.variables.INBOX_USERNAME.toLowerCase()}@inbox.eu` ? value : null;
    } catch { return null; }
  }
  const secretPath = id => path.join(dataDir, id, 'mail-secret.json');
  function extractedPassword(id) {
    try {
      const file = path.join(dataDir, id, 'account-variables.json');
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262144) return null;
      const value = JSON.parse(fs.readFileSync(file, 'utf8'))?.MAIL_CLIENT_PASSWORD;
      return typeof value === 'string' && value.trim() && value.length <= 1024 ? value : null;
    } catch { return null; }
  }
  function key(create = false) {
    if (create && !fs.existsSync(keyPath)) {
      fs.mkdirSync(path.dirname(keyPath), { recursive: true });
      fs.writeFileSync(keyPath, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
    }
    return fs.readFileSync(keyPath);
  }
  function password(id, account) {
    if (!fs.existsSync(secretPath(id))) return extractedPassword(id) || account.imapPassword || null;
    const value = JSON.parse(fs.readFileSync(secretPath(id), 'utf8'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(value.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString();
  }
  function save(id, password) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(true), iv);
    const data = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    const file = secretPath(id), temporary = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  let active = 0;
  async function session(address, password, action) {
    if (active >= 3) throw fail('Mail is busy. Try again shortly.', 429);
    active++;
    let client, timeout;
    try {
      client = clientFactory({ host: 'mail.inbox.eu', port: 993, secure: true, auth: { user: address, pass: password }, logger: false, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000, disableAutoIdle: true });
      client.on('error', () => {});
      return await Promise.race([(async () => {
        await client.connect();
        await client.mailboxOpen('INBOX', { readOnly: true });
        return await action(client);
      })(), new Promise((_, reject) => { timeout = setTimeout(() => { client.close(); reject(fail('Mailbox connection timed out.', 504)); }, 30000); })]);
    } catch (error) {
      if (error.status) throw error;
      throw fail('Cannot read this mailbox. Check IMAP access and the special mail-client password.', 502);
    } finally { clearTimeout(timeout); client?.close(); active--; }
  }
  return {
    accounts(allowed = () => true) {
      const seen = new Set();
      return [...runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).flatMap(run => {
        if (!allowed(run)) return [];
        const account = result(run);
        if (!account || seen.has(account.email)) return [];
        seen.add(account.email);
        return [{ id: run.id, address: account.email, provider: 'inbox.eu', createdAt: run.startedAt, connected: fs.existsSync(secretPath(run.id)) || !!extractedPassword(run.id) || !!account.imapPassword }];
      });
    },
    async handle(id, operation, input = {}) {
      const account = result(runs.get(id));
      if (!account) throw fail('Mailbox not found.', 404);
      if (operation === 'connect') {
        if (typeof input.password !== 'string' || !input.password || input.password.length > 1024) throw fail('Enter the special mail-client password.');
        await session(account.email, input.password, async () => {});
        save(id, input.password);
        return { connected: true };
      }
      let secret;
      try { secret = password(id, account); } catch { throw fail('Reconnect this mailbox to restore access.', 409); }
      if (!secret) throw fail('Connect this account using its special mail-client password.', 409);
      return session(account.email, secret, async client => {
        if (operation === 'updates') {
          const validity = String(client.mailbox.uidValidity);
          const end = Math.max(0, Number(client.mailbox.uidNext || 1) - 1);
          if (!input.cursor || input.cursor.validity !== validity) return { cursor: { validity, uid: end }, messages: [] };
          const start = input.cursor.uid + 1, messages = [];
          if (start <= end) for await (const message of client.fetch(`${start}:${end}`, { uid: true, envelope: true }, { uid: true })) {
            if (message.uid < start) continue;
            messages.push({ uid: message.uid, subject: message.envelope?.subject || '(No subject)', sender: message.envelope?.from?.map(from => from.address || from.name || '').join(', ') || 'Unknown sender' });
            if (messages.length >= 20) break;
          }
          return { cursor: { validity, uid: messages.length >= 20 ? Math.max(...messages.map(message => message.uid)) : end }, messages };
        }
        if (operation === 'messages') {
          const page = Number(input.page || 1);
          if (!Number.isSafeInteger(page) || page < 1) throw fail('Invalid page.');
          const total = client.mailbox.exists, end = total - (page - 1) * 25, start = Math.max(1, end - 24);
          const messages = [];
          if (end > 0) for await (const message of client.fetch(`${start}:${end}`, { uid: true, envelope: true, flags: true })) {
            messages.push({ id: String(message.uid), subject: message.envelope?.subject || '(No subject)', sender: message.envelope?.from?.map(from => from.address || from.name || '').join(', ') || 'Unknown sender', date: message.envelope?.date || null, read: message.flags.has('\\Seen') });
          }
          return { messages: messages.reverse(), page, more: start > 1, total, validity: String(client.mailbox.uidValidity) };
        }
        if (!/^\d+$/.test(input.uid || '') || input.validity !== String(client.mailbox.uidValidity)) throw fail('Mailbox changed. Refresh the inbox.', 409);
        const info = await client.fetchOne(input.uid, { size: true }, { uid: true });
        if (!info) throw fail('Message not found.', 404);
        if (info.size > 20 * 1024 * 1024) throw fail('Message exceeds 20 MB. Open it in webmail.', 413);
        const message = await client.fetchOne(input.uid, { source: true }, { uid: true });
        if (!message?.source) throw fail('Message not found.', 404);
        const parsed = await simpleParser(message.source, { skipHtmlToText: false, skipTextToHtml: true });
        return { subject: parsed.subject || '(No subject)', sender: parsed.from?.text || '', date: parsed.date || null, text: parsed.text || 'No text content.', attachments: (parsed.attachments || []).map(item => ({ filename: item.filename || 'Attachment', size: item.size })) };
      });
    },
  };
}
module.exports = { createMail };
