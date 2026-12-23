const $ = id => document.getElementById(id);
const emptyClasses = 'col-span-full rounded-[18px] border border-dashed border-[#364253] bg-[#11161d] px-6 py-12 text-center text-muted';
const statusClasses = {
  running: 'border-[#33537c] bg-[#1a304c] text-[#a2cbff]',
  succeeded: 'border-[#315845] bg-[#183329] text-[#a1e0bc]',
  failed: 'border-[#633943] bg-[#38222a] text-[#ffafb6]',
  timed_out: 'border-[#633943] bg-[#38222a] text-[#ffafb6]',
};
let flows = [], runs = [], activeFlow = null;
let activityFilter = 'all';
for (const button of document.querySelectorAll('[data-filter]')) button.onclick = () => {
  activityFilter = button.dataset.filter;
  for (const filter of document.querySelectorAll('[data-filter]')) filter.setAttribute('aria-pressed', String(filter === button));
  renderRuns();
};
function showView(focus = false) {
  const creating = location.hash === '#create';
  const mail = location.hash === '#mail';
  $('create-panel').hidden = !creating;
  $('progress-panel').hidden = creating || mail;
  $('mail-panel').hidden = !mail;
  for (const name of ['accounts', 'mail']) {
    const active = name === 'mail' ? mail : !mail;
    if (active) $(name + '-nav').setAttribute('aria-current', 'page');
    else $(name + '-nav').removeAttribute('aria-current');
  }
  document.title = `${creating ? 'New run' : mail ? 'Mail' : 'Accounts'} · mailandrea`;
  if (focus) $(creating ? 'create-title' : mail ? 'mail-title' : 'activity-title').focus();
}
window.addEventListener('hashchange', () => showView(true));
$('close-dialog').onclick = () => $('parameters').close();
$('parameters').addEventListener('close', () => { for (const input of $('fields').querySelectorAll('input[type=password]')) input.value = ''; });
async function api(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function fields() {
  const flow = activeFlow;
  $('dialog-title').textContent = flow.name;
  $('flow-description').textContent = flow.description;
  $('launch').textContent = flow.actionLabel || 'Create';
  $('form-error').textContent = '';
  $('fields').replaceChildren();
  for (const field of flow.fields) {
    const label = document.createElement('label'); label.htmlFor = field.name; label.textContent = field.label + (field.required ? ' *' : '');
    label.className = 'mt-[18px] mb-2 block text-xs text-[#c5cedb]';
    const input = document.createElement('input'); input.id = field.name; input.name = field.name; input.required = !!field.required; input.type = field.secret ? 'password' : field.type === 'email' ? 'email' : 'text'; input.placeholder = field.placeholder || ''; input.maxLength = 1024; input.autocomplete = 'off';
    input.className = 'w-full rounded-[10px] border border-[#3a475a] bg-[#0e141d] px-3.5 py-3 text-base text-ink placeholder:text-[13px] placeholder:text-[#8b98ab] sm:text-sm';
    if (field.pattern) input.pattern = field.pattern;
    $('fields').append(label, input);
    if (field.name === 'INBOX_USERNAME') {
      const random = document.createElement('button'); random.type = 'button'; random.textContent = 'Random';
      random.className = 'shrink-0 rounded-lg border border-[#3a475a] px-3 py-2 text-xs text-accent hover:bg-raised';
      random.setAttribute('aria-label', 'Generate a random username');
      const heading = document.createElement('div'); heading.className = 'mt-[18px] mb-2 flex items-center justify-between gap-3';
      label.className = 'text-xs text-[#c5cedb]'; input.before(heading); heading.append(label, random);
      random.onclick = () => {
        const names = ['John', 'Emma', 'Alex', 'Mia', 'Leo', 'Luna', 'Max', 'Ella', 'Noah', 'Ruby', 'Liam', 'Sofia', 'Oscar', 'Chloe', 'Lucas', 'Ava', 'Jack', 'Nora', 'Oliver', 'Zoe'];
        const words = ['Amazing', 'Sunny', 'Happy', 'Brave', 'Lucky', 'Clever', 'Bright', 'Cosmic', 'Golden', 'Mighty', 'Swift', 'Dreamy', 'Jolly', 'Charming', 'Witty', 'Epic', 'Magic', 'Super', 'Kind', 'Cool'];
        let username;
        do {
          const values = crypto.getRandomValues(new Uint32Array(3));
          username = names[values[0] % names.length] + words[values[1] % words.length] + (100 + values[2] % 900);
        } while (username === input.value);
        input.value = username;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      };
    }
  }
}
async function refresh() {
  runs = await api('/api/runs');
  renderRuns();
  if (document.documentElement.classList.contains('telegram-app')) {
    try {
      const quota = await api('/api/payments/status');
      let notice = $('run-allowance');
      if (!notice) { notice = document.createElement('p'); notice.id = 'run-allowance'; notice.className = 'mx-auto max-w-[1040px] px-5 py-3 text-sm text-accent'; notice.setAttribute('role', 'status'); document.querySelector('header').after(notice); }
      notice.textContent = quota.runLimit === null ? 'Unlimited flow runs' : `${quota.runsRemaining} of ${quota.runLimit} flow runs remaining`;
    } catch { /* Quotas are also enforced by the run API. */ }
  }
}
function renderRuns() {
  $('runs').replaceChildren();
  const visible = runs.filter(run => activityFilter === 'all' || (activityFilter === 'failed' ? ['failed', 'timed_out', 'cancelled', 'interrupted'].includes(run.status) : run.status === activityFilter));
  for (const button of document.querySelectorAll('[data-filter]')) {
    const filter = button.dataset.filter;
    const count = runs.filter(run => filter === 'all' || (filter === 'failed' ? ['failed', 'timed_out', 'cancelled', 'interrupted'].includes(run.status) : run.status === filter)).length;
    button.textContent = `${{ all: 'All runs', running: 'Running', succeeded: 'Succeeded', failed: 'Needs attention' }[filter]} · ${count}`;
  }
  if (!visible.length) { const empty = document.createElement('p'); empty.className = emptyClasses; empty.textContent = runs.length ? 'No runs match this filter.' : 'No runs yet. Use the + button to start your first flow.'; $('runs').append(empty); }
  for (const run of visible) {
    const button = document.createElement('a'); button.href = `/runs/${encodeURIComponent(run.id)}`;
    button.className = 'group flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-5 text-left transition-colors hover:border-[#526077] hover:bg-[#222a35] focus-visible:outline-2 focus-visible:outline-accent';
    const header = document.createElement('span'); header.className = 'flex items-center justify-between gap-3';
    const icon = document.createElement('span');
    icon.className = 'grid size-11 shrink-0 place-items-center rounded-xl border border-[#303c4c] bg-raised text-accent';
    icon.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.6'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('width', '22'); svg.setAttribute('height', '22');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', run.flowId === 'kraken' ? 'M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5' : 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm-1 2 9 6 9-6');
    svg.append(path); icon.append(svg);
    const flow = flows.find(flow => flow.id === run.flowId);
    if (flow?.website) {
      const image = document.createElement('img');
      image.className = 'size-6 object-contain'; image.alt = ''; image.width = 24; image.height = 24;
      image.referrerPolicy = 'no-referrer';
      image.src = `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(flow.website)}&sz=64`;
      image.onerror = () => icon.replaceChildren(svg);
      icon.replaceChildren(image);
    }
    const info = document.createElement('span'); const name = document.createElement('strong');
    const variables = run.variables || {};
    name.textContent = Object.entries(variables).find(([key, value]) => /(?:^|_)USERNAME$/.test(key) && value)?.[1]
      || Object.entries(variables).find(([key, value]) => /(?:^|_)EMAIL$/.test(key) && value)?.[1] || run.flowName;
    info.className = 'min-w-0 flex-1 wrap-anywhere'; name.className = 'block text-base font-semibold tracking-tight';
    const date = document.createElement('small'); date.textContent = `${run.flowName} · ${new Date(run.startedAt).toLocaleString()}${run.inspect ? ' · Inspect' : ''}`;
    date.className = 'mt-1.5 block text-xs leading-relaxed text-muted';
    info.append(name, date); const status = document.createElement('span'); status.className = `rounded-[7px] border px-[9px] py-[5px] text-[11px] whitespace-nowrap capitalize ${statusClasses[run.status] || 'border-[#394453] bg-raised text-[#b0bac9]'}`; status.textContent = run.status.replaceAll('_', ' ');
    header.append(icon, status);
    const footer = document.createElement('span'); footer.className = 'flex items-center justify-between border-t border-line pt-3 text-xs text-muted group-hover:text-accent';
    const action = document.createElement('span'); action.textContent = 'View run';
    const arrow = document.createElement('span'); arrow.textContent = '↗'; arrow.className = 'text-lg'; arrow.setAttribute('aria-hidden', 'true');
    footer.append(action, arrow);
    button.append(header, info, footer); $('runs').append(button);
  }
}
function showError(error) { ($('parameters').open ? $('form-error') : $('page-error')).textContent = error.message; }
$('run-form').onsubmit = async event => {
  event.preventDefault(); $('form-error').textContent = ''; $('launch').disabled = true;
  try {
    const variables = {}; for (const field of activeFlow.fields) variables[field.name] = $(field.name).value;
    const run = await api('/api/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flowId: activeFlow.id, variables, inspect: false }) });
    $('parameters').close();
    for (const field of activeFlow.fields) if (field.secret) $(field.name).value = '';
    location.assign(`/runs/${encodeURIComponent(run.id)}`);
  } catch (error) { showError(error); } finally { $('launch').disabled = false; }
};
showView();
(async () => {
  flows = await api('/api/flows');
  $('flow-buttons').replaceChildren();
  for (const flow of flows) {
    if (flow.enabled === false) continue;
    const button = document.createElement('button'); button.className = 'grid min-h-[174px] w-full grid-cols-[44px_minmax(0,1fr)_16px] items-start gap-x-3 gap-y-[22px] rounded-[18px] border border-line bg-surface p-5 text-left transition hover:-translate-y-0.5 hover:border-[#526b8b] hover:bg-[#171f2a] motion-reduce:transform-none motion-reduce:transition-none sm:min-h-[192px] sm:gap-x-4 sm:p-6';
    const label = document.createElement('span');
    label.textContent = flow.name;
    if (flow.website) {
      const icon = document.createElement('img');
      icon.className = 'col-start-1 row-start-1 size-11 rounded-[13px] border border-[#303c4c] bg-raised object-contain p-2.5'; icon.alt = ''; icon.width = 44; icon.height = 44;
      icon.referrerPolicy = 'no-referrer';
      icon.src = `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(flow.website)}&sz=64`;
      icon.onerror = () => icon.remove();
      button.append(icon);
    }
    label.className = 'text-base font-semibold tracking-tight wrap-anywhere';
    const description = document.createElement('span'); description.className = 'text-[13px] leading-relaxed text-muted';
    description.textContent = flow.description;
    const content = document.createElement('span'); content.className = 'col-start-2 row-start-1 flex min-w-0 flex-col gap-1.5'; content.append(label, description);
    const action = document.createElement('span'); action.className = 'col-span-2 col-start-2 self-end justify-self-start rounded-[9px] border border-[#c5d5eb] bg-[#e5edf9] px-[13px] py-2 text-xs font-semibold text-[#1a2534]'; action.textContent = flow.actionLabel || 'New account';
    const arrow = document.createElement('span'); arrow.className = 'col-start-3 row-start-1 text-[25px] leading-[30px] text-[#8393a9]'; arrow.textContent = '›'; arrow.setAttribute('aria-hidden', 'true');
    button.append(content, action, arrow);
    button.onclick = () => { activeFlow = flow; fields(); $('parameters').showModal(); };
    $('flow-buttons').append(button);
  }
  if (!flows.some(flow => flow.enabled !== false)) { const empty = document.createElement('p'); empty.className = emptyClasses; empty.textContent = 'No flows available.'; $('flow-buttons').append(empty); }
  await refresh(); setInterval(() => refresh().catch(showError), 1500);
})().catch(showError);
