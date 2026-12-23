function createFlowPlayer(flow, getSteps, insertStep, actions, setSteps) {
  const node = (tag, text, classes = '') => { const el = document.createElement(tag); el.textContent = text; el.className = classes; return el; };
  const trigger = node('button', '▶ Play / inspect', 'rounded-lg border border-[#33537c] px-3 py-2 text-xs text-accent'); trigger.type = 'button';
  trigger.onclick = () => {
    let id = null, nextIndex = 0, playing = false, working = false, closed = false;
    const dialog = node('dialog', '', 'm-auto max-h-[90dvh] w-[850px] max-w-[calc(100%-24px)] overflow-auto rounded-2xl border border-line bg-surface p-5 text-ink backdrop:bg-black/70 sm:p-7');
    const header = node('div', '', 'flex items-center justify-between gap-4');
    const button = (text, action) => { const el = node('button', text, 'rounded-lg border border-line px-3 py-2 text-xs hover:bg-raised disabled:opacity-40'); el.type = 'button'; el.onclick = action; return el; };
    const close = button('Close', () => dialog.close());
    header.append(node('h2', `${flow.name} · Live preview`, 'text-lg font-semibold'), close); dialog.append(header);
    dialog.setAttribute('aria-label', `${flow.name} live preview`);
    dialog.append(node('p', 'Actions run on the real website. Preview sessions expire after 10 minutes. Account results are not imported into Accounts/Mail during preview.', 'mt-3 text-xs leading-relaxed text-muted'));
    const inputs = node('form', '', 'mt-5 grid gap-3 sm:grid-cols-2');
    const variables = {};
    for (const field of flow.fields) {
      const label = node('label', field.label, 'block text-xs text-muted');
      const input = node('input', '', 'mt-2 w-full rounded-lg border border-line bg-canvas p-2.5 text-sm text-ink');
      input.type = field.secret ? 'password' : 'text'; input.required = !!field.required; input.maxLength = 1024; input.autocomplete = 'off';
      if (field.pattern) input.pattern = field.pattern;
      input.placeholder = field.placeholder || ''; variables[field.name] = input;
      label.append(input); inputs.append(label);
    }
    dialog.append(inputs);
    function randomizeDetails() {
      if (id || working) return;
      const random = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');
      const username = `user${random().slice(0, 12)}`;
      for (const field of flow.fields) {
        const value = field.secret ? `Aa1!${random()}` : field.type === 'email' || /EMAIL$/.test(field.name) ? `${username}@example.com` : username;
        variables[field.name].value = value;
      }
    }
    const randomize = button('↻ Randomize details', randomizeDetails);
    randomize.classList.add('mt-3'); dialog.append(randomize);
    if (flow.fields.some(field => field.type === 'email' || /EMAIL$/.test(field.name))) dialog.append(node('p', 'Random email addresses use example.com. Enter your own address if the flow needs email verification.', 'mt-2 text-xs text-muted'));
    randomizeDetails();
    const toolbar = node('div', '', 'my-5 flex flex-wrap gap-2');
    const status = node('p', 'Start a browser, then play or advance one action at a time.', 'mb-3 text-sm text-accent'); status.setAttribute('role', 'status');
    const error = node('p', '', 'mb-3 text-sm text-[#ffafb6] empty:hidden'); error.setAttribute('role', 'alert');
    const url = node('p', '', 'mb-3 text-xs text-muted wrap-anywhere');
    const currentAction = node('p', '', 'mb-3 font-mono text-xs text-muted wrap-anywhere');
    const extracted = node('div', '', 'mb-4 space-y-2');
    const screenshot = document.createElement('img');
    screenshot.alt = 'Current browser page screenshot';
    screenshot.className = 'mb-5 block max-h-[480px] w-full rounded-xl border border-line bg-canvas object-contain';
    screenshot.hidden = true;
    const elements = node('div', '', 'grid gap-3 sm:grid-cols-2');
    let elementButtons = [];
    const editor = node('details', '', 'mb-5 rounded-xl border border-line bg-canvas p-4');
    editor.append(node('summary', 'Customize steps', 'cursor-pointer font-semibold text-accent'));
    editor.append(node('p', 'Edits update the editor draft immediately. Close preview and Save actions to keep them. Completed steps are locked for this session; open a new preview to replay changes.', 'my-3 text-xs text-muted'));
    const stepFields = node('fieldset', '', 'min-w-0 space-y-3'); editor.append(stepFields);
    function editSteps(update) {
      if (working || playing) return;
      const draft = getSteps(); update(draft); setSteps(draft);
      error.textContent = ''; drawSteps(); controls();
      currentAction.textContent = getSteps()[nextIndex]?.selector ? `Current selector: ${getSteps()[nextIndex].selector}` : '';
    }
    function drawSteps() {
      stepFields.replaceChildren();
      const draft = getSteps();
      draft.forEach((step, index) => {
        const card = node('details', '', 'rounded-lg border border-line bg-surface p-3'); card.open = index === nextIndex;
        card.append(node('summary', `${index + 1} · ${actions[step.type][0]}${index < nextIndex ? ' · Completed' : index === nextIndex ? ' · Next' : ''}`, 'cursor-pointer text-sm'));
        const fields = node('fieldset', '', 'mt-3 space-y-3'); fields.disabled = index < nextIndex;
        const type = node('select', '', 'w-full rounded-lg border border-line bg-canvas p-2 text-sm'); type.setAttribute('aria-label', `Step ${index + 1} action`);
        for (const [value, [label]] of Object.entries(actions)) { const option = node('option', label); option.value = value; type.append(option); }
        type.value = step.type;
        type.onchange = () => editSteps(items => { items[index] = { type: type.value }; });
        fields.append(type);
        for (const [key, label, placeholder] of actions[step.type][1]) {
          const wrapper = node('label', label, 'block text-xs text-muted');
          const input = node('input', '', 'mt-1 w-full rounded-lg border border-line bg-canvas p-2 text-sm text-ink');
          input.value = step[key] ?? ''; input.placeholder = placeholder; input.maxLength = key === 'selector' ? 1000 : 2048;
          if (key === 'ms') { input.type = 'number'; input.min = 0; input.max = 60000; }
          if (key === 'variable') { input.pattern = '[A-Z][A-Z0-9_]{0,63}'; input.maxLength = 64; }
          input.oninput = () => {
            if (working || playing || index < nextIndex) return;
            const updated = getSteps(); updated[index][key] = key === 'ms' ? Number(input.value) : input.value; setSteps(updated);
            error.textContent = '';
            currentAction.textContent = updated[nextIndex]?.selector ? `Current selector: ${updated[nextIndex].selector}` : '';
          };
          wrapper.append(input); fields.append(wrapper);
        }
        const row = node('div', '', 'flex flex-wrap gap-2');
        const up = button('↑ Move up', () => editSteps(items => { [items[index - 1], items[index]] = [items[index], items[index - 1]]; })); up.disabled = index <= nextIndex;
        const down = button('↓ Move down', () => editSteps(items => { [items[index + 1], items[index]] = [items[index], items[index + 1]]; })); down.disabled = index === draft.length - 1;
        row.append(up, down, button('Remove', () => editSteps(items => items.splice(index, 1)))); fields.append(row); card.append(fields); stepFields.append(card);
      });
      const add = button('+ Add next action', () => editSteps(items => items.splice(nextIndex, 0, { type: 'click', selector: '' })));
      add.disabled = draft.length >= 60; stepFields.append(add);
    }
    const post = (path, body = {}) => request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, '/api/admin');
    function controls() {
      refreshTargets();
      for (const { button, unavailable, adds } of elementButtons) button.disabled = unavailable || working || playing || (adds && getSteps().length >= 60);
      rescan.disabled = working || !id || playing;
      stepFields.disabled = working || playing;
      start.disabled = working || !!id;
      next.disabled = working || !id || playing || nextIndex >= getSteps().length;
      play.disabled = working || !id || playing || nextIndex >= getSteps().length;
      randomize.disabled = working || !!id;
      until.disabled = working || !id || playing || Number(target.value) <= nextIndex;
      target.disabled = working || playing;
      inspect.disabled = working || !id || playing;
      pause.disabled = !playing;
      for (const input of Object.values(variables)) input.disabled = !!id || working;
    }
    function render(state) {
      if (closed) return;
      nextIndex = state.next; url.textContent = state.url;
      drawSteps();
      screenshot.hidden = !state.screenshot;
      if (state.screenshot) screenshot.src = state.screenshot;
      else screenshot.removeAttribute('src');
      status.textContent = `Completed ${nextIndex} of ${getSteps().length} actions · ${nextIndex < getSteps().length ? `Next: ${getSteps()[nextIndex].type}` : 'Finished'}`;
      currentAction.textContent = getSteps()[nextIndex]?.selector ? `Current selector: ${getSteps()[nextIndex].selector}` : '';
      extracted.replaceChildren();
      for (const [name, value] of Object.entries(state.variables || {})) extracted.append(node('p', `${name}: ${value}`, 'rounded-lg border border-line bg-canvas p-3 text-xs whitespace-pre-wrap wrap-anywhere'));
      if (state.warning) status.textContent += ` · ${state.warning}`;
      elements.replaceChildren();
      elementButtons = [];
      for (const item of state.elements) {
        const card = node('div', '', 'min-w-0 rounded-xl border border-line bg-canvas p-3');
        card.append(node('strong', item.label || item.type, 'block text-sm wrap-anywhere'), node('p', `${item.tag} · ${item.type}${item.disabled ? ' · Disabled' : ''}`, 'mt-1 text-xs text-muted'), node('code', item.selector, 'mt-2 block text-[10px] text-muted wrap-anywhere'));
        let value;
        if (item.action === 'fill') {
          value = node('input', '', 'mt-3 w-full rounded-lg border border-line bg-surface p-2 text-xs'); value.placeholder = 'Value or {{VARIABLE}}'; value.setAttribute('aria-label', `Value for ${item.label}`);
          if (item.type === 'password') value.value = '{{ACCOUNT_PASSWORD}}'; card.append(value);
        } else if (item.action === 'select') {
          value = node('select', '', 'mt-3 w-full rounded-lg border border-line bg-surface p-2 text-xs'); value.setAttribute('aria-label', `Option for ${item.label}`);
          for (const option of item.options || []) { const el = node('option', option.label); el.value = option.value; value.append(el); } card.append(value);
        }
        const add = button(`+ Add ${item.action} as next step`, () => {
          if (working || playing) return;
          if (getSteps().length >= 60) { error.textContent = 'A flow can contain up to 60 steps. Remove a step before adding another.'; return; }
          if (value && !value.value) { value.focus(); return; }
          const step = { type: item.action, selector: item.selector };
          if (value) step.value = value.value;
          insertStep(nextIndex, step);
          drawSteps();
          currentAction.textContent = `Current selector: ${step.selector}`;
          status.textContent = `Added ${item.action} at step ${nextIndex + 1}. Press Next step to execute it.`; controls();
        });
        elementButtons.push({ button: add, unavailable: item.disabled, adds: true });
        add.classList.add('mt-3'); card.append(add); elements.append(card);
        if (nextIndex < getSteps().length && getSteps()[nextIndex].type === item.action) {
          const replace = button('Use selector for current step', () => {
            if (working || playing) return;
            insertStep(nextIndex, { ...getSteps()[nextIndex], selector: item.selector }, true);
            drawSteps();
            currentAction.textContent = `Current selector: ${item.selector}`;
            error.textContent = ''; status.textContent = `Updated step ${nextIndex + 1}. Press Next step to retry.`;
          });
          elementButtons.push({ button: replace, unavailable: item.disabled }); replace.classList.add('mt-2'); card.append(replace);
        }
      }
      if (!state.elements.length) elements.append(node('p', 'No visible controls yet. Run the next navigation step or inspect again after the page loads.', 'text-sm text-muted'));
      controls();
    }
    async function perform(operation) {
      if (working || !id) return false;
      working = true; error.textContent = ''; controls();
      try {
        const state = await post(`/previews/${id}/${operation}`, operation === 'next' ? { steps: getSteps() } : {});
        if (state.error) playing = false;
        render(state);
        if (state.error) { error.textContent = state.error; return false; }
        return true;
      } catch (issue) { playing = false; error.textContent = issue.message; return false; }
      finally { working = false; controls(); }
    }
    const start = button('Start browser', async () => {
      if (!inputs.reportValidity() || working) return;
      working = true; error.textContent = ''; controls();
      const values = Object.fromEntries(Object.entries(variables).map(([key, input]) => [key, input.value]));
      try {
        const state = await post(`/flows/${flow.id}/preview`, { steps: getSteps(), variables: values });
        if (closed) { await post(`/previews/${state.id}/stop`); return; }
        id = state.id; for (const field of flow.fields) if (field.secret) variables[field.name].value = '';
        render(state);
      } catch (issue) { error.textContent = issue.message; }
      finally { working = false; controls(); }
    });
    inputs.onsubmit = event => { event.preventDefault(); start.click(); };
    const next = button('Next step →', () => perform('next'));
    async function playThrough(stopAt) {
      if (working || playing || !id || stopAt <= nextIndex) return;
      playing = true; controls();
      while (playing && !closed && nextIndex < Math.min(stopAt, getSteps().length)) { if (!(await perform('next'))) break; }
      playing = false; controls();
      if (!closed && !error.textContent && nextIndex === stopAt) status.textContent = `Stopped after step ${nextIndex}. Inspect the page or continue with Next step.`;
    }
    const play = button('▶ Play remaining', () => playThrough(getSteps().length));
    const targetLabel = node('label', 'Stop after step', 'flex items-center gap-2 text-xs text-muted');
    const target = node('select', '', 'min-w-0 max-w-[240px] rounded-lg border border-line bg-canvas p-2 text-xs text-ink');
    function refreshTargets() {
      const previous = target.value;
      target.replaceChildren();
      getSteps().forEach((step, index) => {
        const option = node('option', `${index + 1} · ${step.type}`); option.value = String(index + 1); target.append(option);
      });
      target.value = previous && Number(previous) <= getSteps().length ? previous : String(getSteps().length);
    }
    refreshTargets();
    target.onfocus = refreshTargets;
    target.onchange = controls;
    targetLabel.append(target);
    const until = button('▶ Play until step', () => playThrough(Number(target.value)));
    const pause = button('Pause', () => { playing = false; status.textContent = 'Pausing after the current action…'; controls(); });
    const inspect = button('Inspect page', () => perform('inspect'));
    const rescan = button('↻ Rescan buttons & inputs', () => perform('inspect'));
    const elementHeader = node('div', '', 'mb-3 flex flex-wrap items-center justify-between gap-3');
    elementHeader.append(node('h3', 'Visible inputs & buttons', 'font-semibold'), rescan);
    toolbar.append(start, next, play, targetLabel, until, pause, inspect); dialog.append(toolbar, status, currentAction, error, editor, extracted, url, screenshot, elementHeader, elements, node('p', 'Main-page controls only. Elements inside embedded frames need custom selectors.', 'mt-4 text-xs text-muted'));
    const forceClose = () => dialog.close();
    document.addEventListener('preview-close', forceClose);
    dialog.addEventListener('close', () => {
      closed = true; playing = false; const current = id; id = null;
      document.removeEventListener('preview-close', forceClose);
      for (const input of Object.values(variables)) input.value = '';
      screenshot.removeAttribute('src');
      dialog.remove(); if (current) post(`/previews/${current}/stop`).catch(() => {});
    });
    document.body.append(dialog); drawSteps(); controls(); dialog.showModal();
  };
  return trigger;
}
