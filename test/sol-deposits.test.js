const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Keypair, PublicKey, Transaction } = require('@solana/web3.js');
const { createSolDeposits } = require('../sol-deposits');
test('deposit checkout identifies owner, encrypts keys and retries the identical sweep', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mailandrea-deposit-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const destination = Keypair.generate().publicKey.toBase58(), grants = new Set(), broadcasts = [];
  let invoice;
  const connection = {
    getGenesisHash: async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    getSignaturesForAddress: async () => [{ signature: 'incoming', blockTime: Math.floor(Date.now() / 1000) }],
    getParsedTransaction: async () => ({ blockTime: Math.floor(Date.now() / 1000), meta: { err: null, preBalances: [0], postBalances: [25000000] }, transaction: { message: { accountKeys: [{ pubkey: new PublicKey(invoice.wallet) }] } } }),
    getBalance: async () => 25000000,
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 }),
    getFeeForMessage: async () => ({ value: 5000 }),
    sendRawTransaction: async bytes => { broadcasts.push(Buffer.from(bytes)); throw Error('response lost'); },
    getSignatureStatuses: async () => ({ value: [null] }), getBlockHeight: async () => 1,
  };
  const paygate = { solQuote: async () => ({ wallet: destination, price: '0.025', units: '25000000', usdPrice: '5' }), grant: user => grants.add(user), status: user => ({ access: grants.has(user), paid: grants.has(user) }) };
  const deposits = createSolDeposits({ directory, paygate, connection });
  invoice = await deposits.create('alice');
  const other = await deposits.create('bob'); assert.notEqual(invoice.wallet, other.wallet);
  await assert.rejects(deposits.check('bob', invoice.id), { status: 404 });
  assert.equal((await deposits.check('alice', invoice.id)).access, true);
  await deposits.check('alice', invoice.id);
  assert.equal(broadcasts.length, 2); assert.deepEqual(broadcasts[0], broadcasts[1]);
  assert.equal(Transaction.from(broadcasts[0]).verifySignatures(), true);
  assert.equal(grants.has('bob'), false);
  const stored = JSON.parse(fs.readFileSync(path.join(directory, 'sol-deposits.json')))[invoice.id];
  assert.equal(stored.received, '25000000'); assert.ok(stored.secret.tag);
  assert.ok(!JSON.stringify(deposits.list()).includes(stored.secret.data));
});
