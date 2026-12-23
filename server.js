const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID, createHash, timingSafeEqual } = require('node:crypto');
const { createBrowserlessSettings } = require('./browserless-settings');
const { createBrowserlessUsage, combineUsage } = require('./browserless-usage');
const { StringDecoder } = require('node:string_decoder');
const { createMail } = require('./mail');
const { validateAutomation } = require('./flow-actions');
const { createFlowPreview } = require('./flow-preview');
const { createTelegramAuth } = require('./telegram-auth');
const { createPaygate } = require('./paygate');
const { createTelegramNotifications } = require('./telegram-notifications');
const { createSolDeposits } = require('./sol-deposits');

// Keep enough text between chunks to avoid exposing a token split across writes.
function redactStream(secrets, output) {
  const values = [...new Set(secrets.flatMap(secret => [secret, encodeURIComponent(secret)]))].filter(Boolean);
  const retained = Math.max(0, ...values.map(value => value.length - 1));
  const decoder = new StringDecoder('utf8');
  let pending = '';
  const drain = final => {
    let end = final ? pending.length : Math.max(0, pending.length - retained);
    if (!final) for (const value of values) {
      let start = pending.indexOf(value);
      while (start !== -1 && start < end) {
        if (start + value.length > end) end = start;
        start = pending.indexOf(value, start + 1);
      }
    }
    let text = pending.slice(0, end); pending = pending.slice(end);
    for (const value of values) text = text.split(value).join('[REDACTED]');
    if (text) output(text);
  };
  return { write(chunk) { pending += decoder.write(chunk); drain(false); }, end() { pending += decoder.end(); drain(true); } };
}

