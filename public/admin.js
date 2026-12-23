const $ = id => document.getElementById(id);
let accessKey = '', busy = false;
let combinedVersion = 0;
let browserVersion = 0;
async function loadBrowsers() {
  if ($('admin-content').hidden) return;
  const version = ++browserVersion;
  $('refresh-browsers').disabled = true;
  try {
    const browsers = await request('/browsers', {}, '/api/admin');
    if (version !== browserVersion || $('admin-content').hidden) return;
    $('browser-status').textContent = browsers.length ? `${browsers.length} active · Refreshes every 5 seconds` : 'No active browsers.';
    $('browser-list').replaceChildren();
    for (const browser of browsers) {
      const card = document.createElement('div'); card.className = 'rounded-xl border border-line bg-canvas p-4';
      const name = document.createElement('h3'); name.className = 'text-sm font-semibold'; name.textContent = browser.name;
      const meta = document.createElement('p'); meta.className = 'mt-2 text-xs text-muted'; meta.textContent = `${browser.kind === 'preview' ? 'Live preview' : 'Flow run'} · ${browser.status} · ${browser.progress} · ${new Date(browser.startedAt).toLocaleTimeString()}`;
      const close = document.createElement('button'); close.type = 'button'; close.className = 'mt-3 rounded-lg border border-line px-3 py-2 text-xs text-[#ffafb6]'; close.textContent = 'Close';
      close.onclick = async () => {
        close.disabled = true;
        try { await request(`/browsers/${browser.kind}/${encodeURIComponent(browser.id)}`, { method: 'DELETE' }, '/api/admin'); await loadBrowsers(); }
        catch (error) { $('browser-status').textContent = error.message; close.disabled = false; }
      };
      card.append(name, meta, close); $('browser-list').append(card);
    }
  } catch (error) { if (version === browserVersion && !$('admin-content').hidden) $('browser-status').textContent = error.message; }
  finally { if (version === browserVersion) $('refresh-browsers').disabled = false; }
}
document.addEventListener('DOMContentLoaded', () => {
  $('refresh-browsers').onclick = loadBrowsers;
  setInterval(() => { if (!document.hidden && !$('admin-content').hidden) loadBrowsers(); }, 5000);
});

async function loadCombined() {
  const version = ++combinedVersion;
  $('refresh-combined').disabled = true;
  $('combined-status').textContent = 'Loading balances…';
  for (const field of ['remaining', 'used', 'allowance']) $(`combined-${field}`).textContent = '—';
  try {
    const total = await request('/usage');
    if (version !== combinedVersion || $('admin-content').hidden) return;
    const format = value => value === null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
    for (const field of ['remaining', 'used', 'allowance']) $(`combined-${field}`).textContent = format(total[field]);
    $('combined-title').textContent = total.status === 'partial' ? 'Combined usage · partial balance' : 'Combined usage';
    const scope = `${total.accountCount} unique ${total.accountCount === 1 ? 'account' : 'accounts'} · ${total.keyCount} ${total.keyCount === 1 ? 'key' : 'keys'}`;
    $('combined-status').textContent = total.status === 'empty' ? 'Add a Browserless key to see your combined balance.'
      : total.status === 'unavailable' ? 'Balance unavailable. Check your keys and try refreshing.'
      : `${scope}${total.status === 'partial' ? ` · Partial totals: ${total.unavailableKeys} keys unavailable, ${total.unreportedAccounts} accounts with incomplete unit data.` : ' · Combined current-period balances.'}`;
  } catch (error) { if (version === combinedVersion) $('combined-status').textContent = error.message; }
  finally { if (version === combinedVersion) $('refresh-combined').disabled = false; }
}

