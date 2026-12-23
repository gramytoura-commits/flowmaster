function createActionEditor(flow, save) {
  const node = (tag, text, classes = '') => { const el = document.createElement(tag); el.textContent = text; el.className = classes; return el; };
  const actions = {
    goto: ['Open URL', [['url', 'URL', 'https://example.com']]],
    fill: ['Fill input', [['selector', 'Selector', '#username'], ['value', 'Value or variable', '{{INBOX_USERNAME}}']]],
    select: ['Select option', [['selector', 'Selector', 'select'], ['value', 'Option value', 'US']]],
    extractText: ['Extract text → account variable', [['selector', 'Text element selector', '#account-id'], ['variable', 'Save as variable', 'ACCOUNT_ID']]],
    click: ['Click', [['selector', 'Selector', 'button[type="submit"]']]],
    clickIfVisible: ['Click if visible', [['selector', 'Selector', '#next'], ['unless', 'Skip when this element is visible (optional)', '#password']]],
    failIfVisible: ['Stop if element is visible', [['selector', 'Error element selector', '.error']]],
    waitFor: ['Wait for element', [['selector', 'Selector', '#success']]],
    check: ['Check checkbox', [['selector', 'Selector', '#terms']]],
    wait: ['Wait (milliseconds)', [['ms', 'Milliseconds', '1000']]],
    captcha: ['Solve CAPTCHA', []],
    ...(flow.id === 'inbox' ? { confirmAccount: ['Confirm account & save credentials', [['selector', 'Success element selector', '.error, [role="alert"]'], ['text', 'Required success text', 'Registration completed successfully! Your mailbox is ready to use.'], ['password', 'Password variable used in Fill', '{{GENERATED_PASSWORD}}']]] } : {}),
  };
  const config = flow.automation || { mode: 'script', steps: [] };
  let steps = config.steps.map(step => ({ ...step }));
  const details = node('details', '', 'mt-4 border-t border-line pt-3');
  details.append(node('summary', 'Edit browser actions', 'cursor-pointer text-sm font-semibold text-accent'));
  const form = node('form', '', 'mt-4 space-y-4');
  const fieldset = node('fieldset', '', 'min-w-0 space-y-4'); form.append(fieldset);
  const modeLabel = node('label', 'Execution mode', 'block text-xs text-muted');
  const mode = node('select', '', 'mt-2 w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink');
  for (const [value, label] of [['script', 'Original script'], ['visual', 'Visual actions']]) { const option = node('option', label); option.value = value; mode.append(option); }
  mode.value = config.mode; modeLabel.append(mode); fieldset.append(modeLabel);
  fieldset.append(node('p', 'Visual actions replace the original script for new runs. Steps run from top to bottom. Use input variables for passwords instead of typing secrets here.', 'text-xs leading-relaxed text-muted'));
  fieldset.append(node('p', `Variables: ${[...flow.fields.map(field => `{{${field.name}}}`), '{{GENERATED_PASSWORD}}', '{{ACCOUNT_PASSWORD}}'].join(', ')}`, 'text-[11px] leading-relaxed wrap-anywhere text-accent'));
  fieldset.append(node('p', 'Existing browser actions are loaded below. Original script mode keeps its recovery and inspection logic; select Visual actions to execute your edits. ACCOUNT_PASSWORD uses the supplied password or generates one.', 'text-xs leading-relaxed text-muted'));
  fieldset.append(node('p', 'Extract text saves a visible element’s text as an account variable. Use a unique uppercase name such as ACCOUNT_ID, then reuse it in later steps as {{ACCOUNT_ID}}. Values appear on the successful run’s page.', 'text-xs leading-relaxed text-muted'));
  if (flow.id === 'inbox') fieldset.append(node('p', 'Use Confirm account to verify the success message and save login credentials for Accounts and Mail. Additional extraction steps can follow it.', 'text-xs leading-relaxed text-muted'));
  const list = node('div', '', 'space-y-3'); fieldset.append(list);
  const controls = node('div', '', 'flex flex-wrap gap-2');
  const button = (text, callback) => { const el = node('button', text, 'rounded-lg border border-line px-3 py-2 text-xs hover:bg-raised disabled:opacity-40'); el.type = 'button'; el.onclick = callback; return el; };
  const add = button('+ Add action', () => { steps.push({ type: 'goto', url: '' }); draw(); });
  controls.append(add);
  controls.append(createFlowPlayer(flow, () => steps.map(step => ({ ...step })), (index, step, replace = false) => { if (replace || steps.length < 60) { steps.splice(index, replace ? 1 : 0, step); draw(); } }, actions, updated => { steps = updated; draw(); }));
  if (flow.defaultSteps?.length) controls.append(button('Restore original actions', () => {
    if (steps.length && !confirm('Replace the current draft with the original browser actions?')) return;
    steps = flow.defaultSteps.map(step => ({ ...step })); draw();
  }));
  fieldset.append(controls);
  const submit = node('button', 'Save actions', 'rounded-lg bg-[#e5edf9] px-4 py-2 text-sm font-semibold text-[#1a2534]'); submit.type = 'submit'; fieldset.append(submit);
  function draw() {
    list.replaceChildren(); add.disabled = steps.length >= 60;
    steps.forEach((step, index) => {
      const card = node('div', '', 'rounded-xl border border-line bg-surface p-3');
      const header = node('div', '', 'mb-3 flex flex-wrap items-center gap-2');
      header.append(node('span', `${index + 1}`, 'mr-auto text-xs font-semibold text-muted'));
      const up = button('↑', () => { [steps[index - 1], steps[index]] = [steps[index], steps[index - 1]]; draw(); }); up.disabled = index === 0; up.setAttribute('aria-label', `Move step ${index + 1} up`);
      const down = button('↓', () => { [steps[index + 1], steps[index]] = [steps[index], steps[index + 1]]; draw(); }); down.disabled = index === steps.length - 1; down.setAttribute('aria-label', `Move step ${index + 1} down`);
      header.append(up, down, button('Remove', () => { steps.splice(index, 1); draw(); })); card.append(header);
      const type = node('select', '', 'w-full rounded-lg border border-line bg-canvas p-2 text-sm'); type.setAttribute('aria-label', `Step ${index + 1} action`);
      for (const [value, [label]] of Object.entries(actions)) { const option = node('option', label); option.value = value; type.append(option); }
      type.value = step.type; type.onchange = () => { steps[index] = { type: type.value }; draw(); }; card.append(type);
      for (const [key, label, placeholder] of actions[step.type][1]) {
        const wrapper = node('label', label, 'mt-3 block text-xs text-muted');
        const input = node('input', '', 'mt-1.5 w-full rounded-lg border border-line bg-canvas p-2.5 text-sm text-ink');
        input.value = step[key] ?? ''; input.placeholder = placeholder; input.required = key !== 'unless'; input.maxLength = key === 'selector' ? 1000 : 2048;
        if (key === 'ms') { input.type = 'number'; input.min = 0; input.max = 60000; }
        if (key === 'variable') { input.pattern = '[A-Z][A-Z0-9_]{0,63}'; input.maxLength = 64; }
        input.oninput = () => { step[key] = key === 'ms' ? Number(input.value) : input.value; };
        wrapper.append(input); card.append(wrapper);
      }
      list.append(card);
    });
    if (!steps.length) list.append(node('p', 'No visual actions yet. Add your first step.', 'text-xs text-muted'));
  }
  form.onsubmit = async event => {
    event.preventDefault(); fieldset.disabled = true;
    try { await save({ automation: { mode: mode.value, steps } }); } finally { fieldset.disabled = false; }
  };
  draw(); details.append(form); return details;
}
