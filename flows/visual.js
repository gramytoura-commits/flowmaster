const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function executeSteps({ page, steps, variables, extracted = {}, captcha, saveAccount, log = console.log }) {
  const expand = value => value.replace(/\{\{([^{}]+)\}\}/g, (_, key) => {
    if (!variables[key]) throw Object.assign(new Error('A required action variable is empty.'), { actionReason: 'variable' });
    return variables[key];
  });
  for (const [index, step] of steps.entries()) {
    log(`Step ${index + 1}/${steps.length}: ${step.type}`);
    try {
      const locator = step.selector ? page.locator(expand(step.selector)).filter({ visible: true }).first() : null;
      switch (step.type) {
        case 'goto': await page.goto(expand(step.url), { waitUntil: 'domcontentloaded' }); break;
        case 'fill': await locator.fill(expand(step.value)); break;
        case 'select': await locator.selectOption(expand(step.value)); break;
        case 'extractText': {
          const value = (await locator.innerText()).trim();
          if (!value || value.length > 16000 || JSON.stringify({ ...extracted, [step.variable]: value }).length > 64000) throw new Error('Extracted text is empty or too large');
          variables[step.variable] = value; extracted[step.variable] = value;
          break;
        }
        case 'click': await locator.click(); break;
        case 'clickIfVisible':
          if (!(step.unless && await page.locator(expand(step.unless)).first().isVisible()) && await locator.isVisible()) await locator.click();
          break;
        case 'failIfVisible': if (await locator.isVisible()) throw new Error('Unexpected page state'); break;
        case 'check':
          try { await locator.setChecked(true); }
          catch { if (!(await locator.isChecked())) { await locator.focus(); await locator.press('Space'); if (!(await locator.isChecked())) throw Error(); } }
          break;
        case 'waitFor': await locator.waitFor({ state: 'visible' }); break;
        case 'wait': await page.waitForTimeout(step.ms); break;
        case 'captcha': await captcha(); break;
        case 'confirmAccount': {
          const expected = expand(step.text);
          await page.locator(expand(step.selector)).filter({ hasText: expected }).first().waitFor({ state: 'visible' });
          await saveAccount(expand(step.password));
          break;
        }
        default: throw new Error('Unknown action');
      }
    } catch (error) {
      const message = String(error.message || '');
      const actionReason = error.actionReason || (/Unexpected token|Error while parsing selector|InvalidSelector|not a valid selector|Unknown engine/i.test(message) ? 'selector' : error.name === 'TimeoutError' ? 'missing' : 'state');
      throw Object.assign(new Error(`Step ${index + 1} (${step.type}) failed. Check the selector, variables and page state.`), { actionReason });
    }
  }
}

async function main() {
  const plan = JSON.parse(fs.readFileSync(process.env.FLOW_ACTIONS_FILE, 'utf8'));
  const variables = Object.fromEntries(plan.fields.map(name => [name, process.env[name] || '']));
  variables.GENERATED_PASSWORD = `Aa1!${crypto.randomBytes(18).toString('base64url')}`;
  variables.ACCOUNT_PASSWORD = variables.INBOX_PASSWORD || variables.GENERATED_PASSWORD;
  const extracted = {};
  const token = process.env.BROWSERLESS_TOKEN;
  if (!token) throw new Error('BROWSERLESS_TOKEN is required.');
  const endpoint = new URL('wss://production-sfo.browserless.io/stealth');
  endpoint.searchParams.set('token', token); endpoint.searchParams.set('emulationOs', 'windows');
  let browser;
  try {
    browser = await require('playwright').chromium.connectOverCDP(endpoint.href, { timeout: 60000 });
    const context = browser.contexts()[0] || await browser.newContext();
    const page = await context.newPage(); page.setDefaultTimeout(45000);
    await executeSteps({ page, steps: plan.steps, variables, extracted,
      captcha: async () => {
        const cdp = await context.newCDPSession(page);
        try { const result = await cdp.send('Browserless.solveCaptcha', { wait: true }); if (result.found !== false && result.solved !== true) throw Error(); }
        finally { await cdp.detach(); }
      },
      saveAccount: async password => {
        if (plan.flowId !== 'inbox' || !variables.INBOX_USERNAME) throw Error();
        fs.writeFileSync(path.join(process.env.FLOW_OUTPUT_DIR, 'inbox-credentials.json'), JSON.stringify({ status: 'registered', email: `${variables.INBOX_USERNAME.toLowerCase()}@inbox.eu`, password }), { mode: 0o600 });
        console.log('Account confirmed. Credentials saved.');
      },
    });
    if (Object.keys(extracted).length) fs.writeFileSync(path.join(process.env.FLOW_OUTPUT_DIR, 'account-variables.json'), JSON.stringify(extracted, null, 2), { mode: 0o600 });
    console.log('Visual actions completed.');
  } catch (error) {
    if (/^Step \d+/.test(error.message)) throw error;
    throw new Error('Visual flow could not complete. Check the browser connection and action configuration.');
  } finally { if (browser) await browser.close().catch(() => {}); }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { executeSteps };
