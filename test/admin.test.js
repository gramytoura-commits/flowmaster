const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

const adminToken = 'admin-fixture-access-key-32-characters-long';
const integrationKey = 'integration-fixture-key-32-characters-long';
const tokenA = 'browserless-fixture-token-alpha-1234';
const tokenB = 'browserless-fixture-token-beta-5678';

async function start(options) {
  const app = createApp(options);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const admin = (suffix = '', method = 'GET', body, headers = {}) => fetch(`${base}/api/admin/browserless${suffix}`, {
    method, headers: { 'X-Admin-Key': adminToken, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { app, base, admin };
}

test('admin keys are authenticated, encrypted, masked, switchable and persisted', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-admin-'));
  fs.mkdirSync(path.join(root, 'flows'));
  fs.writeFileSync(path.join(root, 'flows', 'registry.json'), '[]');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { root, adminToken, integrationKey, appOrigin: 'https://mail.example', browserlessToken: 'environment-fixture-token' };
  let { app, base, admin } = await start(options);
  t.after(() => app.stop());
  assert.equal((await fetch(`${base}/api/admin/browserless`)).status, 401);
  assert.equal((await fetch(`${base}/api/admin/browsers`)).status, 401);
  assert.equal((await fetch(`${base}/api/admin/browsers/preview/missing`, { method: 'DELETE' })).status, 401);
  const browsers = await fetch(`${base}/api/admin/browsers`, { headers: { 'X-Admin-Key': adminToken } });
  assert.equal(browsers.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await browsers.json(), []);
  assert.equal((await fetch(`${base}/api/admin/browsers/preview/missing`, { method: 'DELETE', headers: { 'X-Admin-Key': adminToken } })).status, 200);
  assert.equal((await admin('', 'GET', undefined, { 'X-Admin-Key': 'wrong' })).status, 401);
  assert.equal((await admin('', 'POST', { label: 'No', token: tokenA }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await admin('', 'GET', undefined, { 'X-Emailbot-Key': integrationKey, 'X-Emailbot-Owner': '123' })).status, 403);
  assert.equal((await admin('', 'POST', { label: 'Bad', token: 'short' })).status, 400);
  assert.equal((await admin('', 'POST', null)).status, 400);
  assert.equal((await admin('', 'POST', { label: 'x'.repeat(5000), token: tokenA })).status, 413);
  // Switching to the environment before adding a key must not break encryption setup.
  assert.equal((await admin('/environment', 'POST')).status, 200);
  const response = await admin('', 'POST', { token: tokenA });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const state = await response.json();
  assert.equal(state.keys[0].lastFour, '1234');
  assert.equal(state.keys[0].label, 'Browserless 1');
  assert.equal(state.activeId, state.keys[0].id);
  assert.ok(!JSON.stringify(state).includes(tokenA));
  assert.equal(state.keys[0].encrypted, undefined);
  const file = path.join(root, 'data', 'runs', '.settings', 'browserless.json');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(tokenA));
  assert.equal((await admin('', 'POST', { label: 'Duplicate', token: tokenA })).status, 409);
  const second = await admin('', 'POST', { token: tokenB }).then(r => r.json());
  assert.equal(second.keys[1].label, 'Browserless 2');
  const secondId = second.keys[1].id;
  assert.equal(second.activeId, state.activeId);
  await admin(`/${secondId}/activate`, 'POST');
  app.stop();
  ({ app, base, admin } = await start(options));
  const restored = await admin().then(r => r.json());
  assert.equal(restored.activeId, secondId);
  assert.equal(restored.keys.length, 2);
  const removed = await admin(`/${secondId}`, 'DELETE').then(r => r.json());
  assert.equal(removed.activeId, null);
  assert.equal(removed.environmentConfigured, true);
  assert.equal(removed.keys.length, 1);
  assert.equal((await admin(`/${secondId}`, 'DELETE')).status, 404);
  const third = await admin('', 'POST', { token: tokenB }).then(r => r.json());
  assert.equal(third.keys[1].label, 'Browserless 3');
  assert.equal((await fetch(`${base}/data/runs/.settings/browserless.json`)).status, 404);
});

test('active saved key reaches flows and split secrets are redacted from persisted logs', async t => {
  const previousAdminToken = process.env.ADMIN_TOKEN;
  process.env.ADMIN_TOKEN = adminToken;
  t.after(() => { if (previousAdminToken === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = previousAdminToken; });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-admin-run-'));
  fs.mkdirSync(path.join(root, 'flows'));
  fs.writeFileSync(path.join(root, 'flows', 'registry.json'), JSON.stringify([{ id: 'fixture', name: 'Fixture', script: 'fixture.js', fields: [] }]));
  fs.writeFileSync(path.join(root, 'flows', 'fixture.js'), `
    const { createHash } = require('node:crypto');
    const token = process.env.BROWSERLESS_TOKEN;
    console.log('hash=' + createHash('sha256').update(token).digest('hex'));
    console.log('admin=' + Boolean(process.env.ADMIN_TOKEN));
    process.stdout.write(token.slice(0, 15));
    setTimeout(() => process.stdout.write(token.slice(15) + '\\n'), 50);
  `);
  const { app, base, admin } = await start({ root, adminToken, browserlessToken: 'fallback-fixture-token' });
  t.after(() => { app.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  await admin('', 'POST', { label: 'Active', token: tokenA });
  const { id } = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flowId: 'fixture', variables: {} }) }).then(r => r.json());
  let run;
  for (let i = 0; i < 100; i++) {
    run = await fetch(`${base}/api/runs/${id}`).then(r => r.json());
    assert.ok(!run.logs.includes(tokenA.slice(0, 15)));
    if (run.status !== 'running') break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(run.status, 'succeeded');
  assert.ok(run.logs.includes(require('node:crypto').createHash('sha256').update(tokenA).digest('hex')));
  assert.match(run.logs, /admin=false/);
  assert.match(run.logs, /\[REDACTED\]/);
  assert.ok(!fs.readFileSync(path.join(root, 'data', 'runs', id, 'run.json'), 'utf8').includes(tokenA));
});

test('hosted admin fails closed without a configured access key, local admin remains usable', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-admin-auth-'));
  const local = await start({ root, appOrigin: '', adminToken: '' });
  const hosted = await start({ root, appOrigin: 'https://mail.example', adminToken: '' });
  t.after(() => { local.app.stop(); hosted.app.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  assert.equal((await fetch(`${local.base}/api/admin/browserless`)).status, 200);
  assert.equal((await fetch(`${hosted.base}/api/admin/browserless`)).status, 401);
});
