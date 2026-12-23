const { randomUUID, randomBytes } = require('node:crypto');
const { validateAutomation } = require('./flow-actions');
const { executeSteps } = require('./flows/visual');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Runs in the browser. Prefer stable attributes over a full positional DOM path.
function discoverElements() {
  const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && el.type !== 'hidden';
  const attribute = (name, value) => `[${name}="${CSS.escape(value)}"]`;
  const unique = (selector, target) => {
    const matches = [...document.querySelectorAll(selector)].filter(visible);
    return matches.length === 1 && matches[0] === target;
  };
  function stable(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id) { const selector = `#${CSS.escape(el.id)}`; if (unique(selector, el)) return selector; }
    for (const name of ['data-testid', 'data-test', 'data-qa', 'name', 'aria-label', 'placeholder']) {
      const value = el.getAttribute(name);
      if (!value) continue;
      const selector = `${tag}${attribute(name, value)}`;
      if (unique(selector, el)) return selector;
      if (el.getAttribute('type')) {
        const typed = `${selector}${attribute('type', el.getAttribute('type'))}`;
        if (unique(typed, el)) return typed;
      }
    }
    return null;
  }
  return [...document.querySelectorAll('input,textarea,select,button,a[href],[role="button"],[role="checkbox"]')].filter(visible).slice(0, 100).map(el => {
    const tag = el.tagName.toLowerCase(), type = el.getAttribute('type') || tag;
    let selector = stable(el);
    if (!selector) {
      const parts = []; let current = el;
      while (current && current !== document.documentElement) {
        if (current !== el) { const anchor = stable(current); if (anchor) { parts.unshift(anchor); break; } }
        const siblings = [...current.parentElement.children].filter(node => node.tagName === current.tagName);
        parts.unshift(`${current.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(current) + 1})`); current = current.parentElement;
      }
      selector = parts.join(' > ');
    }
    // Exclude hidden duplicates in the actual Playwright locator as well.
    selector += ':visible';
    const label = el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.getAttribute('placeholder') || el.textContent || el.getAttribute('name') || type;
    const unsupported = ['file', 'range', 'color'].includes(type);
    return { selector, label: label.trim().slice(0, 160), tag, type, disabled: !!el.disabled || !!el.readOnly || unsupported || selector.length > 1000,
      action: type === 'checkbox' || el.getAttribute('role') === 'checkbox' ? 'check' : ['input', 'textarea'].includes(tag) && !['submit', 'button', 'reset', 'image', 'radio'].includes(type) ? 'fill' : tag === 'select' ? 'select' : 'click',
      options: tag === 'select' ? [...el.options].slice(0, 50).map(option => ({ label: option.textContent.slice(0, 100), value: option.value.slice(0, 200) })) : undefined };
  });
}