function createApp({ root = __dirname, dataDir = path.join(root, 'data', 'runs'), timeoutMs = 600000, appOrigin = process.env.APP_ORIGIN, integrationKey = process.env.EMAILBOT_INTEGRATION_KEY, adminToken = process.env.ADMIN_TOKEN, browserlessToken = process.env.BROWSERLESS_TOKEN, usageFetch = fetch, telegramToken = process.env.TELEGRAM_BOT_TOKEN, telegramAdminIds = process.env.TELEGRAM_ADMIN_IDS, paymentFetch = fetch, notificationFetch = fetch, solRateFetch = fetch } = {}) {
  const telegram = telegramToken ? createTelegramAuth(telegramToken, telegramAdminIds) : null;
  const hostedOrigin = appOrigin ? new URL(appOrigin).origin : null;
  const baseRegistry = () => JSON.parse(fs.readFileSync(path.join(root, 'flows', 'registry.json'), 'utf8'));
  const readRegistry = () => baseRegistry().map(flow => {
    const saved = flowSettings()[flow.id];
    const custom = saved && typeof saved === 'object' ? saved.custom || {} : {};
    const automation = saved && typeof saved === 'object' ? saved.automation : undefined;
    return { ...flow, ...custom, automation, supportsInspect: automation?.mode === 'visual' ? false : flow.supportsInspect, fields: flow.fields.map(field => ({ ...field, ...custom.fields?.find(item => item.name === field.name) })) };
  });
  fs.mkdirSync(dataDir, { recursive: true });
  const browserless = createBrowserlessSettings(path.join(dataDir, '.settings'), browserlessToken);
  const browserlessUsage = createBrowserlessUsage(usageFetch);
  const previews = createFlowPreview();
  const paygate = createPaygate({ directory: path.join(dataDir, '.settings'), rpcFetch: paymentFetch, rateFetch: solRateFetch });
  const deposits = createSolDeposits({ directory: path.join(dataDir, '.settings'), paygate });
  const flowSettingsFile = path.join(dataDir, '.settings', 'flows.json');
  const flowSettings = () => fs.existsSync(flowSettingsFile) ? JSON.parse(fs.readFileSync(flowSettingsFile, 'utf8')) : {};
  const flowEnabled = id => { const value = flowSettings()[id]; return value !== false && value?.enabled !== false; };
  const listFlows = () => readRegistry().map(flow => ({ ...publicFlow(flow), enabled: flowEnabled(flow.id) }));
  const adminFlows = () => readRegistry().map(flow => ({ ...publicFlow(flow), enabled: flowEnabled(flow.id), automation: flow.automation?.steps?.length ? flow.automation : { mode: flow.automation?.mode || 'script', steps: require('./flows/action-defaults.json')[flow.id] || [] }, defaultSteps: require('./flows/action-defaults.json')[flow.id] || [] }));
  const runs = new Map();
  const children = new Map();
  const mail = createMail({ dataDir, runs });
  for (const id of fs.readdirSync(dataDir)) {
    if (!/^[\w-]{1,80}$/.test(id)) continue;
    try {
      const run = JSON.parse(fs.readFileSync(path.join(dataDir, id, 'run.json'), 'utf8'));
      if (run.id !== id) continue;
      if (run.status === 'running') { run.status = 'interrupted'; run.finishedAt = new Date().toISOString(); }
      runs.set(run.id, run);
    } catch {}
  }
  const persist = run => fs.writeFileSync(path.join(dataDir, run.id, 'run.json'), JSON.stringify(run, null, 2));
  const notifications = createTelegramNotifications({ directory: path.join(dataDir, '.settings'), token: telegramToken, origin: hostedOrigin, mail, runs, sendFetch: notificationFetch });
  const publicFlow = ({ script, automation, ...flow }) => flow;
  const reply = (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || '';
      if (req.method === 'GET' && req.url === '/health') return reply(res, 200, { status: 'ok' });
      const localHost = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);
      if (!localHost && (!hostedOrigin || host !== new URL(hostedOrigin).host)) return reply(res, 403, { error: 'Host not allowed' });
      const allowedOrigin = localHost ? `http://${host}` : hostedOrigin;
      if (req.headers.origin && req.headers.origin !== allowedOrigin) return reply(res, 403, { error: 'Origin not allowed' });
      const url = new URL(req.url, `http://${host}`);
      const integrationRequest = req.headers['x-emailbot-key'] !== undefined;
      const integrationOwner = String(req.headers['x-emailbot-owner'] || '');
      const serviceAuthorized = () => !!integrationKey && integrationKey.length >= 32 &&
        /^[1-9]\d{0,19}$/.test(integrationOwner) && timingSafeEqual(
          createHash('sha256').update(String(req.headers['x-emailbot-key'] || '')).digest(),
          createHash('sha256').update(integrationKey).digest());
      if (integrationRequest && !serviceAuthorized()) return reply(res, 403, { error: 'Integration access denied' });
      if (url.pathname === '/auth/config' && req.method === 'GET') return reply(res, 200, { telegram: !!telegram });
      if (url.pathname === '/auth/telegram' && req.method === 'POST') {
        if (!telegram) return reply(res, 404, { error: 'Telegram is not configured.' });
        if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
        let body = '';
        for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 20000) return reply(res, 413, { error: 'Request too large' }); }
        try {
          const user = telegram.verify(JSON.parse(body).initData);
          const secure = hostedOrigin?.startsWith('https:');
          res.setHeader('Set-Cookie', `mailandrea_session=${telegram.issue(user)}; HttpOnly; Path=/; Max-Age=86400; SameSite=${secure ? 'None; Secure' : 'Lax'}`);
          return reply(res, 200, { id: user.id, admin: telegram.isAdmin(user) });
        } catch { return reply(res, 401, { error: 'Telegram login invalid or expired. Close and reopen the Mini App.' }); }
      }
      const telegramUser = telegram?.read(req.headers.cookie);
      if (telegram && url.pathname.startsWith('/api/') && !integrationRequest && !telegramUser) return reply(res, 401, { error: 'Open this app in Telegram to sign in.' });
      const ownsRun = run => !!run && (integrationRequest ? run.emailbotOwner === integrationOwner : telegram ? !run.emailbotOwner && run.telegramOwner === telegramUser?.id : !run.telegramOwner);
      if (url.pathname === '/api/me' && req.method === 'GET') return reply(res, 200, { telegram: !!telegram, id: telegramUser?.id, admin: telegram ? telegram.isAdmin(telegramUser) : true });
      if (url.pathname.startsWith('/api/payments/')) {
        if (!telegramUser || integrationRequest) return reply(res, 403, { error: 'Telegram sign-in required.' });
        try {
          if (req.method === 'GET' && url.pathname === '/api/payments/status') return reply(res, 200, { ...paygate.status(telegramUser.id, telegram.isAdmin(telegramUser)), ...paygate.quota(telegramUser.id, runs.values(), telegram.isAdmin(telegramUser)), currencies: ['SOL'], method: 'deposit' });
          if (req.method === 'POST' && url.pathname === '/api/payments/invoice') {
            if (url.searchParams.has('currency') && url.searchParams.get('currency') !== 'SOL') return reply(res, 400, { error: 'New deposit checkouts accept SOL only.' });
            return reply(res, 200, paygate.status(telegramUser.id, telegram.isAdmin(telegramUser)).access ? { access: true } : await deposits.create(telegramUser.id));
          }
          if (req.method === 'POST' && ['/api/payments/check', '/api/payments/redeem'].includes(url.pathname)) {
            if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
            let body = '';
            for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 2048) return reply(res, 413, { error: 'Request too large' }); }
            let input; try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
            if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(res, 400, { error: 'Invalid payment check' });
            if (url.pathname.endsWith('/redeem')) return reply(res, 200, paygate.redeem(telegramUser.id, input.code));
            return reply(res, 200, typeof input.invoiceId === 'string' && input.invoiceId.startsWith('deposit-') ? await deposits.check(telegramUser.id, input.invoiceId) : await paygate.check(telegramUser.id, input.signature, input.invoiceId));
          }
          return reply(res, 404, { error: 'Not found' });
        } catch (error) { if (error.status) return reply(res, error.status, { error: error.message }); throw error; }
      }
      if (telegramUser && !integrationRequest && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/admin/') && !paygate.status(telegramUser.id, telegram.isAdmin(telegramUser)).access) return reply(res, 402, { error: 'Use an access code or pay once in SOL to unlock app access.' });
      const ownedRoute = url.pathname.match(/^\/api\/(?:runs|mail\/accounts)\/([\w-]+)(?:\/|$)/);
      if (/^\/api\/runs\/[\w-]+\/result$/.test(url.pathname) && !serviceAuthorized()) return reply(res, 403, { error: 'Integration access denied' });
      if (ownedRoute && !ownsRun(runs.get(ownedRoute[1]))) return reply(res, 404, { error: 'Run not found' });
      if (url.pathname.startsWith('/api/mail/')) {
        if (integrationRequest) return reply(res, 403, { error: 'Workspace access required' });
        if (req.method === 'GET' && url.pathname === '/api/mail/accounts') return reply(res, 200, mail.accounts(ownsRun));
        const match = url.pathname.match(/^\/api\/mail\/accounts\/([\w-]+)\/(connect|messages)(?:\/(\d+))?$/);
        if (!match) return reply(res, 404, { error: 'Not found' });
        let input = { page: url.searchParams.get('page'), uid: match[3], validity: url.searchParams.get('validity') };
        if (match[2] === 'connect' && !match[3] && req.method === 'POST') {
          if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
          let body = '';
          for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 4096) return reply(res, 413, { error: 'Request too large' }); }
          try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
          if (!input || typeof input !== 'object') return reply(res, 400, { error: 'Invalid input' });
        } else if (match[2] !== 'messages' || req.method !== 'GET') return reply(res, 405, { error: 'Method not allowed' });
        try { return reply(res, 200, await mail.handle(match[1], match[3] ? 'message' : match[2], input)); }
        catch (error) { if (error.status) return reply(res, error.status, { error: error.message }); throw error; }
      }
      if (url.pathname.startsWith('/api/admin/')) {
        if (integrationRequest) return reply(res, 403, { error: 'Admin access required' });
        if (telegram && !telegram.isAdmin(telegramUser)) return reply(res, 403, { error: 'Telegram administrator access required' });
        const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        const localAdmin = !hostedOrigin && !adminToken && localHost && loopback;
        const authorized = typeof adminToken === 'string' && adminToken.length >= 32 && timingSafeEqual(
          createHash('sha256').update(String(req.headers['x-admin-key'] || '')).digest(),
          createHash('sha256').update(adminToken).digest());
        if (!telegram?.isAdmin(telegramUser) && !localAdmin && !authorized) return reply(res, 401, { error: 'Enter your admin access key. For hosted access, configure ADMIN_TOKEN with at least 32 characters.' });
        if (req.method === 'GET' && url.pathname === '/api/admin/deposits') return reply(res, 200, deposits.list());
        if (req.method === 'GET' && url.pathname === '/api/admin/access-codes') return reply(res, 200, paygate.codes());
        if (req.method === 'POST' && url.pathname === '/api/admin/access-codes') {
          if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
          let body = ''; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 2048) return reply(res, 413, { error: 'Request too large' }); }
          try { const input = JSON.parse(body); return reply(res, 201, paygate.createCode(input?.limit, input?.runLimit ?? null)); }
          catch (error) { return reply(res, error.status || 400, { error: error.status ? error.message : 'Invalid request' }); }
        }
        const revokeCode = url.pathname.match(/^\/api\/admin\/access-codes\/([\w-]+)$/);
        if (req.method === 'DELETE' && revokeCode) {
          try { paygate.revokeCode(revokeCode[1]); return reply(res, 200, { revoked: true }); }
          catch (error) { return reply(res, error.status || 500, { error: error.message }); }
        }
        const approveDeposit = url.pathname.match(/^\/api\/admin\/deposits\/(deposit-[\w-]+)\/approve$/);
        if (req.method === 'POST' && approveDeposit) {
          try { deposits.approve(approveDeposit[1]); return reply(res, 200, { approved: true }); }
          catch (error) { return reply(res, error.status || 500, { error: error.status ? error.message : 'Unable to approve deposit.' }); }
        }
        const adminRunSummary = run => ({ id: run.id, flowName: run.flowName || run.flowId, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt, inspect: !!run.inspect, owner: run.telegramOwner || run.emailbotOwner || 'Local workspace' });
        if (req.method === 'GET' && url.pathname === '/api/admin/runs') return reply(res, 200, [...runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20).map(adminRunSummary));
        const adminRunMatch = url.pathname.match(/^\/api\/admin\/runs\/([\w-]+)$/);
        if (req.method === 'GET' && adminRunMatch) {
          const run = runs.get(adminRunMatch[1]);
          if (!run) return reply(res, 404, { error: 'Run not found' });
          let extracted = {}, variableError = '';
          const file = path.join(dataDir, run.id, 'account-variables.json');
          if (fs.existsSync(file)) {
            try {
              const stat = fs.lstatSync(file);
              if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262144) throw Error();
              const values = JSON.parse(fs.readFileSync(file, 'utf8'));
              if (!values || typeof values !== 'object' || Array.isArray(values) || Object.entries(values).some(([key, value]) => !/^[A-Z][A-Z0-9_]{0,63}$/.test(key) || typeof value !== 'string' || value.length > 16000)) throw Error();
              extracted = values;
            } catch { variableError = 'Saved account variables could not be read.'; }
          }
          return reply(res, 200, { ...adminRunSummary(run), variables: run.variables || {}, extracted, variableError, logs: run.logs || '' });
        }
        if (url.pathname === '/api/admin/paygate') {
          if (req.method === 'GET') return reply(res, 200, { ...paygate.settings(), telegramConfigured: !!telegram });
          if (req.method === 'PATCH') {
            if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
            let body = '';
            for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 2048) return reply(res, 413, { error: 'Request too large' }); }
            let input; try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
            if (input?.enabled && !telegram) return reply(res, 409, { error: 'Configure Telegram sign-in before enabling the paygate.' });
            try { return reply(res, 200, { ...paygate.configure(input), telegramConfigured: !!telegram }); }
            catch (error) { if (error.status) return reply(res, error.status, { error: error.message }); throw error; }
          }
          return reply(res, 405, { error: 'Method not allowed' });
        }
        const previewStart = url.pathname.match(/^\/api\/admin\/flows\/([\w-]+)\/preview$/);
        if (req.method === 'GET' && url.pathname === '/api/admin/browsers') {
          const activeRuns = [...children.keys()].map(id => runs.get(id)).filter(Boolean).map(run => ({ id: run.id, kind: 'run', name: run.flowName, startedAt: run.startedAt, status: run.status === 'cancelled' ? 'Closing' : 'Running', progress: 'Flow run' }));
          return reply(res, 200, [...previews.list(), ...activeRuns]);
        }
        const closeBrowser = url.pathname.match(/^\/api\/admin\/browsers\/(preview|run)\/([\w-]+)$/);
        if (req.method === 'DELETE' && closeBrowser) {
          const [, kind, id] = closeBrowser;
          if (kind === 'preview') {
            try { await previews.action(id, 'stop'); }
            catch (error) { if (error.status !== 404) return reply(res, 502, { error: 'Unable to close preview.' }); }
          } else if (children.has(id)) {
            const run = runs.get(id); run.status = 'cancelled'; children.get(id).kill(); persist(run);
          }
          return reply(res, 200, { closed: true });
        }
        const previewAction = url.pathname.match(/^\/api\/admin\/previews\/([\w-]+)\/(next|inspect|stop)$/);
        if (req.method === 'POST' && (previewStart || previewAction)) {
          if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
          let body = '';
          for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 131072) return reply(res, 413, { error: 'Request too large' }); }
          let input;
          try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
          if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(res, 400, { error: 'Invalid preview request' });
          try {
            if (previewStart) {
              const flow = readRegistry().find(flow => flow.id === previewStart[1]);
              if (!flow) return reply(res, 404, { error: 'Flow not found' });
              return reply(res, 201, await previews.start(flow, input, browserless.token()));
            }
            return reply(res, 200, await previews.action(previewAction[1], previewAction[2], input));
          } catch (error) { return reply(res, error.status || 500, { error: error.status ? error.message : 'Preview unavailable.' }); }
        }
        if (req.method === 'GET' && url.pathname === '/api/admin/flows') return reply(res, 200, adminFlows());
        const flowSettingMatch = url.pathname.match(/^\/api\/admin\/flows\/([\w-]+)$/);
        if (req.method === 'PATCH' && flowSettingMatch) {
          if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
          const id = flowSettingMatch[1];
          if (!readRegistry().some(flow => flow.id === id)) return reply(res, 404, { error: 'Flow not found' });
          let body = '';
          for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 131072) return reply(res, 413, { error: 'Request too large' }); }
          let input;
          try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
          if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length || Object.keys(input).some(key => !['enabled', 'custom', 'reset', 'automation'].includes(key))) return reply(res, 400, { error: 'Invalid flow settings' });
          if ('enabled' in input && typeof input.enabled !== 'boolean') return reply(res, 400, { error: 'enabled must be a boolean' });
          if ('reset' in input && (input.reset !== true || 'custom' in input)) return reply(res, 400, { error: 'Invalid reset' });
          const settings = flowSettings();
          const previous = settings[id];
          const updated = typeof previous === 'object' && previous ? { ...previous } : { enabled: previous !== false };
          if ('enabled' in input) updated.enabled = input.enabled;
          if (input.reset) delete updated.custom;
          if ('automation' in input) {
            try { updated.automation = validateAutomation(input.automation, baseRegistry().find(flow => flow.id === id)); }
            catch (error) { return reply(res, 400, { error: error.message }); }
          }
          if ('custom' in input) {
            const custom = input.custom, base = baseRegistry().find(flow => flow.id === id);
            const limits = { name: 80, description: 1000, actionLabel: 60, website: 2048 };
            if (!custom || typeof custom !== 'object' || Array.isArray(custom) || Object.keys(custom).some(key => ![...Object.keys(limits), 'fields'].includes(key))) return reply(res, 400, { error: 'Invalid customization' });
            for (const [key, limit] of Object.entries(limits)) {
              if (key in custom && (typeof custom[key] !== 'string' || custom[key].length > limit || (key === 'name' && !custom[key].trim()))) return reply(res, 400, { error: `Invalid ${key}` });
            }
            if (custom.website) {
              try { const website = new URL(custom.website); if (!['https:', 'http:'].includes(website.protocol) || website.username || website.password) throw Error(); }
              catch { return reply(res, 400, { error: 'Website must be an HTTP or HTTPS URL' }); }
            }
            if ('fields' in custom) {
              if (!Array.isArray(custom.fields) || custom.fields.length > base.fields.length || new Set(custom.fields.map(field => field?.name)).size !== custom.fields.length) return reply(res, 400, { error: 'Invalid fields' });
              for (const field of custom.fields) {
                if (!field || !base.fields.some(item => item.name === field.name) || Object.keys(field).some(key => !['name', 'label', 'placeholder'].includes(key)) || typeof field.label !== 'string' || !field.label.trim() || field.label.length > 80 || typeof field.placeholder !== 'string' || field.placeholder.length > 200) return reply(res, 400, { error: 'Invalid field labels or placeholders' });
              }
            }
            updated.custom = { ...updated.custom, ...custom };
          }
          settings[id] = updated;
          fs.mkdirSync(path.dirname(flowSettingsFile), { recursive: true });
          const temporary = `${flowSettingsFile}.${randomUUID()}.tmp`;
          try {
            fs.writeFileSync(temporary, JSON.stringify(settings, null, 2), { mode: 0o600, flag: 'wx' });
            fs.renameSync(temporary, flowSettingsFile);
          } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
          return reply(res, 200, adminFlows());
        }
        const base = '/api/admin/browserless';
        if (req.method === 'GET' && url.pathname === base) return reply(res, 200, browserless.list());
        if (req.method === 'GET' && url.pathname === `${base}/usage`) {
          const state = browserless.list();
          const ids = state.keys.map(key => key.id);
          if (state.environmentConfigured) ids.push('environment');
          const readings = await Promise.all(ids.map(async id => {
            try { return await browserlessUsage.get(id, browserless.tokenFor(id)); }
            catch { return { status: 'unavailable' }; }
          }));
          return reply(res, 200, combineUsage(readings));
        }
        const usageMatch = url.pathname.match(/^\/api\/admin\/browserless\/(environment|[a-f0-9-]{36})\/usage$/);
        if (req.method === 'GET' && usageMatch) {
          let token;
          try { token = browserless.tokenFor(usageMatch[1]); }
          catch (error) { if (error.status) return reply(res, error.status, { error: error.message }); throw error; }
          return reply(res, 200, await browserlessUsage.get(usageMatch[1], token));
        }
        if (req.method === 'POST' && url.pathname === base) {
          if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
          let body = '';
          for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 4096) return reply(res, 413, { error: 'Request too large' }); }
          let input;
          try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
          if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(res, 400, { error: 'Invalid key' });
          try { browserless.add(input); } catch (error) { if (error.status) return reply(res, error.status, { error: error.message }); throw error; }
          return reply(res, 201, browserless.list());
        }
        if (req.method === 'POST' && url.pathname === `${base}/environment`) {
          browserless.activate(null);
          return reply(res, 200, browserless.list());
        }
        const keyMatch = url.pathname.match(/^\/api\/admin\/browserless\/([a-f0-9-]{36})(\/activate)?$/);
        if (keyMatch && ((req.method === 'POST' && keyMatch[2]) || (req.method === 'DELETE' && !keyMatch[2]))) {
          try { if (keyMatch[2]) browserless.activate(keyMatch[1]); else { browserless.remove(keyMatch[1]); browserlessUsage.forget(keyMatch[1]); } }
          catch (error) { if (error.status) return reply(res, error.status, { error: error.message }); throw error; }
          return reply(res, 200, browserless.list());
        }
        return reply(res, 404, { error: 'Not found' });
      }
      if (req.method === 'GET' && url.pathname === '/api/emailbot/capabilities') {
        if (!serviceAuthorized()) return reply(res, 403, { error: 'Integration access denied' });
        return reply(res, 200, { version: 1, confirmedCredentials: true, requestRecovery: true });
      }
      const requestLookup = url.pathname.match(/^\/api\/emailbot\/requests\/([a-zA-Z0-9_-]{16,80})$/);
      if (requestLookup) {
        if (!serviceAuthorized()) return reply(res, 403, { error: 'Integration access denied' });
        const run = [...runs.values()].find(r => r.emailbotRequestId === requestLookup[1] && r.emailbotOwner === integrationOwner);
        if (!run || req.method !== 'GET') return reply(res, 404, { error: 'Run not found' });
        return reply(res, 200, run);
      }
      const resultMatch = url.pathname.match(/^\/api\/runs\/([\w-]+)\/(result|credentials)$/);
      const accountVariablesMatch = url.pathname.match(/^\/api\/runs\/([\w-]+)\/account-variables$/);
      if (accountVariablesMatch && req.method === 'GET') {
        if (integrationRequest) return reply(res, 403, { error: 'Workspace access required' });
        const run = runs.get(accountVariablesMatch[1]);
        if (!run || run.emailbotOwner) return reply(res, 404, { error: 'Run not found' });
        if (run.status !== 'succeeded' || run.inspect) return reply(res, 409, { error: 'Run has not completed successfully' });
        const file = path.join(dataDir, run.id, 'account-variables.json');
        if (!fs.existsSync(file)) return reply(res, 200, {});
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262144) return reply(res, 409, { error: 'Invalid account variables' });
        const values = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!values || Array.isArray(values) || typeof values !== 'object' || Object.entries(values).some(([key, value]) => !/^[A-Z][A-Z0-9_]{0,63}$/.test(key) || typeof value !== 'string' || value.length > 16000)) return reply(res, 409, { error: 'Invalid account variables' });
        return reply(res, 200, values);
      }
      if (resultMatch) {
        const workspace = resultMatch[2] === 'credentials';
        if (workspace ? integrationRequest : !serviceAuthorized()) return reply(res, 403, { error: 'Access denied' });
        const run = runs.get(resultMatch[1]);
        if (!run || (workspace ? !!run.emailbotOwner : run.emailbotOwner !== integrationOwner) || req.method !== 'GET') return reply(res, 404, { error: 'Run not found' });
        if (run.status !== 'succeeded' || run.flowId !== 'inbox' || run.inspect) return reply(res, 409, { error: 'Registration not confirmed' });
        const filename = path.join(dataDir, run.id, 'inbox-credentials.json');
        let credentials;
        try {
          const stat = fs.lstatSync(filename);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) throw Error('Invalid result');
          credentials = JSON.parse(fs.readFileSync(filename, 'utf8'));
        } catch { return reply(res, 409, { error: 'Registration not confirmed' }); }
        if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials) || typeof run.variables?.INBOX_USERNAME !== 'string') return reply(res, 409, { error: 'Registration not confirmed' });
        const expected = `${run.variables.INBOX_USERNAME.toLowerCase()}@inbox.eu`;
        if (credentials.status !== 'registered' || credentials.email !== expected || typeof credentials.password !== 'string' || !credentials.password || credentials.password.length > 1024) return reply(res, 409, { error: 'Registration not confirmed' });
        return reply(res, 200, { status: 'registered', inspect: false, email: credentials.email,
          password: credentials.password,
          ...(typeof credentials.imapPassword === 'string' && credentials.imapPassword ? { imapPassword: credentials.imapPassword } : {}) });
      }
      const registry = readRegistry();
      if (req.method === 'GET' && url.pathname === '/api/flows') return reply(res, 200, listFlows());
      if (req.method === 'GET' && url.pathname === '/api/runs') return reply(res, 200, [...runs.values()].filter(ownsRun).sort((a,b) => b.startedAt.localeCompare(a.startedAt)));
      const match = url.pathname.match(/^\/api\/runs\/([\w-]+)(\/cancel)?$/);
      if (match) {
        const run = runs.get(match[1]);
        if (!run || (integrationRequest && run.emailbotOwner !== integrationOwner)) return reply(res, 404, { error: 'Run not found' });
        if (req.method === 'GET' && !match[2]) return reply(res, 200, run);
        if (req.method === 'POST' && match[2]) {
          if (children.has(run.id)) { run.status = 'cancelled'; children.get(run.id).kill(); persist(run); }
          return reply(res, 200, run);
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/runs') {
        if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, { error: 'Use application/json' });
        let body = '';
        for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 16384) return reply(res, 413, { error: 'Request too large' }); }
        let input;
        try { input = JSON.parse(body); } catch { return reply(res, 400, { error: 'Invalid JSON' }); }
        const flow = registry.find(flow => flow.id === input.flowId);
        if (!flow) return reply(res, 400, { error: 'Unknown flow' });
        const requestId = String(req.headers['x-emailbot-request'] || '');
        if (integrationRequest) {
          if (input.flowId !== 'inbox' || input.inspect !== false || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) return reply(res, 400, { error: 'Invalid integration request' });
          const prior = [...runs.values()].find(r => r.emailbotOwner === integrationOwner && r.emailbotRequestId === requestId);
          if (prior) {
            if (prior.variables.INBOX_USERNAME !== input.variables?.INBOX_USERNAME) return reply(res, 409, { error: 'Request already used' });
            return reply(res, 202, prior);
          }
        }
        if (!flowEnabled(flow.id)) return reply(res, 409, { error: 'This flow is disabled by an administrator.' });
        if (children.size >= 3) return reply(res, 409, { error: 'Three flows are already running' });
        if (!input.variables || typeof input.variables !== 'object' || Array.isArray(input.variables)) return reply(res, 400, { error: 'variables must be an object' });
        const env = { ...process.env };
        delete env.EMAILBOT_INTEGRATION_KEY;
        delete env.ADMIN_TOKEN;
        delete env.TELEGRAM_BOT_TOKEN;
        delete env.TELEGRAM_ADMIN_IDS;
        delete env.SOLANA_RPC_URL;
        const activeBrowserlessToken = browserless.token();
        if (activeBrowserlessToken) env.BROWSERLESS_TOKEN = activeBrowserlessToken;
        else delete env.BROWSERLESS_TOKEN;
        const variables = {};
        const secrets = [activeBrowserlessToken].filter(Boolean);
        for (const key of Object.keys(input.variables)) if (!flow.fields.some(f => f.name === key)) return reply(res, 400, { error: `Unknown variable: ${key}` });
        for (const field of flow.fields) {
          const value = input.variables[field.name] ?? '';
          if (typeof value !== 'string' || value.length > 1024 || (field.required && !value.trim()) || (value && field.pattern && !new RegExp(field.pattern).test(value))) return reply(res, 400, { error: `Invalid ${field.label}` });
          delete env[field.name];
          if (value) env[field.name] = value;
          if (field.secret && value) secrets.push(value);
          if (!field.secret) variables[field.name] = value;
        }
        if (input.inspect !== undefined && typeof input.inspect !== 'boolean') return reply(res, 400, { error: 'inspect must be boolean' });
        if (input.inspect && !flow.supportsInspect) return reply(res, 400, { error: 'Flow does not support inspection' });
        const id = randomUUID();
        if (telegramUser && !integrationRequest) {
          const quota = paygate.quota(telegramUser.id, runs.values(), telegram.isAdmin(telegramUser));
          if (quota.runsRemaining === 0) return reply(res, 403, { error: `Your access code's ${quota.runLimit}-run allowance is used up. Your saved accounts and mail remain available. Contact the administrator for more access.`, ...quota });
        }
        const outputDir = path.join(dataDir, id);
        fs.mkdirSync(outputDir);
        env.FLOW_OUTPUT_DIR = outputDir;
        delete env.FLOW_ACTIONS_FILE;
        if (flow.automation?.mode === 'visual') {
          env.FLOW_ACTIONS_FILE = path.join(outputDir, 'actions.json');
          fs.writeFileSync(env.FLOW_ACTIONS_FILE, JSON.stringify({ flowId: flow.id, fields: flow.fields.map(field => field.name), steps: flow.automation.steps }), { mode: 0o600 });
        }
        const run = { id, flowId: flow.id, flowName: flow.name, variables, inspect: !!input.inspect, status: 'running', startedAt: new Date().toISOString(), logs: '' };
        if (integrationRequest) { run.emailbotOwner = integrationOwner; run.emailbotRequestId = requestId; }
        else if (telegramUser) run.telegramOwner = telegramUser.id;
        runs.set(id, run); persist(run);
        const child = spawn(process.execPath, [flow.automation?.mode === 'visual' ? path.join(__dirname, 'flows', 'visual.js') : path.join(root, 'flows', flow.script), ...(input.inspect ? ['--inspect'] : [])], { cwd: root, env, windowsHide: true, shell: false });
        children.set(id, child);
        const append = text => { run.logs = (run.logs + text).slice(-100000); persist(run); };
        const stdout = redactStream(secrets, append), stderr = redactStream(secrets, append);
        child.stdout.on('data', chunk => stdout.write(chunk)); child.stderr.on('data', chunk => stderr.write(chunk));
        const timer = setTimeout(() => { run.status = 'timed_out'; child.kill(); }, timeoutMs);
        child.on('error', error => stderr.write(Buffer.from(`Runner error: ${error.message}\n`)));
        child.on('close', code => { stdout.end(); stderr.end(); clearTimeout(timer); children.delete(id); if (run.status === 'running') run.status = code === 0 ? 'succeeded' : 'failed'; run.exitCode = code; run.finishedAt = new Date().toISOString(); persist(run); notifications.enqueue(run); });
        return reply(res, 202, run);
      }
      const assets = { '/': ['index.html', 'text/html'], '/admin': ['admin.html', 'text/html'], '/admin/': ['admin.html', 'text/html'], '/admin.js': ['admin.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
      assets['/run.js'] = ['run.js', 'text/javascript'];
      assets['/mail.js'] = ['mail.js', 'text/javascript'];
      assets['/action-editor.js'] = ['action-editor.js', 'text/javascript'];
      assets['/flow-player.js'] = ['flow-player.js', 'text/javascript'];
      assets['/telegram.js'] = ['telegram.js', 'text/javascript'];
      assets['/paywall.js'] = ['paywall.js', 'text/javascript'];
      assets['/paygate-admin.js'] = ['paygate-admin.js', 'text/javascript'];
      assets['/admin-runs.js'] = ['admin-runs.js', 'text/javascript'];
      const asset = /^\/runs\/[\w-]+\/?$/.test(url.pathname) ? ['run.html', 'text/html'] : assets[url.pathname];
      if (req.method === 'GET' && asset) {
        const [name, type] = asset;
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': `default-src 'self'; img-src 'self' data: https://www.google.com https://*.gstatic.com; style-src 'self'; script-src 'self' https://telegram.org; frame-ancestors ${telegram ? 'https://web.telegram.org https://*.web.telegram.org https://telegram.org' : "'none'"}` });
        return res.end(fs.readFileSync(path.join(root, 'public', name)));
      }
      reply(res, 404, { error: 'Not found' });
    } catch (error) { console.error(error.message); if (!res.headersSent) reply(res, 500, { error: 'Internal server error' }); else res.end(); }
  });
  server.on('listening', () => { notifications.start(); if (telegram) deposits.start(); });
  return { server, stop: () => { deposits.stop(); notifications.stop(); for (const child of children.values()) child.kill(); previews.stopAll(); server.close(); } };
}
if (require.main === module) {
  if (fs.existsSync(path.join(__dirname, '.env'))) process.loadEnvFile(path.join(__dirname, '.env'));
  const app = createApp();
  const host = process.env.HOST || '127.0.0.1';
  app.server.listen(Number(process.env.PORT || 3000), host, () => console.log(`mailandrea: ${process.env.APP_ORIGIN || `http://${host}:${app.server.address().port}`}`));
  process.on('SIGINT', app.stop); process.on('SIGTERM', app.stop);
}
module.exports = { createApp };

