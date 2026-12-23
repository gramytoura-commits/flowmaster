const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPaygate, verifiesPayment, units, validAddress, MINT } = require('../paygate');
const wallet = '11111111111111111111111111111111';
const signature = '2'.repeat(88);
function solTransaction(invoice) {
  return { blockTime: Math.floor(Date.now() / 1000), transaction: { message: { accountKeys: [invoice.wallet, invoice.reference], instructions: [{ program: 'system', parsed: { type: 'transfer', info: { destination: invoice.wallet, lamports: Number(invoice.units) } } }] } }, meta: { err: null, preBalances: [0, 0], postBalances: [Number(invoice.units), 0] } };
}
function transaction(invoice, amount = '5000000') {
  return { blockTime: Math.floor(Date.now() / 1000), transaction: { message: { accountKeys: [{ pubkey: invoice.reference }] } }, meta: { err: null, preTokenBalances: [], postTokenBalances: [{ owner: wallet, mint: MINT, uiTokenAmount: { decimals: 6, amount } }] } };
}
test('USDC verification rejects wrong mint, receiver, reference, amount, failed and stale transactions', () => {
  const invoice = { wallet, units: '5000000', reference: 'unique-reference', createdAt: Date.now() };
  assert.equal(verifiesPayment(transaction(invoice), invoice), true);
  assert.equal(verifiesPayment(transaction(invoice, '4999999'), invoice), false);
  for (const mutate of [tx => { tx.meta.err = {}; }, tx => { tx.blockTime = 1; }, tx => { tx.transaction.message.accountKeys = []; }, tx => { tx.meta.postTokenBalances[0].mint = wallet; }, tx => { tx.meta.postTokenBalances[0].owner = MINT; }, tx => { tx.meta.preTokenBalances = tx.meta.postTokenBalances; }, tx => { tx.meta.postTokenBalances[0].uiTokenAmount.decimals = 9; }]) {
    const tx = transaction(invoice); mutate(tx); assert.equal(verifiesPayment(tx, invoice), false);
  }
  assert.equal(units('0.000001'), '1'); assert.equal(validAddress(wallet), true);
  assert.equal(validAddress('bad-wallet'), false);
  for (const price of ['0', '-1', '1e6', '0.0000001', 'NaN', 5]) assert.throws(() => units(price));
});
test('paygate keeps invoice terms, grants persistent access only on finalized mainnet payment and prevents reuse', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-paygate-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let tx = null;
  const rpcFetch = async (url, request) => {
    const { method, params } = JSON.parse(request.body);
    let result;
    if (method === 'getGenesisHash') result = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
    if (method === 'getSignaturesForAddress') { assert.equal(params[1].commitment, 'finalized'); result = [{ signature, err: null }]; }
    if (method === 'getTransaction') { assert.equal(params[1].commitment, 'finalized'); result = tx; }
    return { ok: true, json: async () => ({ result }) };
  };
  const gate = createPaygate({ directory, rpcFetch, checkInterval: 0 });
  gate.configure({ enabled: true, wallet, price: '5' });
  assert.equal(gate.status('101').access, false); assert.equal(gate.status('101', true).access, true);
  const invoice = await gate.invoice('101');
  assert.match(invoice.qr, /^data:image\/png;base64,/); assert.ok(invoice.uri.includes(MINT)); assert.ok(validAddress(invoice.reference));
  gate.configure({ enabled: true, wallet, price: '8' });
  assert.equal((await gate.invoice('101')).price, '5');
  assert.equal((await gate.check('101')).access, false);
  tx = transaction(invoice);
  assert.equal((await gate.check('101')).access, true);
  assert.equal(createPaygate({ directory }).status('101').access, true);
  const other = await gate.invoice('202');
  // Even if the same transaction contains two invoice references, it cannot be claimed twice.
  tx.transaction.message.accountKeys.push({ pubkey: other.reference }); tx.meta.postTokenBalances[0].uiTokenAmount.amount = '13000000';
  assert.equal((await gate.check('202', signature)).access, false);
  gate.configure({ enabled: false, wallet, price: '8' }); assert.equal(gate.status('202').access, true);
});

test('SOL quotes convert USD, omit token mint, persist and verify transfers before their deadline', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-sol-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let calls = 0, tx;
  const gate = createPaygate({ directory, checkInterval: 0,
    rateFetch: async () => { calls++; return { ok: true, json: async () => ({ solana: { usd: 200, last_updated_at: Math.floor(Date.now() / 1000) } }) }; },
    rpcFetch: async (_, request) => ({ ok: true, json: async () => ({ result: JSON.parse(request.body).method === 'getGenesisHash' ? '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' : tx }) }),
  });
  gate.configure({ enabled: true, wallet, price: '5' });
  const quote = await gate.invoice('101', 'SOL');
  assert.equal(quote.price, '0.025000000'); assert.equal(quote.currency, 'SOL'); assert.ok(!quote.uri.includes('spl-token'));
  assert.equal((await gate.invoice('101', 'SOL')).id, quote.id); assert.equal(calls, 1);
  const stored = JSON.parse(fs.readFileSync(path.join(directory, 'paygate.json'))).solQuotes['101'][0];
  tx = solTransaction(stored);
  assert.equal(verifiesPayment(tx, stored), true);
  for (const mutate of [value => { value.blockTime = Math.floor(stored.expiresAt / 1000) + 1; }, value => { value.meta.postBalances[0]--; }, value => { value.transaction.message.instructions = []; }, value => { value.transaction.message.accountKeys[1] = wallet; }]) {
    const invalid = structuredClone(tx); mutate(invalid); assert.equal(verifiesPayment(invalid, stored), false);
  }
  await assert.rejects(gate.check('202', signature, quote.id), { status: 409 });
  assert.equal((await gate.check('101', signature, quote.id)).access, true);
});

test('stale or unavailable SOL rates fail safely while USDC stays available', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-rate-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const gate = createPaygate({ directory, rateFetch: async () => ({ ok: true, json: async () => ({ solana: { usd: 200, last_updated_at: 1 } }) }) });
  gate.configure({ enabled: true, wallet, price: '5' });
  await assert.rejects(gate.invoice('101', 'SOL'), { status: 502 });
  assert.equal((await gate.invoice('101')).currency, 'USDC');
});
