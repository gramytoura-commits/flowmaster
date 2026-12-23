const { createHash } = require('node:crypto');
// Account-summary schema exposed by Browserless's official account API/MCP.
// This reads billing data; it never starts a browser session.
const query = `query MailandreaBalance($apiToken: String!) {
  accountSummary(apiToken: $apiToken) {
    accountId plan currentPeriodEnd
    cloudUnits { unitsLeft used available }
  }
}`;

function createBrowserlessUsage(fetchUsage = fetch) {
  const cache = new Map();
  const pending = new Map();
  const numeric = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
  async function load(token) {
    const checkedAt = new Date().toISOString();
    const unavailable = message => ({ status: 'unavailable', message, checkedAt });
    try {
      const response = await fetchUsage('https://api.browserless.io/graphql', {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { apiToken: token } }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401 || response.status === 403) return unavailable('Browserless denied access. Check that this key is valid and active.');
      if (response.status === 429) return unavailable('Browserless rate limit reached. Try again shortly.');
      if (!response.ok) return unavailable('Browserless usage is temporarily unavailable.');
      const payload = await response.json();
      // Never return provider errors: their text may include submitted credentials.
      if (payload.errors?.length || !payload.data?.accountSummary) return unavailable('Unable to read the account balance for this key. Check the key in Browserless.');
      const account = payload.data.accountSummary;
      const timestamp = numeric(account.currentPeriodEnd);
      const periodEnd = timestamp !== null && timestamp > 0 && timestamp < 8640000000000 ? new Date(timestamp * 1000).toISOString() : null;
      const accountRef = typeof account.accountId === 'string' && account.accountId
        ? createHash('sha256').update(account.accountId).digest('hex') : null;
      const base = { scope: 'account', accountRef, checkedAt, periodEnd, plan: typeof account.plan === 'string' ? account.plan.slice(0, 100) : null };
      if (!account.cloudUnits) return { ...base, status: 'not_metered', message: 'This account does not report a unit-based balance.' };
      return { ...base, status: 'ok', remaining: numeric(account.cloudUnits.unitsLeft), used: numeric(account.cloudUnits.used), allowance: numeric(account.cloudUnits.available) };
    } catch {
      return unavailable('Could not reach Browserless. Try refreshing usage shortly.');
    }
  }
  return {
    async get(id, token) {
      const cached = cache.get(id);
      if (cached && cached.expires > Date.now()) return cached.value;
      if (pending.has(id)) return pending.get(id);
      const task = load(token).then(value => {
        cache.set(id, { value, expires: Date.now() + (value.status === 'unavailable' ? 15000 : 60000) });
        return value;
      }).finally(() => pending.delete(id));
      pending.set(id, task);
      return task;
    },
    forget(id) { cache.delete(id); },
  };
}

function combineUsage(readings) {
  const accounts = new Map();
  let unavailableKeys = 0;
  for (const reading of readings) {
    if (reading.status === 'unavailable' || !reading.accountRef) { unavailableKeys++; continue; }
    const existing = accounts.get(reading.accountRef);
    if (!existing || reading.checkedAt > existing.checkedAt) accounts.set(reading.accountRef, reading);
  }
  const unique = [...accounts.values()];
  const sum = field => {
    const values = unique.filter(item => item.status === 'ok' && typeof item[field] === 'number' && Number.isFinite(item[field]));
    return values.length ? values.reduce((total, item) => total + Math.max(0, item[field]), 0) : null;
  };
  const unreportedAccounts = unique.filter(item => item.status !== 'ok' || [item.remaining, item.used, item.allowance].some(value => value === null)).length;
  return {
    status: !readings.length ? 'empty' : !unique.length ? 'unavailable' : unavailableKeys || unreportedAccounts ? 'partial' : 'ok',
    remaining: sum('remaining'), used: sum('used'), allowance: sum('allowance'),
    accountCount: accounts.size, keyCount: readings.length, unavailableKeys, unreportedAccounts,
  };
}

module.exports = { createBrowserlessUsage, combineUsage };
