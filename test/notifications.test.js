const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTelegramNotifications } = require('../telegram-notifications');

test('Inbox success includes confirmed credentials only for its owner and keeps secrets out of the queue', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-success-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, '.settings'), runDir = path.join(root, 'success'); fs.mkdirSync(runDir);
  const run = { id: 'success', flowId: 'inbox', status: 'succeeded', telegramOwner: '123', variables: { INBOX_USERNAME: 'Alice' } };
  const messages = [];
  fs.writeFileSync(path.join(runDir, 'inbox-credentials.json'), JSON.stringify({ status: 'registered', email: 'alice@inbox.eu', password: 'signup-password' }));
  const worker = createTelegramNotifications({ directory, token: 'fixture', runs: new Map([[run.id, run]]), mail: { accounts: () => [] }, sendFetch: async (_, request) => { messages.push(JSON.parse(request.body)); return { ok: false, json: async () => ({ ok: false }) }; } });
  await worker.enqueue(run);
  assert.equal(messages[0].chat_id, '123');
  assert.equal(messages[0].text, '🌹 Inbox.eu signup successfull\n\nalice@inbox.eu\nsignup-password');
  assert.ok(!fs.readFileSync(path.join(directory, 'notifications.json'), 'utf8').includes('signup-password'));
  run.telegramOwner = '456'; await worker.tick();
  assert.ok(!messages[1].text.includes('signup-password'));
  worker.stop();
});

test('completion alerts are owner-bound, retried and deduplicated across restarts', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-notify-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const messages = []; let delivered = false;
  const options = { directory, token: 'fixture', origin: 'https://app.example', runs: new Map(), mail: { accounts: () => [] }, sendFetch: async (_, request) => {
    messages.push(JSON.parse(request.body)); return { ok: delivered, json: async () => ({ ok: delivered }) };
  } };
  let worker = createTelegramNotifications(options);
  const run = { id: 'run1', telegramOwner: '123', flowName: 'Inbox', status: 'failed', variables: { PASSWORD: 'secret' } };
  await worker.enqueue(run);
  assert.equal(messages[0].chat_id, '123'); assert.match(messages[0].text, /failed/);
  assert.equal(messages[0].reply_markup.inline_keyboard[0][0].web_app.url, 'https://app.example/runs/run1');
  assert.ok(!JSON.stringify(messages).includes('secret'));
  worker.stop(); delivered = true;
  worker = createTelegramNotifications(options); await worker.tick(); worker.stop();
  assert.equal(messages.length, 2);
  worker = createTelegramNotifications(options); await worker.enqueue(run); await worker.tick();
  await worker.enqueue({ ...run, id: 'legacy', telegramOwner: undefined });
  await worker.enqueue({ ...run, id: 'integration', emailbotOwner: '123' });
  assert.equal(messages.length, 2); worker.stop();
});

test('mail notifications baseline existing mail and retry without advancing after failed delivery', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-mail-notify-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const messages = []; let delivered = false;
  const options = { directory, token: 'fixture', runs: new Map([['r', { telegramOwner: '123' }]]), mail: {
    accounts: allowed => { assert.equal(allowed({ telegramOwner: '456' }), false); return [{ id: 'r', address: 'account@inbox.eu', connected: true }]; },
    handle: async (id, operation, { cursor }) => {
      if (operation === 'message') return { text: 'Dobrý den,\n\nděkujeme za Váš zájem.' };
      assert.equal(operation, 'updates');
      return { cursor: { validity: '1', uid: cursor ? 2 : 1 }, messages: cursor?.uid === 1 ? [{ uid: 2, sender: 'sender@example.com', subject: 'New mail' }] : [] };
    },
  }, sendFetch: async (_, request) => { messages.push(JSON.parse(request.body)); return { ok: delivered, json: async () => ({ ok: delivered }) }; } };
  let worker = createTelegramNotifications(options);
  await worker.tick(); assert.equal(messages.length, 0);
  await worker.tick(); assert.equal(messages.length, 1);
  delivered = true; await worker.tick(); assert.equal(messages.length, 2);
  worker.stop(); worker = createTelegramNotifications(options); await worker.tick(); worker.stop();
  assert.equal(messages.length, 2); assert.equal(messages[1].chat_id, '123'); assert.match(messages[1].text, /New mail/);
  assert.equal(messages[1].text, '📬 New email received!\n\n📧 Account: account@inbox.eu\n\n👤 From: sender@example.com\n\n📌 Subject: New mail\n\n💬 Message: Dobrý den,\n\nděkujeme za Váš zájem.');
});

test('individual email previews are bounded and delivery resumes after the last successful message', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-preview-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const sent = []; let fail = true;
  const worker = createTelegramNotifications({ directory, token: 'fixture', runs: new Map([['r', { telegramOwner: '123' }]]), mail: {
    accounts: () => [{ id: 'r', address: 'a@inbox.eu', connected: true }],
    handle: async (id, operation, input) => operation === 'message' ? { text: 'Long message '.repeat(1000) } : { cursor: { validity: '1', uid: input.cursor ? 3 : 1 }, messages: input.cursor ? [2, 3].filter(uid => uid > input.cursor.uid).map(uid => ({ uid, sender: 'sender', subject: `Mail ${uid}` })) : [] },
  }, sendFetch: async (_, request) => { const body = JSON.parse(request.body); sent.push(body.text); const ok = !(fail && body.text.includes('Mail 3')); return { ok, json: async () => ({ ok }) }; } });
  await worker.tick(); await worker.tick(); fail = false; await worker.tick(); worker.stop();
  assert.equal(sent.length, 3); assert.equal(sent.filter(text => text.includes('Mail 2')).length, 1);
  assert.ok(sent.every(text => text.length <= 4000 && text.endsWith('…')));
});
