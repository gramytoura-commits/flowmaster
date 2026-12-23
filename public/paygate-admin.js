let paygateVersion = 0;
async function loadPaygate() {
  const version = ++paygateVersion;
  try {
    const state = await request('/paygate', {}, '/api/admin');
    if (version !== paygateVersion || $('admin-content').hidden) return;
    $('paygate-enabled').checked = state.enabled;
    $('paygate-wallet').value = state.wallet;
    $('paygate-price').value = state.price;
    $('paygate-status').textContent = state.telegramConfigured ? 'Fresh SOL deposit addresses, live USD rate, 15-minute quotes. Funds forward to your wallet minus network fees. Access codes also unlock the app.' : 'Configure Telegram sign-in before enabling payments.';
    loadAccessCodes();
    loadDeposits();
  } catch (error) { if (version === paygateVersion) $('paygate-status').textContent = error.message; }
}
document.addEventListener('DOMContentLoaded', () => {
  const section = document.createElement('section'); section.className = 'mt-6 space-y-3';
  section.innerHTML = '<h3 class="text-lg font-semibold">Access codes</h3><form id="access-code-form" class="space-y-3"><label class="block text-sm">Maximum users<input id="access-code-limit" type="number" min="1" max="100000" value="1" required class="ml-3 rounded-lg border border-line bg-canvas p-2"></label><label class="block text-sm">Runs per user<input id="access-code-runs" type="number" min="1" max="100000" placeholder="Unlimited" class="ml-3 rounded-lg border border-line bg-canvas p-2"></label><p class="text-xs text-muted">Each started flow counts, including failed or cancelled runs. Leave blank for unlimited. Paid users always have unlimited runs.</p><button class="rounded-lg border border-line p-3" type="submit">Create access code</button></form><p id="access-code-result" class="text-sm text-accent wrap-anywhere" role="status"></p><div id="access-code-list" class="space-y-2"></div>';
  $('paygate-form').after(section);
  const deposits = document.createElement('section'); deposits.className = 'mt-6 space-y-3'; deposits.innerHTML = '<h3 class="text-lg font-semibold">SOL deposits</h3><button id="refresh-deposits" type="button" class="rounded-lg border border-line p-2 text-sm">Refresh deposits</button><div id="deposit-list" class="space-y-2 text-sm"></div>'; section.after(deposits); $('refresh-deposits').onclick = loadDeposits;
  $('access-code-form').onsubmit = async event => {
    event.preventDefault(); const button = event.target.querySelector('button'); button.disabled = true;
    try { const result = await request('/access-codes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: Number($('access-code-limit').value), runLimit: $('access-code-runs').value === '' ? null : Number($('access-code-runs').value) }) }, '/api/admin'); $('access-code-result').textContent = `Copy and save this code now (shown once): ${result.code} · ${result.runLimit ?? 'Unlimited'} runs per user`; await loadAccessCodes(); }
    catch (error) { $('access-code-result').textContent = error.message; } finally { button.disabled = false; }
  };
  $('paygate-form').onsubmit = async event => {
    event.preventDefault(); $('paygate-save').disabled = true;
    try {
      await request('/paygate', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: $('paygate-enabled').checked, wallet: $('paygate-wallet').value.trim(), price: $('paygate-price').value.trim() }) }, '/api/admin');
      $('paygate-status').textContent = 'Payment settings saved. Existing payment requests retain their original price and wallet.';
    } catch (error) { $('paygate-status').textContent = error.message; }
    finally { $('paygate-save').disabled = false; }
  };
});
async function loadAccessCodes() {
  try {
    const codes = await request('/access-codes', {}, '/api/admin'); const list = $('access-code-list'); list.replaceChildren();
    for (const code of codes) {
      const row = document.createElement('div'); row.className = 'rounded-lg border border-line p-3 text-sm';
      row.textContent = `${new Date(code.createdAt).toLocaleString()} · ${code.uses}/${code.limit} users · ${code.runLimit ?? 'Unlimited'} runs per user · ${code.enabled ? 'Active' : 'Revoked'} `;
      if (code.enabled) { const button = document.createElement('button'); button.textContent = 'Revoke'; button.type = 'button'; button.className = 'text-accent'; button.onclick = async () => { button.disabled = true; try { await request(`/access-codes/${code.id}`, { method: 'DELETE' }, '/api/admin'); await loadAccessCodes(); } catch (error) { $('access-code-result').textContent = error.message; button.disabled = false; } }; row.append(button); }
      list.append(row);
    }
  } catch (error) { $('access-code-result').textContent = error.message; }
}
async function loadDeposits() {
  try {
    const deposits = await request('/deposits', {}, '/api/admin'); const list = $('deposit-list'); list.replaceChildren();
    if (!deposits.length) list.textContent = 'No deposit checkouts yet.';
    for (const deposit of deposits) {
      const row = document.createElement('div'); row.className = 'rounded-lg border border-line p-3 wrap-anywhere';
      row.textContent = `User ${deposit.owner} · ${deposit.status} · ${deposit.receivedSOL} SOL received · ${deposit.forwarding}\nAddress: ${deposit.wallet}`;
      if (deposit.status === 'partial_or_late') { const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Approve access'; button.className = 'ml-3 text-accent'; button.onclick = async () => { button.disabled = true; try { await request(`/deposits/${deposit.id}/approve`, { method: 'POST' }, '/api/admin'); button.textContent = 'Access approved'; } catch (error) { button.textContent = error.message; button.disabled = false; } }; row.append(button); }
      list.append(row);
    }
  } catch (error) { $('deposit-list').textContent = error.message; }
}
