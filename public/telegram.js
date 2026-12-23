(() => {
  const nativeFetch = window.fetch.bind(window);
  const ready = (async () => {
    const config = await nativeFetch('/auth/config').then(response => response.json());
    if (!config.telegram) return;
    document.documentElement.classList.add('telegram-app');
    await new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = 'https://telegram.org/js/telegram-web-app.js';
      script.onload = resolve; script.onerror = () => reject(new Error('Unable to load Telegram. Please reopen the Mini App.')); document.head.append(script);
    });
    const app = window.Telegram?.WebApp;
    app?.ready(); app?.expand();
    app?.setHeaderColor('#0b0e12'); app?.setBackgroundColor('#0b0e12');
    if (app?.initData) {
      const response = await nativeFetch('/auth/telegram', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: app.initData }) });
      if (!response.ok) throw new Error((await response.json()).error);
    }
    const response = await nativeFetch('/api/me');
    const user = await response.json();
    if (!response.ok) throw new Error(user.error);
    if (!user.admin) {
      document.querySelectorAll('a[href="/admin"]').forEach(link => { link.hidden = true; });
      if (location.pathname.startsWith('/admin')) { location.replace('/'); return; }
    }
    const back = () => {
      const dialog = document.querySelector('dialog[open]');
      if (dialog) dialog.close();
      else if (location.pathname !== '/') location.href = '/';
      else if (location.hash && location.hash !== '#accounts') location.hash = '#accounts';
      else app.close();
    };
    app.BackButton.onClick(back);
    if (app.isVersionAtLeast('6.9') && !app.initDataUnsafe?.user?.allows_write_to_pm) {
      const alerts = document.createElement('button'); alerts.type = 'button';
      alerts.className = 'mx-4 my-3 rounded-lg border border-line bg-surface px-4 py-2 text-sm text-accent';
      alerts.textContent = 'Enable Telegram chat notifications';
      alerts.onclick = () => app.requestWriteAccess(allowed => { if (allowed) alerts.remove(); else alerts.textContent = 'Allow bot messages to receive notifications'; });
      document.body.prepend(alerts);
    }
    const updateBack = () => location.pathname !== '/' || (location.hash && location.hash !== '#accounts') || document.querySelector('dialog[open]') ? app.BackButton.show() : app.BackButton.hide();
    new MutationObserver(updateBack).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['open'], childList: true });
    window.addEventListener('hashchange', updateBack); updateBack();
    await requirePayment(nativeFetch);
  })();
  ready.catch(error => {
    const panel = document.createElement('section'); panel.className = 'telegram-login'; panel.setAttribute('role', 'alert');
    const title = document.createElement('h1'); title.textContent = 'Open mailandrea in Telegram';
    const text = document.createElement('p'); text.textContent = error.message;
    panel.append(title, text); document.body.append(panel);
  });
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
      try { await ready; }
      catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: 401, headers: { 'Content-Type': 'application/json' } }); }
    }
    return nativeFetch(input, options);
  };
})();
