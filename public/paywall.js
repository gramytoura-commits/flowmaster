async function requirePayment(nativeFetch) {
  const api = async (route, body) => {
    const response = await nativeFetch(`/api/payments/${route}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const value = await response.json(); if (!response.ok) throw Error(value.error || 'Payment request failed.'); return value;
  };
  const state = await api('status');
  if (state.access) return;
  return new Promise(resolve => {
    const el = (tag, text, classes = '') => { const node = document.createElement(tag); node.textContent = text; node.className = classes; return node; };
    const panel = el('section', '', 'welcome-page');
    const layout = el('div', '', 'welcome-layout');
    const card = el('div', '', 'welcome-checkout space-y-5');
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Unlock mailandrea');
    const brand = el('header', '', 'welcome-brand'); brand.append(el('span', 'mailandrea', 'welcome-wordmark'), el('span', 'YOUR MAIL. SIMPLIFIED.', 'welcome-eyebrow'));
    const hero = el('div', '', 'welcome-hero');
    const title = el('h1', 'Automatically create your ', 'welcome-title'); title.append(el('span', 'inbox.eu email.'));
    const price = el('p', `$${state.price} USD · One-time app access`, 'text-lg text-accent');
    hero.append(el('p', 'LESS SETUP. MORE INBOX.', 'welcome-eyebrow'), title, el('p', 'Let mailandrea handle the signup flow. Save your account details, read your mail, and get updates—all from Telegram.', 'welcome-description'));
    const start = el('button', 'Get started →', 'mt-5 rounded-xl bg-[#e5edf9] px-5 py-3 font-semibold text-[#1a2534]'); start.type = 'button';
    card.tabIndex = -1; start.onclick = () => { card.scrollIntoView({ block: 'start' }); card.focus({ preventScroll: true }); }; hero.append(start);
    const illustration = el('div', '', 'welcome-art');
    illustration.innerHTML = `<svg viewBox="0 0 620 340" role="img" aria-label="Illustration of an inbox.eu account being created and connected to a mailbox">
      <defs><linearGradient id="mail-hero-glow" x2="1" y2="1"><stop stop-color="#82b7ff"/><stop offset="1" stop-color="#94edd4"/></linearGradient></defs>
      <circle cx="330" cy="165" r="145" fill="#82b7ff" opacity=".04"/><circle cx="330" cy="165" r="112" fill="none" stroke="#82b7ff" stroke-opacity=".14" stroke-dasharray="5 8"/>
      <rect x="95" y="38" width="430" height="254" rx="22" fill="#151e2a" stroke="#354456"/>
      <path d="M95 89h430" stroke="#354456"/><circle cx="118" cy="64" r="4" fill="#82b7ff"/><circle cx="133" cy="64" r="4" fill="#50617a"/><circle cx="148" cy="64" r="4" fill="#50617a"/>
      <text x="178" y="69" fill="#c8d6e8" font-size="13" font-family="sans-serif">Your mailbox</text>
      <rect x="116" y="109" width="90" height="162" rx="10" fill="#0e151f"/><rect x="126" y="124" width="70" height="25" rx="6" fill="#23364d"/>
      <text x="139" y="141" fill="#a9ceff" font-size="11" font-family="sans-serif">Inbox</text><path d="M135 171h45m-45 23h35m-35 23h40" stroke="#3b4b60" stroke-width="5" stroke-linecap="round"/>
      <rect x="224" y="110" width="280" height="47" rx="9" fill="#22334a"/><rect x="238" y="124" width="23" height="23" rx="7" fill="#82b7ff"/>
      <path d="m243 132 6 5 7-5" fill="none" stroke="#142538" stroke-width="2"/>
      <text x="273" y="132" fill="#e5edf9" font-size="12" font-family="sans-serif">Welcome to your new inbox</text><text x="273" y="147" fill="#91a7c0" font-size="10" font-family="sans-serif">Your next chapter starts here.</text>
      <path d="M241 184h21m17 0h188m-188 13h128M241 229h21m17 0h188m-188 13h98" stroke="#3b4b60" stroke-width="7" stroke-linecap="round"/>
      <rect x="25" y="221" width="220" height="75" rx="16" fill="#172d2d" stroke="#416961"/><circle cx="57" cy="257" r="15" fill="#94edd4"/><path d="m50 257 5 5 10-11" fill="none" stroke="#173e35" stroke-width="3" stroke-linecap="round"/>
      <text x="83" y="251" fill="#94edd4" font-family="sans-serif" font-size="12">ACCOUNT CREATED</text><text x="83" y="272" fill="#e5edf9" font-family="sans-serif" font-size="14">you@inbox.eu</text>
      <rect x="418" y="10" width="180" height="59" rx="15" fill="#203249" stroke="#4f7197"/><path d="m435 35 23-9-6 23-7-9-10-5 23-9-13 14" fill="#9ac7ff"/><text x="467" y="35" fill="#e5edf9" font-family="sans-serif" font-size="12">New mail, right here.</text><text x="467" y="52" fill="#9bb4d0" font-family="sans-serif" font-size="10">Telegram notifications</text>
    </svg>`;
    hero.append(illustration, el('p', 'Illustrative preview · Your accounts stay linked to your Telegram profile', 'welcome-caption'));
    const features = el('div', '', 'welcome-features');
    for (const [icon, name, description] of [['✦', 'Automatic inbox.eu signup', 'Start the configured signup flow and let the browser do the setup.'], ['✉', 'Your mail, one place', 'Read and search messages from your connected inbox.eu accounts.'], ['↗', 'Stay in the loop', 'Get Telegram alerts when a flow finishes or new mail arrives.'], ['▤', 'Details, ready to copy', 'Keep saved credentials and extracted account details close at hand.']]) {
      const feature = el('div', '', 'welcome-feature'); const badge = el('span', icon, 'welcome-feature-icon'); badge.setAttribute('aria-hidden', 'true'); feature.append(badge, el('h2', name, 'font-semibold'), el('p', description, 'mt-2 text-sm text-muted')); features.append(feature);
    }
    hero.append(features);
    const steps = el('p', '01 Unlock access  ·  02 Start signup  ·  03 Open your mail', 'welcome-steps'); hero.append(steps);
    card.append(el('p', 'YOUR WORKSPACE STARTS HERE', 'welcome-eyebrow'), el('h2', 'Make room for better mail.', 'text-2xl font-semibold'), price, el('p', 'Unlock your workspace with an access code or a one-time SOL payment.', 'text-sm text-muted'));
    const status = el('p', '', 'text-sm text-muted'); status.setAttribute('role', 'status');
    const create = el('button', 'Create payment request', 'w-full rounded-xl bg-[#e5edf9] px-4 py-3 font-semibold text-[#1a2534]'); create.type = 'button';
    let activeInvoice;
    const currencyLabel = el('label', 'Pay with', 'block text-sm text-muted');
    const currency = el('select', '', 'mt-2 w-full rounded-lg border border-line bg-canvas p-3 text-ink');
    for (const [value, title] of [['SOL', 'SOL · Solana (live USD rate)']]) { const option = el('option', title); option.value = value; currency.append(option); }
    currencyLabel.append(currency);
    const details = el('div', '', 'space-y-4'); details.hidden = true;
    const qr = document.createElement('img'); qr.alt = 'Solana Pay QR code'; qr.className = 'mx-auto w-full max-w-[280px] rounded-xl';
    const wallet = el('p', '', 'text-xs text-muted wrap-anywhere');
    const open = el('a', 'Open in wallet', 'block rounded-xl border border-line px-4 py-3 text-center text-accent');
    const copy = el('button', 'Copy deposit address', 'w-full rounded-xl border border-line px-4 py-3 text-sm'); copy.type = 'button';
    const label = el('label', 'Transaction signature (optional)', 'block text-xs text-muted');
    const signature = document.createElement('input'); signature.placeholder = 'Auto-detects payment if left empty'; signature.maxLength = 88; signature.className = 'mt-2 w-full rounded-lg border border-line bg-canvas p-3 text-sm text-ink'; label.append(signature);
    const check = el('button', 'Check payment', 'w-full rounded-xl bg-[#e5edf9] px-4 py-3 font-semibold text-[#1a2534]'); check.type = 'button';
    details.append(qr, wallet, open, copy, el('p', 'Send the exact SOL amount to this checkout’s unique address on Solana mainnet. No memo required. Partial or late payments need administrator review.', 'text-xs leading-relaxed text-muted'), check);
    card.append(currencyLabel, create, details, status); layout.append(hero, card); panel.append(brand, layout, el('footer', 'mailandrea · Independent tool, not affiliated with inbox.eu. Account creation depends on the provider and configured flow.', 'welcome-footer')); document.body.append(panel);
    currency.onchange = () => { activeInvoice = null; details.hidden = true; create.hidden = false; price.textContent = `$${state.price} USD · One-time app access`; status.textContent = ''; signature.value = ''; };
    const expiryTimer = setInterval(() => {
      if (activeInvoice?.expiresAt && Date.now() >= activeInvoice.expiresAt && open.hasAttribute('href')) {
        open.removeAttribute('href'); qr.hidden = true;
        status.textContent = 'SOL quote expired. Refresh the quote before paying. If you already paid within the time limit, use Check payment.';
      }
    }, 1000);
    const complete = () => { clearInterval(expiryTimer); panel.remove(); resolve(); };
    const codeForm = el('form', '', 'space-y-3 rounded-xl border border-line p-4');
    const codeLabel = el('label', 'Have an access code?', 'block text-sm font-semibold');
    const codeInput = el('input', '', 'mt-2 w-full rounded-lg border border-line bg-canvas p-3 text-ink'); codeInput.required = true; codeInput.maxLength = 100; codeInput.autocomplete = 'off'; codeLabel.append(codeInput);
    const redeem = el('button', 'Unlock with code', 'w-full rounded-lg border border-line p-3 text-accent'); redeem.type = 'submit';
    codeForm.append(codeLabel, redeem); card.insertBefore(codeForm, currencyLabel);
    codeForm.onsubmit = async event => { event.preventDefault(); redeem.disabled = true; try { if ((await api('redeem', { code: codeInput.value.trim() })).access) complete(); } catch (error) { status.textContent = error.message; } finally { redeem.disabled = false; } };
    create.onclick = async () => {
      create.disabled = currency.disabled = true; status.textContent = 'Creating your payment request…';
      try {
        const invoice = await api(`invoice?currency=${currency.value}`, {});
        if (invoice.access) { complete(); return; }
        activeInvoice = invoice;
        price.textContent = `${invoice.price} ${invoice.currency} · $${invoice.usdPrice} USD`;
        qr.src = invoice.qr; qr.hidden = false; wallet.textContent = `Receiving wallet: ${invoice.wallet}`; open.href = invoice.uri;
        copy.onclick = async () => { if (invoice.expiresAt && Date.now() >= invoice.expiresAt) { status.textContent = 'Quote expired. Refresh the quote before paying.'; return; } try { await navigator.clipboard.writeText(invoice.wallet); status.textContent = 'Deposit address copied.'; } catch { status.textContent = 'Select the address to copy it.'; } };
        create.hidden = true; details.hidden = false; status.textContent = invoice.expiresAt ? `SOL quote valid until ${new Date(invoice.expiresAt).toLocaleTimeString()}. After paying, press Check payment.` : 'After paying, press Check payment. Finalization may take a moment.';
      } catch (error) { status.textContent = error.message; }
      finally { create.disabled = currency.disabled = false; }
    };
    check.onclick = async () => {
      check.disabled = currency.disabled = true; status.textContent = 'Checking finalized Solana payments…';
      try {
        if ((await api('status')).access) { complete(); return; }
        const result = await api('check', { signature: signature.value.trim() || undefined, invoiceId: activeInvoice?.id });
        if (result.access) complete(); else status.textContent = result.message;
      } catch (error) { status.textContent = error.message; }
      finally { check.disabled = currency.disabled = false; }
    };
    const renew = el('button', 'Refresh payment quote', 'w-full rounded-lg border border-line p-3 text-sm'); renew.type = 'button';
    renew.onclick = () => { if (!create.disabled && !check.disabled) create.click(); };
    details.append(renew);
  });
}