function displayUsage(box, usage) {
  box.replaceChildren();
  const heading = document.createElement('p'); heading.className = 'text-sm font-semibold';
  if (usage.status !== 'ok') {
    heading.textContent = usage.status === 'not_metered' ? 'No unit balance' : 'Usage unavailable';
    const message = document.createElement('p'); message.className = 'mt-1 text-xs leading-relaxed text-muted'; message.textContent = usage.message;
    box.append(heading, message);
  } else {
    const number = value => value === null ? 'Not reported' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
    heading.className = 'text-lg font-semibold text-accent';
    heading.textContent = usage.remaining === null ? 'Remaining units not reported' : `${number(Math.max(0, usage.remaining))} units left`;
    const details = document.createElement('p'); details.className = 'mt-1 text-xs text-muted';
    details.textContent = `${number(usage.used)} used · ${number(usage.allowance)} included`;
    box.append(heading, details);
    if (usage.allowance > 0 && usage.used !== null) {
      const progress = document.createElement('progress'); progress.className = 'mt-3 h-2 w-full overflow-hidden rounded-full accent-accent';
      progress.max = usage.allowance; progress.value = Math.max(0, Math.min(usage.used, usage.allowance)); progress.setAttribute('aria-label', 'Account units used');
      box.append(progress);
    }
    const period = document.createElement('p'); period.className = 'mt-2 text-[11px] text-muted';
    period.textContent = `${usage.plan || 'Browserless account'}${usage.periodEnd ? ` · Period ends ${new Date(usage.periodEnd).toLocaleDateString()}` : ''}`;
    box.append(period);
  }
  if (usage.checkedAt) {
    const checked = document.createElement('p'); checked.className = 'mt-2 text-[10px] text-muted'; checked.textContent = `Checked ${new Date(usage.checkedAt).toLocaleTimeString()} · Account-wide`;
    box.append(checked);
  }
}

function usagePanel(id, container) {
  container.replaceChildren();
  const result = document.createElement('div'); result.className = 'rounded-lg bg-canvas/60 p-3';
  const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'mt-2 rounded-lg px-2 py-1 text-[11px] text-accent hover:bg-raised'; refresh.textContent = 'Refresh usage';
  const load = async () => {
    refresh.disabled = true; result.textContent = 'Loading usage…';
    try {
      const usage = await request(`/${id}/usage`);
      if (container.isConnected && !$('admin-content').hidden) displayUsage(result, usage);
    } catch (error) { if (container.isConnected) { result.textContent = error.message; result.className = 'text-xs text-muted'; } }
    finally { refresh.disabled = false; }
  };
  refresh.onclick = load;
  container.append(result, refresh);
  load();
}

async function request(path = '', options = {}, base = '/api/admin/browserless') {
  const response = await fetch(`${base}${path}`, {
    ...options, headers: { ...(accessKey ? { 'X-Admin-Key': accessKey } : {}), ...options.headers },
  });
  const data = await response.json();
  if (response.status === 401) {
    lock();
    throw new Error(data.error);
  }
  if (!response.ok) throw new Error(data.error || 'Unable to update settings.');
  return data;
}

function lock() {
  adminRunsVersion++; adminRunDetailVersion++;
  $('admin-run-select').replaceChildren(); $('admin-run-detail').replaceChildren();
  browserVersion++;
  $('browser-list').replaceChildren();
  document.dispatchEvent(new Event('preview-close'));
  combinedVersion++;
  accessKey = '';
  $('admin-content').hidden = true;
  $('lock-admin').hidden = true;
  $('admin-login').hidden = false;
  $('key-list').replaceChildren();
  $('admin-flows').replaceChildren();
  $('key-form').reset();
  $('admin-access-key').value = '';
  $('admin-message').textContent = '';
}

