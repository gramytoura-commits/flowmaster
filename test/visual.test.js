const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateAutomation } = require('../flow-actions');
const { executeSteps } = require('../flows/visual');
const flow = { id: 'inbox', fields: [{ name: 'INBOX_USERNAME' }, { name: 'INBOX_PASSWORD', secret: true }] };

test('extracted text is reusable in later actions and kept out of logs', async () => {
  const extraction = { type: 'extractText', selector: '#account-id', variable: 'ACCOUNT_ID' };
  const fill = { type: 'fill', selector: '#reference', value: '{{ACCOUNT_ID}}' };
  const { steps } = validateAutomation({ mode: 'visual', steps: [extraction, fill] }, flow);
  for (const invalid of [[fill, extraction], [extraction, extraction], [{ ...extraction, variable: 'INBOX_PASSWORD' }]]) {
    assert.throws(() => validateAutomation({ mode: 'visual', steps: invalid }, flow), { status: 400 });
  }
  const variables = {}, extracted = {}, logs = [], filled = [];
  const page = { locator: () => ({ filter() { return this; }, first() { return this; }, innerText: async () => '  private-account-id\n', fill: async value => filled.push(value) }) };
  await executeSteps({ page, steps, variables, extracted, log: value => logs.push(value) });
  assert.deepEqual(extracted, { ACCOUNT_ID: 'private-account-id' });
  assert.deepEqual(filled, ['private-account-id']);
  assert.ok(!logs.join('').includes('private-account-id'));
});

test('all built-in flows expose valid existing browser actions', () => {
  const defaults = require('../flows/action-defaults.json');
  for (const registered of require('../flows/registry.json')) {
    const steps = defaults[registered.id];
    assert.ok(steps.length > 0);
    assert.deepEqual(validateAutomation({ mode: 'visual', steps }, registered).steps, steps);
  }
  assert.ok(defaults.inbox.some(step => step.type === 'clickIfVisible' && step.unless));
  assert.ok(defaults.inbox.some(step => step.type === 'confirmAccount'));
});

test('visual actions validate supported steps and variable references', () => {
  for (const value of [
    { mode: 'visual', steps: [] }, { mode: 'visual', steps: [{ type: 'eval' }] },
    { mode: 'visual', steps: [{ type: 'goto', url: 'file:///secret' }] },
    { mode: 'visual', steps: [{ type: 'fill', selector: '#user', value: '{{ADMIN_TOKEN}}' }] },
    { mode: 'visual', steps: [{ type: 'wait', ms: 60001 }] },
    { mode: 'visual', steps: [{ type: 'confirmAccount', selector: '.success', text: 'Done', password: '{{GENERATED_PASSWORD}}' }] },
  ]) assert.throws(() => validateAutomation(value, flow), { status: 400 });
  assert.deepEqual(validateAutomation({ mode: 'script', steps: [] }, flow), { mode: 'script', steps: [] });
});

test('visual runner executes edited actions in order, resolves variables, and saves only after success assertion', async () => {
  const calls = [], logs = [];
  const page = {
    async goto(url) { calls.push(['goto', url]); },
    async waitForTimeout(ms) { calls.push(['wait', ms]); },
    locator(selector) {
      const locator = {
        first() { return this; }, filter(options) { if ('hasText' in options) calls.push(['assert', options.hasText]); return this; },
        async fill(value) { calls.push(['fill', selector, value]); }, async click() { calls.push(['click', selector]); },
        async setChecked(value) { calls.push(['check', selector, value]); }, async waitFor() { calls.push(['visible', selector]); },
      }; return locator;
    },
  };
  const { steps } = validateAutomation({ mode: 'visual', steps: [
    { type: 'goto', url: 'https://example.com/signup' }, { type: 'captcha' },
    { type: 'fill', selector: '#user', value: '{{INBOX_USERNAME}}' },
    { type: 'fill', selector: '#password', value: '{{GENERATED_PASSWORD}}' },
    { type: 'check', selector: '#terms' }, { type: 'click', selector: '#submit' },
    { type: 'wait', ms: 10 }, { type: 'waitFor', selector: '.success' },
    { type: 'confirmAccount', selector: '.success', text: 'Registered', password: '{{GENERATED_PASSWORD}}' },
  ] }, flow);
  await executeSteps({ page, steps, variables: { INBOX_USERNAME: 'alice', GENERATED_PASSWORD: 'secret' }, captcha: async () => calls.push(['captcha']), saveAccount: async password => calls.push(['save', password]), log: value => logs.push(value) });
  assert.deepEqual(calls[2], ['fill', '#user', 'alice']);
  assert.deepEqual(calls.at(-1), ['save', 'secret']);
  assert.deepEqual(calls.at(-3), ['assert', 'Registered']);
  assert.ok(!logs.join('').includes('secret'));
  let saved = false;
  page.locator = () => { throw Error('provider error containing secret'); };
  await assert.rejects(executeSteps({ page, steps: [steps.at(-1)], variables: {}, saveAccount: () => { saved = true; }, log() {} }), error => !error.message.includes('secret'));
  assert.equal(saved, false);
});
