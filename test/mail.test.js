const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMail } = require('../mail');
const { createApp } = require('../server');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-mail-'));
  const dataDir = path.join(root, 'data', 'runs');
  const runs = new Map();
  for (const [id, overrides, status] of [
    ['good', {}, 'registered'], ['failed', { status: 'failed' }, 'registered'],
    ['inspect', { inspect: true }, 'registered'], ['pending', {}, 'pending'],
    ['owned', { emailbotOwner: '2' }, 'registered'], ['wrong', {}, 'registered'],
  ]) {
    const dir = path.join(dataDir, id); fs.mkdirSync(dir, { recursive: true });
    const run = { id, flowId: 'inbox', status: 'succeeded', startedAt: '2026-12-23T00:00:00Z', variables: { INBOX_USERNAME: id }, ...overrides };
    runs.set(id, run);
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run));
    fs.writeFileSync(path.join(dir, 'inbox-credentials.json'), JSON.stringify({ email: `${id === 'wrong' ? 'other' : id}@inbox.eu`, password: 'website-secret', status }));
  }
  fs.mkdirSync(path.join(root, 'flows')); fs.writeFileSync(path.join(root, 'flows', 'registry.json'), '[]');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, dataDir, runs };
}

test('Postroom account source includes only confirmed successful workspace mailboxes without credentials', async t => {
  const options = fixture(t), mail = createMail(options);
  const accounts = mail.accounts();
  assert.deepEqual(accounts.map(account => account.id), ['good']);
  assert.equal(accounts[0].connected, false);
  assert.ok(!JSON.stringify(accounts).includes('website-secret'));
  await assert.rejects(mail.handle('failed', 'messages'), { status: 404 });
  await assert.rejects(mail.handle('good', 'messages'), { status: 409 });
  const app = createApp({ root: options.root });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.stop());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const response = await fetch(`${base}/api/mail/accounts`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), accounts);
  assert.equal((await fetch(`${base}/api/mail/accounts`, { headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await fetch(`${base}/api/mail/accounts/owned/messages`)).status, 404);
});

test('mail connector encrypts client passwords and reads paginated MIME messages without changing read state', async t => {
  const options = fixture(t);
  let connected = 0;
  const clientFactory = config => {
    assert.equal(config.host, 'mail.inbox.eu'); assert.equal(config.secure, true); assert.equal(config.logger, false);
    assert.equal(config.auth.pass, 'special-client-secret');
    return {
      on() {}, close() {}, async connect() { connected++; },
      mailbox: { exists: 26, uidValidity: 7n },
      async mailboxOpen(name, opts) { assert.equal(name, 'INBOX'); assert.equal(opts.readOnly, true); },
      async *fetch(range) { assert.equal(range, '2:26'); yield { uid: 26, envelope: { subject: 'Hello', from: [{ address: 'sender@example.com' }] }, flags: new Set() }; },
      async fetchOne(uid, query, opts) {
        assert.equal(uid, '26'); assert.equal(opts.uid, true);
        return query.size ? { size: 100 } : { source: Buffer.from('From: sender@example.com\r\nSubject: Hello\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nTest message') };
      },
    };
  };
  const mail = createMail({ ...options, clientFactory });
  await mail.handle('good', 'connect', { password: 'special-client-secret' });
  const stored = fs.readFileSync(path.join(options.dataDir, 'good', 'mail-secret.json'), 'utf8');
  assert.ok(!stored.includes('special-client-secret')); assert.equal(mail.accounts()[0].connected, true);
  const restored = createMail({ ...options, clientFactory });
  const inbox = await restored.handle('good', 'messages', { page: 1 });
  assert.equal(inbox.total, 26); assert.equal(inbox.more, true); assert.equal(inbox.validity, '7');
  assert.equal(inbox.messages[0].read, false);
  const message = await restored.handle('good', 'message', { uid: '26', validity: '7' });
  assert.equal(message.subject, 'Hello'); assert.match(message.text, /Test message/);
  await assert.rejects(restored.handle('good', 'message', { uid: '26', validity: '8' }), { status: 409 });
  assert.ok(connected >= 3);
});

test('mail provider failures do not disclose credentials or save failed connections', async t => {
  const options = fixture(t);
  const mail = createMail({ ...options, clientFactory: () => ({ on() {}, close() {}, async connect() { throw new Error('special-client-secret'); } }) });
  await assert.rejects(mail.handle('good', 'connect', { password: 'special-client-secret' }), error => error.status === 502 && !error.message.includes('special-client-secret'));
  assert.equal(mail.accounts()[0].connected, false);
});

test('Postroom automatically uses extracted mail-client passwords and preserves manual overrides', async t => {
  const options = fixture(t), used = [];
  const file = path.join(options.dataDir, 'good', 'account-variables.json');
  fs.writeFileSync(file, JSON.stringify({ MAIL_CLIENT_PASSWORD: 'extracted-client-secret' }));
  const mail = createMail({ ...options, clientFactory: config => {
    used.push(config.auth.pass);
    return { on() {}, close() {}, async connect() {}, async mailboxOpen() {}, mailbox: { exists: 0, uidValidity: 1n } };
  } });
  assert.equal(mail.accounts()[0].connected, true);
  assert.ok(!JSON.stringify(mail.accounts()).includes('extracted-client-secret'));
  await mail.handle('good', 'messages');
  assert.deepEqual(used, ['extracted-client-secret']);
  await mail.handle('good', 'connect', { password: 'manual-client-secret' });
  await mail.handle('good', 'messages');
  assert.equal(used.at(-1), 'manual-client-secret');
  fs.writeFileSync(path.join(options.dataDir, 'failed', 'account-variables.json'), JSON.stringify({ MAIL_CLIENT_PASSWORD: 'failed-secret' }));
  await assert.rejects(mail.handle('failed', 'messages'), { status: 404 });
  assert.equal(used.includes('website-secret'), false);
});

test('invalid extracted mail passwords do not mark mailboxes connected', async t => {
  const options = fixture(t), mail = createMail(options);
  const file = path.join(options.dataDir, 'good', 'account-variables.json');
  for (const value of ['', '  ', 123, 'x'.repeat(1025)]) {
    fs.writeFileSync(file, JSON.stringify({ MAIL_CLIENT_PASSWORD: value }));
    assert.equal(mail.accounts()[0].connected, false);
    await assert.rejects(mail.handle('good', 'messages'), { status: 409 });
  }
});

test('mail notifications use UID cursors without announcing existing or reset mailboxes', async t => {
  const options = fixture(t);
  fs.writeFileSync(path.join(options.dataDir, 'good', 'account-variables.json'), JSON.stringify({ MAIL_CLIENT_PASSWORD: 'client-secret' }));
  const mail = createMail({ ...options, clientFactory: () => ({
    on() {}, close() {}, async connect() {}, async mailboxOpen(name, options) { assert.equal(options.readOnly, true); },
    mailbox: { uidValidity: 9n, uidNext: 12 },
    async *fetch(range, query, options) { assert.equal(range, '11:11'); assert.equal(options.uid, true); yield { uid: 11, envelope: { subject: 'New message' } }; },
  }) });
  assert.deepEqual(await mail.handle('good', 'updates'), { cursor: { validity: '9', uid: 11 }, messages: [] });
  const update = await mail.handle('good', 'updates', { cursor: { validity: '9', uid: 10 } });
  assert.equal(update.messages[0].uid, 11);
  assert.equal((await mail.handle('good', 'updates', { cursor: { validity: '8', uid: 10 } })).messages.length, 0);
});