function render(state) {
  $('admin-login').hidden = true;
  $('admin-content').hidden = false;
  $('lock-admin').hidden = !accessKey;
  $('key-count').textContent = `${state.keys.length} ${state.keys.length === 1 ? 'key' : 'keys'}`;
  $('key-list').replaceChildren();
  if (!state.keys.length) {
    const empty = document.createElement('p');
    empty.className = 'rounded-xl border border-dashed border-[#364253] px-5 py-8 text-center text-sm text-muted';
    empty.textContent = 'No saved keys yet. Add your first Browserless key to get started.';
    $('key-list').append(empty);
  }
  for (const key of state.keys) {
    const active = key.id === state.activeId;
    const card = document.createElement('article');
    card.className = `rounded-xl border p-4 ${active ? 'border-[#33537c] bg-[#172537]' : 'border-line bg-canvas'}`;
    const heading = document.createElement('div'); heading.className = 'flex items-start justify-between gap-3';
    const name = document.createElement('h3'); name.className = 'min-w-0 text-sm font-semibold wrap-anywhere'; name.textContent = key.label;
    heading.append(name);
    if (active) {
      const badge = document.createElement('span'); badge.className = 'shrink-0 rounded-md bg-[#22344c] px-2 py-1 text-[10px] text-accent'; badge.textContent = 'Active'; heading.append(badge);
    }
    const masked = document.createElement('p'); masked.className = 'mt-3 font-mono text-xs text-muted'; masked.textContent = `•••• •••• ${key.lastFour}`;
    const date = document.createElement('p'); date.className = 'mt-1 text-[11px] text-muted'; date.textContent = `Added ${new Date(key.createdAt).toLocaleDateString()}`;
    const actions = document.createElement('div'); actions.className = 'mt-4 flex flex-wrap gap-2';
    if (!active) {
      const activate = document.createElement('button'); activate.type = 'button'; activate.className = 'rounded-lg border border-[#33537c] px-3 py-2 text-xs text-accent hover:bg-raised'; activate.textContent = 'Set active';
      activate.onclick = () => mutate(`/${key.id}/activate`, { method: 'POST' }, 'Active key updated. New runs will use this key.');
      actions.append(activate);
    }
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'rounded-lg border border-line px-3 py-2 text-xs text-[#ffafb6] hover:bg-[#38222a]'; remove.textContent = 'Delete';
    remove.onclick = () => {
      if (confirm(`Delete “${key.label}”?${active ? ' New runs will use the environment key, if configured.' : ''}`)) mutate(`/${key.id}`, { method: 'DELETE' }, 'API key deleted.');
    };
    const usage = document.createElement('div'); usage.className = 'mt-4';
    actions.append(remove); card.append(heading, masked, date, usage, actions); $('key-list').append(card);
    usagePanel(key.id, usage);
  }
  $('environment-status').textContent = state.environmentConfigured
    ? state.activeId ? 'BROWSERLESS_TOKEN is configured and available as a fallback.' : 'Using BROWSERLESS_TOKEN from the server environment.'
    : state.activeId ? 'No environment key is configured. Your active saved key is used.' : 'No active key. Add a Browserless API key before starting a browser flow.';
  $('use-environment').hidden = !state.environmentConfigured || !state.activeId;
  $('environment-usage').hidden = !state.environmentConfigured;
  if (state.environmentConfigured) usagePanel('environment', $('environment-usage'));
  else $('environment-usage').replaceChildren();
  loadCombined();
  loadFlows();
  loadBrowsers();
  loadPaygate();
  loadAdminRuns();
}

