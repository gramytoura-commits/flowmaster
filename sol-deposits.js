const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { Connection, Keypair, PublicKey, SystemProgram, Transaction } = require('@solana/web3.js');
const { validAddress, base58 } = require('./paygate');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
function createSolDeposits({ directory, paygate, connection = new Connection(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', { commitment: 'finalized', disableRetryOnRateLimit: true, fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(15000) }) }), interval = 60000 }) {
  const file = path.join(directory, 'sol-deposits.json'), keyFile = path.join(directory, 'sol-deposits.key');
  const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  function write(state) {
    fs.mkdirSync(directory, { recursive: true });
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, JSON.stringify(state, null, 2), { mode: 0o600 }); fs.renameSync(temp, file); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  function key() {
    if (!fs.existsSync(keyFile)) {
      if (Object.keys(read()).length) throw fail('Deposit encryption key is missing. Restore the key backup.', 503);
      fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(keyFile, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
    }
    return fs.readFileSync(keyFile);
  }
  function encrypt(secret) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
    const data = Buffer.concat([cipher.update(secret), cipher.final()]);
    return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  }
  function decrypt(value) {
    const cipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(value.iv, 'base64')); cipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return Keypair.fromSecretKey(Buffer.concat([cipher.update(Buffer.from(value.data, 'base64')), cipher.final()]));
  }
  const locks = new Set(), creating = new Set(); let timer, stopped = false, polling = false;
  const publicInvoice = item => ({ id: item.id, wallet: item.address, currency: 'SOL', method: 'deposit', price: item.price, usdPrice: item.usdPrice, expiresAt: item.expiresAt, network: 'Solana mainnet', status: item.status, receivedSOL: Number(BigInt(item.received || '0')) / 1e9, forwarding: item.forwarding || 'Waiting for deposit', sweepSignature: item.sweep?.signature });
  async function processInvoice(id) {
    if (locks.has(id)) return;
    locks.add(id);
    try {
      let item = read()[id]; if (!item) throw fail('Payment not found.', 404);
      if (await connection.getGenesisHash() !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') throw fail('Deposit RPC must use Solana mainnet.', 502);
      const address = new PublicKey(item.address);
      // Persist the history cursor only after every newly discovered transfer has been checked.
      let before, found = [], complete = false;
      for (let page = 0; page < 10 && !complete; page++) {
        const batch = await connection.getSignaturesForAddress(address, { limit: 100, ...(before ? { before } : {}) }, 'finalized');
        for (const entry of batch) {
          if (entry.signature === item.cursor || (entry.blockTime && entry.blockTime < item.createdAt / 1000 - 60)) { complete = true; break; }
          found.push(entry);
        }
        if (batch.length < 100) complete = true;
        before = batch.at(-1)?.signature;
      }
      if (!complete) throw fail('Payment history requires review. Contact the administrator.', 409);
      let received = BigInt(item.received || '0'), timely = BigInt(item.timely || '0');
      for (const entry of found) {
        if (entry.err) continue;
        const tx = await connection.getParsedTransaction(entry.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
        if (!tx) throw fail('Waiting for transaction history. Check again shortly.', 409);
        if (tx.meta?.err !== null) continue;
        const index = tx.transaction.message.accountKeys.findIndex(account => account.pubkey.toString() === item.address);
        const pre = tx.meta.preBalances[index], post = tx.meta.postBalances[index];
        if (!Number.isSafeInteger(pre) || !Number.isSafeInteger(post)) throw fail('Unable to verify deposit balance.', 502);
        if (post > pre) {
          const amount = BigInt(post) - BigInt(pre); received += amount;
          if (tx.blockTime && tx.blockTime * 1000 <= item.expiresAt && tx.blockTime * 1000 >= item.createdAt - 60000) timely += amount;
        }
      }
      item.received = received.toString(); item.timely = timely.toString();
      if (found.length) item.cursor = found[0].signature;
      if (timely >= BigInt(item.units)) { item.status = 'paid'; paygate.grant(item.owner, id); }
      else item.status = received > 0n ? 'partial_or_late' : Date.now() >= item.expiresAt ? 'expired' : 'pending';
      const save = () => { const state = read(); state[id] = item; write(state); };
      save();
      // A signed sweep is persisted before broadcasting. Retries reuse exactly the same transaction.
      if (item.sweep?.pending) {
        const result = (await connection.getSignatureStatuses([item.sweep.signature], { searchTransactionHistory: true })).value[0];
        if (result?.confirmationStatus === 'finalized') {
          item.sweep.pending = false; item.forwarding = result.err ? 'Retrying transfer' : 'Forwarded'; save();
        } else if (result) return;
        else if (await connection.getBlockHeight('finalized') > item.sweep.lastValidBlockHeight) { item.sweep.pending = false; item.forwarding = 'Retrying transfer'; save(); }
        else { await connection.sendRawTransaction(Buffer.from(item.sweep.raw, 'base64'), { skipPreflight: false, maxRetries: 2 }); return; }
      }
      const balance = await connection.getBalance(address, 'finalized');
      if (!Number.isSafeInteger(balance) || balance <= 0) return;
      const block = await connection.getLatestBlockhash('finalized');
      const transaction = new Transaction({ feePayer: address, recentBlockhash: block.blockhash });
      transaction.add(SystemProgram.transfer({ fromPubkey: address, toPubkey: new PublicKey(item.destination), lamports: balance }));
      const fee = (await connection.getFeeForMessage(transaction.compileMessage(), 'finalized')).value;
      if (!Number.isSafeInteger(fee) || fee < 0) throw fail('Unable to estimate forwarding fee.', 502);
      if (balance <= fee) { item.forwarding = 'Balance below network fee'; save(); return; }
      transaction.instructions = [SystemProgram.transfer({ fromPubkey: address, toPubkey: new PublicKey(item.destination), lamports: balance - fee })];
      transaction.sign(decrypt(item.secret));
      item.sweep = { pending: true, raw: transaction.serialize().toString('base64'), signature: base58(transaction.signature), lastValidBlockHeight: block.lastValidBlockHeight };
      item.forwarding = 'Forwarding'; save();
      await connection.sendRawTransaction(Buffer.from(item.sweep.raw, 'base64'), { skipPreflight: false, maxRetries: 2 });
    } finally { locks.delete(id); }
  }
  async function poll() {
    if (stopped || polling) return; polling = true;
    try { for (const id of Object.keys(read())) { if (stopped) break; try { await processInvoice(id); } catch { /* Keep funds and signed transactions for the next retry. */ } } }
    finally { polling = false; }
  }
  return {
    async create(owner) {
      if (creating.has(owner)) throw fail('A checkout is already being created.', 409);
      creating.add(owner);
      try {
        if (Object.values(read()).some(item => item.owner === owner && Date.now() - item.createdAt < 30000)) throw fail('Wait 30 seconds before creating another checkout.', 429);
        const quote = await paygate.solQuote();
        if (!validAddress(quote.wallet)) throw fail('Configure the receiving wallet first.', 409);
        const wallet = Keypair.generate();
        const item = { ...quote, destination: quote.wallet, address: wallet.publicKey.toBase58(), id: `deposit-${crypto.randomUUID()}`, owner, createdAt: Date.now(), expiresAt: Date.now() + 900000, status: 'pending', received: '0', secret: encrypt(Buffer.from(wallet.secretKey)) };
        delete item.wallet;
        const uri = `solana:${item.address}?amount=${item.price}&label=mailandrea`;
        const qr = await QRCode.toDataURL(uri, { width: 320, margin: 2 });
        const state = read(); state[item.id] = item; write(state);
        return { ...publicInvoice(item), uri, qr };
      } finally { creating.delete(owner); }
    },
    async check(owner, id) {
      const item = read()[id]; if (!item || item.owner !== owner) throw fail('Payment not found.', 404);
      try { await processInvoice(id); }
      catch (error) { if (!paygate.status(owner).paid) throw error.status ? error : fail('Solana verification is temporarily unavailable. Try again shortly.', 502); }
      const current = read()[id];
      return { ...publicInvoice(current), access: paygate.status(owner).access, message: current.status === 'partial_or_late' ? 'Partial or late payment received and queued for forwarding. Contact the administrator to review access.' : 'Waiting for a finalized SOL deposit. Check again shortly.' };
    },
    list() { return Object.values(read()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(item => ({ ...publicInvoice(item), owner: item.owner, destination: item.destination })); },
    approve(id) { const item = read()[id]; if (!item || BigInt(item.received || '0') <= 0n) throw fail('No verified deposit to approve.', 409); paygate.grant(item.owner, id); },
    processInvoice,
    start() { if (timer) return; timer = setInterval(() => { void poll().catch(() => {}); }, interval); timer.unref?.(); void poll().catch(() => {}); },
    stop() { stopped = true; clearInterval(timer); },
  };
}
module.exports = { createSolDeposits };
