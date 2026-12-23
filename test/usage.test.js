const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
const { createBrowserlessUsage, combineUsage } = require('../browserless-usage');

const balance = { data: { accountSummary: { accountId: 'account-fixture', plan: 'Free', currentPeriodEnd: 1800000000, cloudUnits: { unitsLeft: 750, used: 250, available: 1000 } } } };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('usage API reads account billing with the saved token, caches and requires admin access', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-usage-'));
  const secret = 'browserless-test-secret-12345678';
  const adminToken = 'admin-access-fixture-with-32-characters';
  let calls = 0;
  const app = createApp({ root, adminToken, usageFetch: async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.browserless.io/graphql');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(!url.includes(secret));
    assert.equal(JSON.parse(options.body).variables.apiToken, secret);
    return response(balance);
  } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}/api/admin/browserless`;
  const headers = { 'X-Admin-Key': adminToken, 'Content-Type': 'application/json' };
  const created = await fetch(base, { method: 'POST', headers, body: JSON.stringify({ token: secret }) }).then(r => r.json());
  const id = created.keys[0].id;
  assert.equal((await fetch(`${base}/${id}/usage`)).status, 401);
  assert.equal(calls, 0);
  const first = await fetch(`${base}/${id}/usage`, { headers });
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const usage = await first.json();
  assert.equal(usage.status, 'ok');
  assert.equal(usage.scope, 'account');
  assert.equal(usage.remaining, 750);
  assert.equal(usage.used, 250);
  assert.equal(usage.allowance, 1000);
  assert.equal(usage.periodEnd, new Date(1800000000 * 1000).toISOString());
  assert.ok(!JSON.stringify(usage).includes(secret));
  await fetch(`${base}/${id}/usage`, { headers });
  assert.equal(calls, 1);
  const combined = await fetch(`${base}/usage`, { headers }).then(r => r.json());
  assert.equal(combined.remaining, 750);
  assert.equal(combined.accountCount, 1);
  assert.equal(calls, 1);
  await fetch(`${base}/${id}`, { method: 'DELETE', headers });
  assert.equal((await fetch(`${base}/${id}/usage`, { headers })).status, 404);
  assert.equal(calls, 1);
});

test('combined units deduplicate accounts, prefer fresh readings and sum distinct accounts', () => {
  const reading = { status: 'ok', accountRef: 'account-a', remaining: 750, used: 250, allowance: 1000, checkedAt: '2026-12-22T10:00:00Z' };
  const combined = combineUsage([
    reading,
    { ...reading, remaining: 700, used: 300, checkedAt: '2026-12-22T11:00:00Z' },
    { ...reading, accountRef: 'account-b', remaining: 900, used: 100 },
  ]);
  assert.equal(combined.status, 'ok');
  assert.equal(combined.keyCount, 3);
  assert.equal(combined.accountCount, 2);
  assert.equal(combined.remaining, 1600);
  assert.equal(combined.used, 400);
  assert.equal(combined.allowance, 2000);
  const partial = combineUsage([reading, { status: 'unavailable' }, { ...reading, accountRef: null }]);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.remaining, 750);
  assert.equal(partial.unavailableKeys, 2);
  const unknown = combineUsage([{ ...reading, remaining: null }]);
  assert.equal(unknown.remaining, null);
  assert.equal(unknown.status, 'partial');
  assert.equal(combineUsage([]).status, 'empty');
  assert.equal(combineUsage([{ status: 'unavailable' }]).remaining, null);
});

test('usage distinguishes exhausted, unknown and non-unit accounts without inventing balances', async () => {
  const variants = [
    { unitsLeft: 0, used: 1000, available: 1000 },
    { unitsLeft: null, used: null, available: null },
    { unitsLeft: '750', used: -Infinity, available: null },
    null,
  ];
  for (const [index, cloudUnits] of variants.entries()) {
    const service = createBrowserlessUsage(async () => response({ data: { accountSummary: { cloudUnits } } }));
    const usage = await service.get(String(index), 'token');
    if (index === 0) assert.equal(usage.remaining, 0);
    else if (index === 3) assert.equal(usage.status, 'not_metered');
    else { assert.equal(usage.remaining, null); assert.equal(usage.used, null); }
  }
});

test('provider errors are safe, transient failures are cached and concurrent refreshes deduplicate', async () => {
  const secret = 'should-never-appear-in-the-response';
  let calls = 0;
  const service = createBrowserlessUsage(async () => {
    calls++;
    return response({ errors: [{ message: `Invalid token ${secret}` }] });
  });
  const results = await Promise.all([service.get('a', secret), service.get('a', secret)]);
  assert.equal(calls, 1);
  assert.equal(results[0].status, 'unavailable');
  assert.ok(!JSON.stringify(results).includes(secret));
  await service.get('a', secret);
  assert.equal(calls, 1);
  for (const status of [401, 403, 429, 503]) {
    const failed = createBrowserlessUsage(async () => response({ error: secret }, status));
    const result = await failed.get('a', secret);
    assert.equal(result.status, 'unavailable');
    assert.ok(!JSON.stringify(result).includes(secret));
    assert.equal(result.remaining, undefined);
  }
  const timeout = createBrowserlessUsage(async () => { throw new Error(secret); });
  assert.ok(!JSON.stringify(await timeout.get('a', secret)).includes(secret));
});
