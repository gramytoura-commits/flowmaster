const { createHmac, timingSafeEqual } = require('node:crypto');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function createTelegramAuth(token, adminIds = '') {
  const admins = new Set(String(adminIds).split(',').map(id => id.trim()).filter(Boolean));
  const sign = value => createHmac('sha256', token).update(`mailandrea-session:${value}`).digest('hex');
  function verify(initData, now = Math.floor(Date.now() / 1000)) {
    if (typeof initData !== 'string' || initData.length > 16384) throw Error('Invalid Telegram login');
    const data = new URLSearchParams(initData);
    if (new Set(data.keys()).size !== [...data.keys()].length) throw Error('Invalid Telegram login');
    const hash = data.get('hash'); data.delete('hash');
    const secret = createHmac('sha256', 'WebAppData').update(token).digest();
    const check = [...data.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${key}=${value}`).join('\n');
    if (!equal(createHmac('sha256', secret).update(check).digest('hex'), hash)) throw Error('Invalid Telegram login');
    const date = Number(data.get('auth_date'));
    if (!Number.isSafeInteger(date) || date > now + 30 || now - date > 600) throw Error('Telegram login expired. Reopen the Mini App.');
    const user = JSON.parse(data.get('user'));
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw Error('Invalid Telegram user');
    return { id: String(user.id) };
  }
  return {
    verify,
    isAdmin: user => !!user && admins.has(user.id),
    issue(user) {
      const payload = Buffer.from(JSON.stringify({ id: user.id, exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url');
      return `${payload}.${sign(payload)}`;
    },
    read(cookie = '') {
      try {
        const value = cookie.split(';').map(part => part.trim()).find(part => part.startsWith('mailandrea_session='))?.slice('mailandrea_session='.length);
        if (!value || value.length > 1024) return null;
        const [payload, signature, extra] = value.split('.');
        if (extra || !equal(sign(payload), signature)) return null;
        const user = JSON.parse(Buffer.from(payload, 'base64url').toString());
        return /^[1-9]\d{0,19}$/.test(user.id) && user.exp > Date.now() / 1000 ? { id: user.id } : null;
      } catch { return null; }
    },
  };
}
module.exports = { createTelegramAuth };
