const $ = id => document.getElementById(id);
const id = location.pathname.split('/')[2];
let credentialsLoaded = false, timer;
let variablesLoaded = false;
async function accountVariables() {
  if (variablesLoaded) return;
  const values = await api('/account-variables');
  variablesLoaded = true;
  $('account-variables').hidden = !Object.keys(values).length;
  $('account-variable-list').replaceChildren();
  for (const [name, value] of Object.entries(values)) {
    const card = document.createElement('div'); card.className = 'min-w-0 rounded-xl border border-line bg-canvas p-4';
    const label = document.createElement('h3'); label.className = 'text-xs font-semibold text-accent'; label.textContent = name;
    const text = document.createElement('p'); text.className = 'mt-2 text-sm whitespace-pre-wrap wrap-anywhere'; text.textContent = value;
    const copy = document.createElement('button'); copy.className = 'mt-3 rounded-lg border border-line px-3 py-2 text-xs'; copy.textContent = 'Copy';
    copy.onclick = async () => { try { await navigator.clipboard.writeText(value); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select text to copy'; } };
    card.append(label, text, copy); $('account-variable-list').append(card);
  }
}
async function api(suffix = '', options) {
  const response = await fetch(`/api/runs/${encodeURIComponent(id)}${suffix}`, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: response.status });
  return data;
}
async function credentials() {
  if (credentialsLoaded) return;
  credentialsLoaded = true;
  $('credentials').hidden = false;
  $('credential-message').textContent = 'Loading account details…';
  try {
    const result = await api('/credentials');
    $('credential-username').value = result.email;
    $('credential-password').value = result.password;
    $('credential-values').hidden = false;
    $('credential-message').textContent = 'Account created successfully. Your login details are ready.';
  } catch (error) {
    $('credential-message').textContent = error.status === 409 ? 'No confirmed account credentials were saved for this run.' : 'Credentials are unavailable for this run.';
  }
}
async function refresh() {
  clearTimeout(timer);
  try {
    const run = await api();
    $('page-error').textContent = '';
    $('run-content').hidden = false;
    const variables = run.variables || {};
    const name = Object.entries(variables).find(([key, value]) => /(?:^|_)USERNAME$/.test(key) && value)?.[1]
      || Object.entries(variables).find(([key, value]) => /(?:^|_)EMAIL$/.test(key) && value)?.[1] || run.flowName;
    $('run-title').textContent = name;
    document.title = `${name} · Run details · mailandrea`;
    $('run-id').textContent = `${run.flowName} · Run ${run.id}`;
    $('run-status').textContent = run.status.replaceAll('_', ' ');
    $('run-status').className = `rounded-lg border px-3 py-2 text-xs capitalize ${run.status === 'succeeded' ? 'border-[#315845] bg-[#183329] text-[#a1e0bc]' : run.status === 'running' ? 'border-[#33537c] bg-[#1a304c] text-accent' : 'border-[#633943] bg-[#38222a] text-[#ffafb6]'}`;
    $('started').textContent = new Date(run.startedAt).toLocaleString();
    const seconds = Math.max(0, Math.round(((run.finishedAt ? new Date(run.finishedAt) : Date.now()) - new Date(run.startedAt)) / 1000));
    $('duration').textContent = `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    $('mode').textContent = run.inspect ? 'Inspect only' : 'Full run';
    const log = $('logs'), atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 35;
    log.textContent = run.logs || (run.status === 'running' ? 'Starting flow…' : 'No log output for this run.');
    if (atBottom) log.scrollTop = log.scrollHeight;
    $('cancel').hidden = run.status !== 'running';
    if (run.status === 'succeeded' && !run.inspect) { await credentials(); if (!run.emailbotOwner) await accountVariables(); }
    if (run.status === 'running') timer = setTimeout(refresh, 1500);
  } catch (error) {
    $('page-error').textContent = error.message;
    if (error.status === 404) { $('run-title').textContent = 'Run not found'; $('run-content').hidden = true; }
    else timer = setTimeout(refresh, 3000);
  }
}
$('cancel').onclick = async () => {
  $('cancel').disabled = true;
  try { await api('/cancel', { method: 'POST' }); await refresh(); }
  catch (error) { $('page-error').textContent = error.message; }
  finally { $('cancel').disabled = false; }
};
for (const button of document.querySelectorAll('[data-copy]')) button.onclick = async () => {
  try { await navigator.clipboard.writeText($(button.dataset.copy).value); $('credential-message').textContent = 'Copied to clipboard.'; }
  catch { $(button.dataset.copy).select(); $('credential-message').textContent = 'Copy the highlighted value.'; }
};
refresh();
