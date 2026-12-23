let adminRunsVersion = 0;
async function loadAdminRuns() {
  adminRunDetailVersion++;
  const version = ++adminRunsVersion;
  const status = document.getElementById('admin-runs-status');
  const list = document.getElementById('admin-run-select');
  const detail = document.getElementById('admin-run-detail');
  const refresh = document.getElementById('refresh-admin-runs');
  refresh.disabled = true; status.textContent = 'Loading recent runs…';
  try {
    const runs = await request('/runs', {}, '/api/admin');
    if (version !== adminRunsVersion || document.getElementById('admin-content').hidden) return;
    const selected = list.value;
    list.replaceChildren(); detail.replaceChildren();
    for (const run of runs) {
      const option = document.createElement('option'); option.value = run.id;
      option.textContent = `${run.flowName} · ${run.status} · ${new Date(run.startedAt).toLocaleString()} · ${run.owner}`;
      list.append(option);
    }
    if (runs.some(run => run.id === selected)) list.value = selected;
    list.hidden = !runs.length;
    status.textContent = runs.length ? `${runs.length} recent runs · Newest first` : 'No runs yet.';
    list.onchange = () => loadAdminRun(list.value);
    if (runs.length) await loadAdminRun(list.value);
  } catch (error) { if (version === adminRunsVersion) status.textContent = error.message; }
  finally { if (version === adminRunsVersion) refresh.disabled = false; }
}
let adminRunDetailVersion = 0;
async function loadAdminRun(id) {
  const version = ++adminRunDetailVersion, container = document.getElementById('admin-run-detail');
  container.textContent = 'Loading run details…';
  const node = (tag, text, classes = '') => { const el = document.createElement(tag); el.textContent = text; el.className = classes; return el; };
  try {
    const run = await request(`/runs/${encodeURIComponent(id)}`, {}, '/api/admin');
    if (version !== adminRunDetailVersion || document.getElementById('admin-content').hidden) return;
    container.replaceChildren();
    container.append(node('p', `${run.flowName} · ${run.status}${run.inspect ? ' · Inspect only' : ''}`, 'font-semibold'), node('p', `Owner: ${run.owner} · Run: ${run.id}`, 'mt-2 text-xs text-muted wrap-anywhere'));
    for (const [heading, values] of [['Input variables', run.variables], ['Saved account variables', run.extracted]]) {
      container.append(node('h3', heading, 'mt-5 mb-3 text-sm font-semibold'));
      const grid = node('div', '', 'grid gap-3 sm:grid-cols-2');
      for (const [name, value] of Object.entries(values)) {
        const card = node('div', '', 'min-w-0 rounded-lg border border-line bg-canvas p-3');
        const copy = node('button', 'Copy', 'mt-3 rounded-lg border border-line px-3 py-1.5 text-xs'); copy.type = 'button';
        copy.onclick = async () => { try { await navigator.clipboard.writeText(String(value)); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select the value to copy'; } };
        card.append(node('h4', name, 'text-xs text-accent wrap-anywhere'), node('p', String(value), 'mt-2 text-sm whitespace-pre-wrap wrap-anywhere'), copy); grid.append(card);
      }
      if (!Object.keys(values).length) grid.append(node('p', 'No saved values.', 'text-xs text-muted'));
      container.append(grid);
    }
    container.append(node('p', 'Secret run inputs are not retained. Extracted account variables appear when saved by the flow.', 'mt-3 text-xs text-muted'));
    if (run.variableError) container.append(node('p', run.variableError, 'mt-3 text-sm text-[#ffafb6]'));
    const logs = node('details', '', 'mt-5'); logs.append(node('summary', 'Run logs', 'cursor-pointer text-sm text-accent'), node('pre', run.logs || 'No logs yet.', 'mt-3 max-h-80 overflow-auto rounded-lg border border-line bg-canvas p-3 text-xs whitespace-pre-wrap wrap-anywhere')); container.append(logs);
  } catch (error) { if (version === adminRunDetailVersion) container.textContent = error.message; }
}
document.addEventListener('DOMContentLoaded', () => { document.getElementById('refresh-admin-runs').onclick = loadAdminRuns; });
