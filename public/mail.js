// Postroom-style account picker, inbox and plain-text reader, backed by created runs.
(() => {
  const $ = id => document.getElementById(id);
  let accounts = [], selected = null, page = 1, messages = [], validity = '', version = 0, readerVersion = 0;
  let messageRequests = 0;
  const element = (tag, text, classes) => { const node = document.createElement(tag); node.textContent = text; node.className = classes || ''; return node; };
  async function request(path, options) {
    const response = await fetch(`/api/mail/${path}`, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Mail request failed.');
    return data;
  }
  function error(error) { $('mail-error').textContent = error.message; }
  function resetReader() { readerVersion++; $('mail-reader').replaceChildren(element('p', 'Select a message to read it.', 'text-sm text-muted')); }
  async function loadAccounts() {
    const current = ++version; readerVersion++;
    selected = null; $('mail-password').value = ''; $('mail-inbox').hidden = true; $('mail-accounts').hidden = false;
    $('mail-error').textContent = ''; $('mail-accounts').textContent = 'Loading created accounts…';
    try {
      accounts = await request('accounts');
      if (current !== version) return;
      $('mail-accounts').replaceChildren();
      for (const account of accounts) {
        const card = element('button', '', 'flex min-w-0 items-center gap-4 rounded-2xl border border-line bg-surface p-5 text-left hover:border-[#526077]');
        const icon = document.createElement('img'); icon.src = 'https://www.google.com/s2/favicons?domain_url=https%3A%2F%2Fwww.inbox.eu&sz=64'; icon.alt = ''; icon.referrerPolicy = 'no-referrer'; icon.className = 'size-11 rounded-xl bg-raised p-2.5';
        const info = element('span', '', 'min-w-0 flex-1');
        info.append(element('strong', account.address, 'block text-sm wrap-anywhere'), element('span', account.connected ? 'Open inbox · Read only' : 'Created successfully · Connect mailbox', 'mt-2 block text-xs text-muted'));
        card.append(icon, info, element('span', '›', 'text-xl text-accent')); card.onclick = () => open(account); $('mail-accounts').append(card);
      }
      if (!accounts.length) $('mail-accounts').append(element('p', 'No confirmed mailboxes yet. Successfully created inbox.eu accounts will appear here automatically.', 'col-span-full rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted'));
    } catch (issue) { if (current === version) { $('mail-accounts').textContent = ''; error(issue); } }
  }
  function open(account) {
    version++; selected = account; page = 1;
    $('mail-accounts').hidden = true; $('mail-inbox').hidden = false; $('mail-address').textContent = account.address;
    $('mail-connect').hidden = account.connected; $('mail-browser').hidden = !account.connected;
    $('mail-password').value = ''; $('mail-search').value = ''; $('mail-error').textContent = ''; resetReader();
    if (account.connected) loadMessages();
  }
  async function loadMessages(quiet = false) {
    if (!selected) return;
    if (quiet && messageRequests) return;
    messageRequests++;
    const current = ++version, account = selected;
    if (!quiet) {
      resetReader(); $('mail-error').textContent = ''; messages = []; $('mail-messages').textContent = 'Fetching your mail…';
      $('mail-previous').disabled = true; $('mail-next').disabled = true;
    }
    try {
      const result = await request(`accounts/${account.id}/messages?page=${page}`);
      if (current !== version) return;
      const changed = validity !== result.validity || JSON.stringify(messages) !== JSON.stringify(result.messages);
      if (quiet && validity && validity !== result.validity) resetReader();
      messages = result.messages; validity = result.validity;
      $('mail-count').textContent = `${result.total} messages`; $('mail-page').textContent = `Page ${page}`;
      $('mail-previous').disabled = page <= 1; $('mail-next').disabled = !result.more;
      if (!quiet || changed) renderMessages();
    } catch (issue) { if (!quiet && current === version) { $('mail-messages').textContent = ''; error(issue); } }
    finally { messageRequests--; }
  }
  function renderMessages() {
    $('mail-messages').replaceChildren();
    const query = $('mail-search').value.toLowerCase();
    for (const message of messages.filter(item => `${item.sender} ${item.subject}`.toLowerCase().includes(query))) {
      const row = element('button', '', 'block w-full rounded-xl border border-line p-3 text-left hover:bg-raised');
      row.append(element('span', message.sender, 'block truncate text-xs text-muted'), element('strong', `${message.read ? '' : '● '}${message.subject}`, 'mt-1 block text-sm wrap-anywhere'), element('span', message.date ? new Date(message.date).toLocaleString() : '', 'mt-2 block text-[10px] text-muted'));
      row.onclick = () => read(message.id); $('mail-messages').append(row);
    }
    if (!$('mail-messages').children.length) $('mail-messages').append(element('p', query ? 'No matches on this page.' : 'No messages yet.', 'p-6 text-center text-sm text-muted'));
  }
  async function read(uid) {
    const current = ++readerVersion, account = selected;
    $('mail-reader').textContent = 'Loading message…';
    try {
      const message = await request(`accounts/${account.id}/messages/${uid}?validity=${encodeURIComponent(validity)}`);
      if (current !== readerVersion) return;
      $('mail-reader').replaceChildren(element('h3', message.subject, 'text-lg font-semibold wrap-anywhere'), element('p', message.sender, 'mt-3 text-xs text-muted wrap-anywhere'), element('p', message.date ? new Date(message.date).toLocaleString() : '', 'mt-1 text-xs text-muted'), element('div', message.text, 'mt-6 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere'));
      for (const file of message.attachments) $('mail-reader').append(element('p', `Attachment: ${file.filename} · ${Math.ceil(file.size / 1024)} KB (open in webmail)`, 'mt-4 rounded-lg border border-line p-3 text-xs text-muted wrap-anywhere'));
    } catch (issue) { if (current === readerVersion) $('mail-reader').textContent = issue.message; }
  }
  $('mail-connect').onsubmit = async event => {
    event.preventDefault();
    const account = selected, current = version, button = $('mail-connect').querySelector('button');
    button.disabled = true; $('mail-error').textContent = '';
    const password = $('mail-password').value; $('mail-password').value = '';
    try {
      await request(`accounts/${account.id}/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      account.connected = true;
      if (version === current) open(account);
    } catch (issue) { if (version === current) error(issue); }
    finally { button.disabled = false; }
  };
  $('mail-back').onclick = loadAccounts;
  $('mail-refresh').onclick = () => selected?.connected ? loadMessages() : loadAccounts();
  $('mail-reconnect').onclick = () => { $('mail-connect').hidden = false; $('mail-password').focus(); };
  $('mail-search').oninput = renderMessages;
  $('mail-previous').onclick = () => { if (page > 1) { page--; loadMessages(); } };
  $('mail-next').onclick = () => { page++; loadMessages(); };
  window.addEventListener('hashchange', () => {
    version++; readerVersion++; $('mail-password').value = '';
    if (location.hash === '#mail') loadAccounts();
  });
  if (location.hash === '#mail') loadAccounts();
  const autoRefresh = () => {
    if (!document.hidden && location.hash === '#mail' && selected?.connected && page === 1 && $('mail-connect').hidden) void loadMessages(true);
  };
  setInterval(autoRefresh, 10000);
  document.addEventListener('visibilitychange', autoRefresh);
})();
