const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

test('workspace details expose only confirmed successful workspace credentials, never list passwords', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-details-'));
  fs.mkdirSync(path.join(root, 'flows'));
  fs.writeFileSync(path.join(root, 'flows', 'registry.json'), '[]');
  const variants = { success: {}, failed: { status: 'failed' }, inspect: { inspect: true }, owned: { emailbotOwner: '2' }, pending: {}, missing: {} };
  for (const [id, overrides] of Object.entries(variants)) {
    const dir = path.join(root, 'data', 'runs', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ id, flowId: 'inbox', status: 'succeeded', startedAt: new Date().toISOString(), variables: { INBOX_USERNAME: 'fixture' }, ...overrides }));
    if (id !== 'missing') fs.writeFileSync(path.join(dir, 'account-variables.json'), JSON.stringify({ ACCOUNT_ID: 'private-extracted-value' }));
    if (id !== 'missing') fs.writeFileSync(path.join(dir, 'inbox-credentials.json'), JSON.stringify({ email: 'fixture@inbox.eu', password: 'fixture-password', status: id === 'pending' ? 'pending' : 'registered' }));
  }
  const app = createApp({ root });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const response = await fetch(`${base}/api/runs/success/credentials`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const credentials = await response.json();
  assert.equal(credentials.email, 'fixture@inbox.eu');
  assert.equal(credentials.password, 'fixture-password');
  for (const id of ['failed', 'inspect', 'pending', 'missing', 'owned']) {
    const denied = await fetch(`${base}/api/runs/${id}/credentials`);
    assert.ok([404, 409].includes(denied.status));
    assert.ok(!(await denied.text()).includes('fixture-password'));
  }
  assert.equal((await fetch(`${base}/api/runs/success/credentials`, { headers: { Origin: 'https://other.example' } })).status, 403);
  assert.ok(!(await fetch(`${base}/api/runs`).then(r => r.text())).includes('fixture-password'));
  const variables = await fetch(`${base}/api/runs/success/account-variables`);
  assert.equal(variables.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await variables.json(), { ACCOUNT_ID: 'private-extracted-value' });
  for (const id of ['failed', 'inspect', 'owned']) {
    const denied = await fetch(`${base}/api/runs/${id}/account-variables`);
    assert.ok([404, 409].includes(denied.status));
    assert.ok(!(await denied.text()).includes('private-extracted-value'));
  }
  assert.deepEqual(await fetch(`${base}/api/runs/missing/account-variables`).then(r => r.json()), {});
  assert.ok(!(await fetch(`${base}/api/runs`).then(r => r.text())).includes('private-extracted-value'));
});
