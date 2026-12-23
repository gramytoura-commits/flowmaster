const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const QRCode = require('qrcode');
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
function base58(bytes) {
  let value = BigInt(`0x${bytes.toString('hex')}`), text = '';
  while (value) { text = BASE58[Number(value % 58n)] + text; value /= 58n; }
  for (const byte of bytes) { if (byte !== 0) break; text = `1${text}`; }
  return text;
}
function validAddress(text) {
  if (typeof text !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) return false;
  let number = 0n;
  for (const char of text) number = number * 58n + BigInt(BASE58.indexOf(char));
  const size = number === 0n ? 0 : Math.ceil(number.toString(16).length / 2);
  return size + (text.match(/^1*/)[0].length) === 32;
}
function units(price) {
  if (typeof price !== 'string' || !/^(0|[1-9]\d{0,6})(\.\d{1,6})?$/.test(price)) throw fail('Price must be a USDC amount with at most 6 decimal places.');
  const [whole, decimal = ''] = price.split('.');
  const value = BigInt(whole) * 1000000n + BigInt(decimal.padEnd(6, '0'));
  if (value <= 0n || value > 1000000000000n) throw fail('Price must be greater than zero and at most 1,000,000 USDC.');
  return value.toString();
}
function verifiesPayment(tx, invoice) {
  if (!tx?.meta || tx.meta.err !== null || !Number.isInteger(tx.blockTime) || tx.blockTime < Math.floor(invoice.createdAt / 1000) - 60) return false;
  const keys = tx.transaction?.message?.accountKeys || [];
  if (!keys.some(key => (typeof key === 'string' ? key : key.pubkey) === invoice.reference)) return false;
  if (invoice.currency === 'SOL') {
    if (tx.blockTime > Math.floor(invoice.expiresAt / 1000)) return false;
    const index = keys.findIndex(key => (typeof key === 'string' ? key : key.pubkey) === invoice.wallet);
    const before = tx.meta.preBalances?.[index], after = tx.meta.postBalances?.[index];
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || after < before || BigInt(after) - BigInt(before) < BigInt(invoice.units)) return false;
    const instructions = [...(tx.transaction.message.instructions || []), ...(tx.meta.innerInstructions || []).flatMap(item => item.instructions || [])];
    const amount = instructions.filter(item => item.program === 'system' && item.parsed?.type === 'transfer' && item.parsed.info?.destination === invoice.wallet).reduce((total, item) => {
      const value = item.parsed.info.lamports;
      return total + (Number.isSafeInteger(value) && value > 0 ? BigInt(value) : 0n);
    }, 0n);
    return amount >= BigInt(invoice.units);
  }
  const balance = items => (items || []).filter(item => item.owner === invoice.wallet && item.mint === MINT).reduce((total, item) => {
    if (item.uiTokenAmount?.decimals !== 6 || !/^\d+$/.test(item.uiTokenAmount?.amount || '')) throw Error('Invalid balance');
    return total + BigInt(item.uiTokenAmount.amount);
  }, 0n);
  try { return balance(tx.meta.postTokenBalances) - balance(tx.meta.preTokenBalances) >= BigInt(invoice.units); }
  catch { return false; }
}
function createPaygate({ directory, rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', rpcFetch = fetch, rateFetch = fetch, checkInterval = 5000 }) {
  const file = path.join(directory, 'paygate.json');
  const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { settings: { enabled: false, wallet: '', price: '5' }, invoices: {}, access: {}, signatures: {} };
  function write(state) {
    fs.mkdirSync(directory, { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, JSON.stringify(state, null, 2), { mode: 0o600 }); fs.renameSync(temp, file); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  async function rpc(method, params) {
    try {
      const response = await rpcFetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (!response.ok || data.error) throw Error();
      return data.result;
    } catch { throw fail('Solana verification is temporarily unavailable. Try checking again.', 502); }
  }
  const checking = new Set(), lastCheck = new Map();
  const attempts = new Map();
  const codeHash = code => createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
  let cachedRate, fetchingRate;
  async function solRate() {
    if (cachedRate && Date.now() - cachedRate.fetchedAt < 60000) return cachedRate;
    if (fetchingRate) return fetchingRate;
    fetchingRate = (async () => {
      try {
        const response = await rateFetch('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true', { signal: AbortSignal.timeout(10000) });
        const data = (await response.json()).solana;
        if (!response.ok || typeof data?.usd !== 'number' || !Number.isFinite(data.usd) || data.usd <= 0 || data.usd > 1000000000 || !Number.isInteger(data.last_updated_at) || Math.abs(Date.now() / 1000 - data.last_updated_at) > 180) throw Error();
        const micros = Math.round(data.usd * 1000000);
        if (!Number.isSafeInteger(micros) || micros < 1) throw Error();
        cachedRate = { usd: data.usd, micros, fetchedAt: Date.now() }; return cachedRate;
      } catch { throw fail('Live SOL price is unavailable. Choose USDC or try again shortly.', 502); }
    })();
    try { return await fetchingRate; } finally { fetchingRate = null; }
  }
  return {
    codes() { return Object.values(read().codes || {}).map(({ hash, ...code }) => code); },
    createCode(limit, runLimit = null) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100000) throw fail('Use limit must be between 1 and 100,000.');
      if (runLimit !== null && (!Number.isInteger(runLimit) || runLimit < 1 || runLimit > 100000)) throw fail('Run limit must be between 1 and 100,000, or blank for unlimited.');
      const code = randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g).join('-');
      const item = { id: randomUUID(), hash: codeHash(code), limit, runLimit, uses: 0, enabled: true, createdAt: new Date().toISOString() };
      const state = read(); state.codes ||= {}; state.codes[item.id] = item; write(state);
      return { id: item.id, code, limit, runLimit };
    },
    revokeCode(id) {
      const state = read(); if (!state.codes?.[id]) throw fail('Code not found.', 404);
      state.codes[id].enabled = false; write(state);
    },
    redeem(user, code) {
      const state = read();
      if (state.access[user]) return { access: true };
      const now = Date.now(), attempt = attempts.get(user);
      if (attempt && now - attempt.start < 60000 && attempt.count >= 5) throw fail('Too many attempts. Try again in a minute.', 429);
      if (!attempt || now - attempt.start >= 60000) attempts.set(user, { start: now, count: 1 }); else attempt.count++;
      if (typeof code !== 'string' || code.length > 100) throw fail('Enter a valid access code.');
      const item = Object.values(state.codes || {}).find(item => item.hash === codeHash(code));
      if (!item || !item.enabled || item.uses >= item.limit) throw fail('This code is invalid, revoked, or fully used.');
      item.uses++;
      state.access[user] = { method: 'access code', codeId: item.id, grantedAt: new Date().toISOString() };
      write(state); attempts.delete(user); return { access: true };
    },
    async solQuote() {
      const state = read(), rate = await solRate();
      const denominator = BigInt(rate.micros), amount = (BigInt(units(state.settings.price)) * 1000000000n + denominator - 1n) / denominator;
      if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount <= 10000n) throw fail('Choose a USD price worth more than 0.00001 SOL.', 409);
      return { wallet: state.settings.wallet, usdPrice: state.settings.price, units: amount.toString(), price: `${amount / 1000000000n}.${(amount % 1000000000n).toString().padStart(9, '0')}`, rate: rate.usd };
    },
    grant(user, invoiceId) {
      const state = read();
      if (!state.access[user] || state.access[user].method === 'access code') { state.access[user] = { invoiceId, paidAt: new Date().toISOString(), method: 'SOL deposit' }; write(state); }
    },
    quota(user, runs, admin = false) {
      const state = read(), access = state.access[user];
      const limit = !admin && state.settings.enabled && access?.method === 'access code' ? state.codes?.[access.codeId]?.runLimit ?? null : null;
      const used = limit === null ? 0 : [...runs].filter(run => run.telegramOwner === user && !run.emailbotOwner && run.startedAt >= access.grantedAt).length;
      return { runLimit: limit, runsUsed: used, runsRemaining: limit === null ? null : Math.max(0, limit - used) };
    },
    settings() { return read().settings; },
    configure(input) {
      if (!input || typeof input.enabled !== 'boolean' || !validAddress(input.wallet)) throw fail('Enter a valid Solana receiving wallet and enable/disable setting.');
      units(input.price);
      const state = read(); state.settings = { enabled: input.enabled, wallet: input.wallet, price: input.price }; write(state);
      return state.settings;
    },
    status(user, admin = false) {
      const state = read();
      return { enabled: state.settings.enabled, access: admin || !state.settings.enabled || !!state.access[user], paid: !!state.access[user] && state.access[user].method !== 'access code', price: state.settings.price, currencies: ['USDC', 'SOL'], network: 'Solana mainnet' };
    },
    async invoice(user, currency = 'USDC') {
      if (!['USDC', 'SOL'].includes(currency)) throw fail('Choose USDC or SOL.');
      let state = read();
      if (!state.settings.enabled || state.access[user]) return { access: true };
      if (!validAddress(state.settings.wallet)) throw fail('Payment settings are incomplete.', 409);
      // Keep existing invoices valid at their original wallet and price after settings change.
      let invoice;
      if (currency === 'SOL') {
        invoice = (state.solQuotes?.[user] || []).findLast(item => item.expiresAt > Date.now());
        if (!invoice) {
          const rate = await solRate();
          state = read();
          if (!state.settings.enabled || state.access[user]) return { access: true };
          invoice = (state.solQuotes?.[user] || []).findLast(item => item.expiresAt > Date.now());
          if (!invoice) {
            const denominator = BigInt(rate.micros), lamports = (BigInt(units(state.settings.price)) * 1000000000n + denominator - 1n) / denominator;
            if (lamports > BigInt(Number.MAX_SAFE_INTEGER)) throw fail('SOL quote exceeds the supported amount. Choose USDC.', 409);
            const price = `${lamports / 1000000000n}.${(lamports % 1000000000n).toString().padStart(9, '0')}`;
            invoice = { id: randomUUID(), currency: 'SOL', wallet: state.settings.wallet, price, usdPrice: state.settings.price, units: lamports.toString(), reference: base58(randomBytes(32)), createdAt: Date.now(), expiresAt: Date.now() + 900000, rate: rate.usd };
            state.solQuotes ||= {}; state.solQuotes[user] ||= []; state.solQuotes[user].push(invoice); write(state);
          }
        }
      } else invoice = state.invoices[user];
      if (!invoice) {
        invoice = { id: randomUUID(), wallet: state.settings.wallet, price: state.settings.price, units: units(state.settings.price), reference: base58(randomBytes(32)), createdAt: Date.now() };
        state.invoices[user] = invoice; write(state);
      }
      const params = new URLSearchParams({ amount: invoice.price, ...(currency === 'USDC' ? { 'spl-token': MINT } : {}), reference: invoice.reference, label: 'mailandrea', message: 'One-time app access' });
      const uri = `solana:${invoice.wallet}?${params}`;
      return { id: invoice.id, wallet: invoice.wallet, price: invoice.price, usdPrice: invoice.usdPrice || invoice.price, expiresAt: invoice.expiresAt, rate: invoice.rate, reference: invoice.reference, ...(currency === 'USDC' ? { mint: MINT } : {}), uri, qr: await QRCode.toDataURL(uri, { width: 320, margin: 2 }), currency, network: 'Solana mainnet' };
    },
    async check(user, signature, invoiceId) {
      let state = read();
      if (state.access[user] && state.access[user].method !== 'access code') return { access: true };
      const invoice = invoiceId ? [state.invoices[user], ...(state.solQuotes?.[user] || [])].find(item => item?.id === invoiceId) : state.invoices[user];
      if (!invoice) throw fail('Create a payment request first.', 409);
      if (signature && (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature))) throw fail('Enter a valid Solana transaction signature.');
      if (checking.has(user) || Date.now() - (lastCheck.get(user) || 0) < checkInterval) throw fail('Please wait a few seconds before checking again.', 429);
      checking.add(user);
      try {
        if (await rpc('getGenesisHash', []) !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') throw fail('The payment RPC must use Solana mainnet.', 502);
        const signatures = signature ? [signature] : (await rpc('getSignaturesForAddress', [invoice.reference, { limit: 10, commitment: 'finalized' }])).filter(item => !item.err).map(item => item.signature);
        for (const candidate of signatures) {
          state = read();
          if (state.signatures[candidate] && state.signatures[candidate] !== user) continue;
          const tx = await rpc('getTransaction', [candidate, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }]);
          if (!verifiesPayment(tx, invoice)) continue;
          state = read();
          if (state.signatures[candidate] && state.signatures[candidate] !== user) continue;
          state.signatures[candidate] = user;
          state.access[user] = { signature: candidate, invoiceId: invoice.id, paidAt: new Date().toISOString() };
          write(state); return { access: true };
        }
        return { access: false, message: 'No matching finalized payment yet. Wait a moment, then check again.' };
      } finally { checking.delete(user); lastCheck.set(user, Date.now()); }
    },
  };
}
module.exports = { createPaygate, verifiesPayment, units, validAddress, base58, MINT };