function renderFlows(flows) {
  $('admin-flows').replaceChildren();
  for (const flow of flows) {
    const card = document.createElement('div'); card.className = 'min-w-0 rounded-xl border border-line bg-canvas p-4';
    const header = document.createElement('div'); header.className = 'flex items-center justify-between gap-4';
    const info = document.createElement('div'); info.className = 'min-w-0';
    const title = document.createElement('h3'); title.className = 'text-sm font-semibold wrap-anywhere'; title.textContent = flow.name;
    const status = document.createElement('p'); status.className = 'mt-1 text-xs text-muted'; status.textContent = flow.enabled ? 'Enabled · Available in Create' : 'Disabled · New runs blocked';
    info.append(title, status);
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(flow.enabled)); toggle.setAttribute('aria-label', `Enable ${flow.name}`);
    toggle.className = 'relative h-7 w-12 shrink-0 rounded-full bg-[#465267] transition-colors before:absolute before:top-1 before:left-1 before:size-5 before:rounded-full before:bg-white before:transition-transform before:content-[""] aria-checked:bg-[#548fe0] aria-checked:before:translate-x-5 disabled:opacity-40';
    toggle.onclick = async () => {
      if (busy) return;
      busy = true; toggle.disabled = true; $('lock-admin').disabled = true;
      $('admin-error').textContent = ''; $('admin-message').textContent = '';
      try {
        const updated = await request(`/${encodeURIComponent(flow.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: !flow.enabled }) }, '/api/admin/flows');
        if (!$('admin-content').hidden) { renderFlows(updated); $('admin-message').textContent = `${flow.name} ${flow.enabled ? 'disabled' : 'enabled'}.`; }
      } catch (error) { $('admin-error').textContent = error.message; }
      finally { busy = false; toggle.disabled = false; $('lock-admin').disabled = false; }
    };
    header.append(info, toggle); card.append(header);
    const details = document.createElement('details'); details.className = 'mt-4 border-t border-line pt-3';
    const summary = document.createElement('summary'); summary.className = 'cursor-pointer text-xs text-accent'; summary.textContent = 'Display settings';
    const form = document.createElement('form'); form.className = 'mt-4 space-y-4';
    const controls = {};
    function input(label, value, max, multiline = false) {
      const wrapper = document.createElement('label'); wrapper.className = 'block text-xs text-muted'; wrapper.textContent = label;
      const control = document.createElement(multiline ? 'textarea' : 'input'); control.value = value || ''; control.maxLength = max;
      control.className = 'mt-2 block w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink';
      if (multiline) control.rows = 3;
      wrapper.append(control); form.append(wrapper); return control;
    }
    controls.name = input('Flow name', flow.name, 80); controls.name.required = true;
    controls.description = input('Description', flow.description, 1000, true);
    controls.actionLabel = input('Button label', flow.actionLabel || 'New account', 60);
    controls.website = input('Website URL (used for the icon)', flow.website, 2048); controls.website.type = 'url';
    const fieldControls = flow.fields.map(field => {
      const heading = document.createElement('p'); heading.className = 'border-t border-line pt-3 font-mono text-[10px] text-muted'; heading.textContent = `${field.name}${field.required ? ' · Required' : ''}${field.secret ? ' · Secret' : ''}`; form.append(heading);
      const label = input('Input label', field.label, 80); label.required = true;
      const placeholder = input('Placeholder', field.placeholder, 200);
      return { name: field.name, label, placeholder };
    });
    const actions = document.createElement('div'); actions.className = 'flex flex-wrap gap-2';
    const save = document.createElement('button'); save.type = 'submit'; save.className = 'rounded-lg bg-[#e5edf9] px-3 py-2 text-xs text-[#1a2534]'; save.textContent = 'Save changes';
    const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'rounded-lg border border-line px-3 py-2 text-xs'; reset.textContent = 'Restore defaults';
    actions.append(save, reset); form.append(actions);
    async function update(payload) {
      if (busy) return;
      busy = true; save.disabled = reset.disabled = toggle.disabled = true; $('lock-admin').disabled = true;
      $('admin-error').textContent = ''; $('admin-message').textContent = '';
      try {
        const updated = await request(`/${encodeURIComponent(flow.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, '/api/admin/flows');
        if (!$('admin-content').hidden) { renderFlows(updated); $('admin-message').textContent = 'Flow settings saved.'; }
      } catch (error) { $('admin-error').textContent = error.message; }
      finally { busy = false; save.disabled = reset.disabled = toggle.disabled = false; $('lock-admin').disabled = false; }
    }
    form.onsubmit = event => {
      event.preventDefault();
      const custom = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim()]));
      custom.fields = fieldControls.map(field => ({ name: field.name, label: field.label.value.trim(), placeholder: field.placeholder.value }));
      update({ custom });
    };
    reset.onclick = () => update({ reset: true });
    card.append(createActionEditor(flow, update));
    details.append(summary, form); card.append(details); $('admin-flows').append(card);
  }
}
async function loadFlows() {
  try { const flows = await request('', {}, '/api/admin/flows'); if (!$('admin-content').hidden) renderFlows(flows); }
  catch (error) { $('admin-error').textContent = error.message; }
}

async function mutate(path, options, message, onSuccess) {
  if (busy) return;
  busy = true;
  $('admin-error').textContent = ''; $('admin-message').textContent = '';
  for (const button of $('admin-content').querySelectorAll('button')) button.disabled = true;
  $('lock-admin').disabled = true;
  try { const state = await request(path, options); render(state); onSuccess?.(); $('admin-message').textContent = message; }
  catch (error) { $('admin-error').textContent = error.message; }
  finally {
    busy = false;
    for (const button of $('admin-content').querySelectorAll('button')) button.disabled = false;
    $('lock-admin').disabled = false;
  }
}

$('admin-login').onsubmit = async event => {
  event.preventDefault();
  accessKey = $('admin-access-key').value;
  $('admin-access-key').value = '';
  const button = $('admin-login').querySelector('button'); button.disabled = true;
  $('admin-error').textContent = '';
  try { render(await request()); } catch (error) { $('admin-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('lock-admin').onclick = () => { lock(); $('admin-access-key').focus(); };
$('key-form').onsubmit = event => {
  event.preventDefault();
  mutate('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: $('key-token').value.trim() }) }, 'API key saved and named automatically.', () => $('key-form').reset());
};
$('use-environment').onclick = () => mutate('/environment', { method: 'POST' }, 'New runs will use the environment key.');
$('refresh-combined').onclick = loadCombined;
request().then(render).catch(error => { if ($('admin-login').hidden) $('admin-error').textContent = error.message; }).finally(() => { $('admin-loading').hidden = true; });