function createFlowPreview({ connect = url => require('playwright').chromium.connectOverCDP(url, { timeout: 45000 }), ttl = 600000 } = {}) {
  const sessions = new Map();
  let starting = false;
  async function stop(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id); clearTimeout(session.timer);
    await session.browser.close().catch(() => {});
  }
  async function snapshot(session) {
    let elements = [], image, warning = '';
    try { elements = await session.page.evaluate(discoverElements); }
    catch { warning = 'The page is changing. Use Inspect page to refresh its controls.'; }
    try { image = await session.page.screenshot({ type: 'jpeg', quality: 65, fullPage: false, timeout: 10000 }); }
    catch { warning += ' Screenshot unavailable; use Inspect page to try again.'; }
    return { id: session.id, next: session.next, total: session.steps.length, variables: session.extracted, url: session.page.url(), screenshot: image ? `data:image/jpeg;base64,${image.toString('base64')}` : null, elements, warning, note: 'Visible elements from the main page. Embedded frames may require custom selectors.' };
  }
  return {
    list() {
      return [...sessions.values()].map(session => ({ id: session.id, kind: 'preview', name: session.flow.name, startedAt: session.startedAt, status: session.busy ? 'Running action' : 'Ready', progress: `${session.next}/${session.steps.length} steps` }));
    },
    async start(flow, input, token) {
      if (starting || sessions.size >= 2) throw fail('Close an existing preview before starting another.', 409);
      if (!token) throw fail('Configure a Browserless key first.', 409);
      const { steps } = validateAutomation({ mode: 'visual', steps: input.steps }, flow);
      if (!input.variables || typeof input.variables !== 'object' || Array.isArray(input.variables)) throw fail('Enter the flow inputs.');
      const variables = {};
      for (const field of flow.fields) {
        const value = input.variables[field.name] ?? '';
        if (typeof value !== 'string' || value.length > 1024 || (field.required && !value.trim()) || (value && field.pattern && !new RegExp(field.pattern).test(value))) throw fail(`Invalid ${field.label}`);
        variables[field.name] = value;
      }
      variables.GENERATED_PASSWORD = `Aa1!${randomBytes(18).toString('base64url')}`;
      variables.ACCOUNT_PASSWORD = variables.INBOX_PASSWORD || variables.GENERATED_PASSWORD;
      const endpoint = new URL('wss://production-sfo.browserless.io/stealth'); endpoint.searchParams.set('token', token); endpoint.searchParams.set('emulationOs', 'windows');
      starting = true; let browser, sessionId;
      try {
        browser = await connect(endpoint.href);
        const context = browser.contexts()[0] || await browser.newContext();
        const page = await context.newPage(); page.setDefaultTimeout(30000);
        const id = randomUUID();
        sessionId = id;
        const session = { id, browser, context, page, flow, variables, extracted: {}, steps, next: 0, busy: false, startedAt: new Date().toISOString() };
        session.timer = setTimeout(() => stop(id), ttl); session.timer.unref?.(); sessions.set(id, session);
        browser.on?.('disconnected', () => { clearTimeout(session.timer); sessions.delete(id); });
        return await snapshot(session);
      } catch { if (sessionId) await stop(sessionId); else if (browser) await browser.close().catch(() => {}); throw fail('Could not open the Browserless preview.', 502); }
      finally { starting = false; }
    },
    async action(id, operation, input = {}) {
      const session = sessions.get(id);
      if (!session) throw fail('Preview expired or closed. Start a new preview.', 404);
      if (operation === 'stop') { await stop(id); return { closed: true }; }
      if (session.busy) throw fail('A preview step is already running.', 409);
      session.busy = true;
      try {
        if (operation === 'next') {
          // The editor can insert actions after inspecting a page. Completed steps are immutable.
          const { steps } = validateAutomation({ mode: 'visual', steps: input.steps }, session.flow);
          if (JSON.stringify(steps.slice(0, session.next)) !== JSON.stringify(session.steps.slice(0, session.next))) throw fail('Completed steps changed. Restart the preview to replay them.', 409);
          session.steps = steps;
          if (session.next >= steps.length) return await snapshot(session);
          await executeSteps({ page: session.page, steps: [steps[session.next]], variables: session.variables, extracted: session.extracted, log() {},
            captcha: async () => {
              const cdp = await session.context.newCDPSession(session.page);
              try { const result = await cdp.send('Browserless.solveCaptcha', { wait: true }); if (result.found !== false && result.solved !== true) throw Error(); }
              finally { await cdp.detach(); }
            },
            saveAccount: async () => {},
          });
          session.next++;
        }
        return await snapshot(session);
      } catch (error) {
        if (error.status) throw error;
        const reasons = { selector: 'The selector syntax is invalid.', missing: 'The element was not visible or ready before the timeout.', variable: 'A required input variable is empty.', state: 'The element cannot perform this action in its current state.' };
        const message = `Step ${session.next + 1} failed. ${reasons[error.actionReason] || 'The page or element changed.'} Choose a current control below or edit the step, then retry.`;
        return { ...await snapshot(session), error: message };
      } finally { session.busy = false; }
    },
    stopAll() { return Promise.all([...sessions.keys()].map(stop)); },
  };
}
module.exports = { createFlowPreview, discoverElements };
