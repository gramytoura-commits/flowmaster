const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFlowPreview, discoverElements } = require('../flow-preview');
const flow = { id: 'fixture', fields: [{ name: 'USER', label: 'Username', required: true }, { name: 'PASSWORD', label: 'Password', secret: true }] };
const steps = [{ type: 'goto', url: 'https://example.com' }, { type: 'fill', selector: '#user', value: '{{USER}}' }];

test('discovery prefers stable attributes and ignores hidden duplicates', () => {
  const element = (attributes, shown = true) => ({
    tagName: 'INPUT', id: attributes.id || '', type: attributes.type || 'text', textContent: '',
    getAttribute: name => attributes[name] || null, getClientRects: () => shown ? [{}] : [],
  });
  const user = element({ name: 'username', placeholder: 'Username' });
  const duplicate = element({ name: 'username' }, false);
  const submit = element({ 'data-testid': 'submit', type: 'submit' });
  const nodes = [duplicate, user, submit];
  const document = { querySelectorAll: selector => {
    if (selector.includes('textarea')) return nodes;
    if (selector === 'input[name="username"]') return [duplicate, user];
    if (selector === 'input[data-testid="submit"]') return [submit];
    return [];
  } };
  const discover = new Function('document', 'CSS', 'getComputedStyle', `return (${discoverElements.toString()})();`);
  const result = discover(document, { escape: value => value }, () => ({ visibility: 'visible' }));
  assert.equal(result[0].selector, 'input[name="username"]:visible');
  assert.equal(result[1].selector, 'input[data-testid="submit"]:visible');
  assert.equal(result[1].action, 'click');
});

test('live preview advances actions, inspects controls, accepts next-step insertion and closes browser', async t => {
  const calls = []; let closed = 0;
  const page = {
    setDefaultTimeout() {}, url() { return 'https://example.com'; },
    async evaluate() { return [{ selector: '#user', label: 'Username', type: 'text', tag: 'input', action: 'fill' }]; },
    async screenshot(options) { assert.equal(options.type, 'jpeg'); assert.equal(options.fullPage, false); return Buffer.from('fixture-image'); },
    async goto(url) { calls.push(['goto', url]); },
    locator(selector) { return { filter() { return this; }, first() { return this; }, async fill(value) { calls.push(['fill', selector, value]); }, async click() { calls.push(['click', selector]); } }; },
  };
  const preview = createFlowPreview({ connect: async () => ({ contexts: () => [{ newPage: async () => page }], close: async () => { closed++; } }) });
  t.after(() => preview.stopAll());
  await assert.rejects(preview.start(flow, { steps, variables: {} }, 'token'), { status: 400 });
  await assert.rejects(preview.start(flow, { steps, variables: { USER: 'alice' } }, ''), { status: 409 });
  const state = await preview.start(flow, { steps, variables: { USER: 'alice', PASSWORD: 'secret' } }, 'token');
  assert.equal(state.next, 0); assert.equal(state.elements[0].selector, '#user');
  assert.equal(preview.list().length, 1);
  assert.equal(preview.list()[0].id, state.id);
  assert.equal(preview.list()[0].kind, 'preview');
  assert.ok(!JSON.stringify(preview.list()).includes('secret'));
  assert.equal(state.screenshot, `data:image/jpeg;base64,${Buffer.from('fixture-image').toString('base64')}`);
  assert.ok(!JSON.stringify(state).includes('secret'));
  assert.equal((await preview.action(state.id, 'next', { steps })).next, 1);
  const edited = [...steps, { type: 'click', selector: '#submit' }];
  assert.equal((await preview.action(state.id, 'next', { steps: edited })).next, 2);
  assert.deepEqual(calls[1], ['fill', '#user', 'alice']);
  const changed = [{ type: 'goto', url: 'https://other.example' }, ...edited.slice(1)];
  await assert.rejects(preview.action(state.id, 'next', { steps: changed }), { status: 409 });
  assert.equal((await preview.action(state.id, 'inspect')).next, 2);
  assert.equal((await preview.action(state.id, 'next', { steps: edited })).next, 3);
  await preview.action(state.id, 'stop'); assert.equal(closed, 1);
  assert.deepEqual(preview.list(), []);
  await assert.rejects(preview.action(state.id, 'inspect'), { status: 404 });
});

test('preview blocks overlapping steps and returns safe errors without advancing', async t => {
  let rejectAction;
  const page = { setDefaultTimeout() {}, url: () => 'about:blank', evaluate: async () => [], screenshot: async () => Buffer.from('image'), goto: () => new Promise((_, reject) => { rejectAction = reject; }) };
  const preview = createFlowPreview({ connect: async () => ({ contexts: () => [{ newPage: async () => page }], close: async () => {} }) });
  t.after(() => preview.stopAll());
  const state = await preview.start(flow, { steps, variables: { USER: 'alice' } }, 'token');
  const action = preview.action(state.id, 'next', { steps });
  await assert.rejects(preview.action(state.id, 'next', { steps }), { status: 409 });
  rejectAction(new Error('secret-provider-token'));
  const failed = await action;
  assert.equal(failed.next, 0);
  assert.match(failed.error, /Step 1 failed/);
  assert.ok(!failed.error.includes('secret-provider-token'));
  assert.equal((await preview.action(state.id, 'inspect')).next, 0);
});

test('snapshot failures do not misreport a completed action as a selector error', async t => {
  const page = { setDefaultTimeout() {}, url: () => 'https://example.com', evaluate: async () => { throw Error('navigation'); }, screenshot: async () => { throw Error('capture failed'); }, goto: async () => {} };
  const preview = createFlowPreview({ connect: async () => ({ contexts: () => [{ newPage: async () => page }], close: async () => {} }) });
  t.after(() => preview.stopAll());
  const state = await preview.start(flow, { steps, variables: { USER: 'alice' } }, 'token');
  const result = await preview.action(state.id, 'next', { steps });
  assert.equal(result.next, 1);
  assert.equal(result.error, undefined);
  assert.match(result.warning, /Screenshot unavailable/);
});
