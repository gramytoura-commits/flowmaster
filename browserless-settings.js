const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID, createCipheriv, createDecipheriv } = require('node:crypto');

function createBrowserlessSettings(directory, fallbackToken) {
  const filename = path.join(directory, 'browserless.json');
  const keyfile = path.join(directory, 'encryption.key');
  const read = () => fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : { activeId: null, keys: [] };
  const masterKey = () => {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(keyfile)) {
      if (fs.existsSync(filename)) throw new Error('Browserless encryption key is missing. Restore the settings backup.');
      fs.writeFileSync(keyfile, randomBytes(32), { mode: 0o600, flag: 'wx' });
    }
    return fs.readFileSync(keyfile);
  };
  const decrypt = entry => {
    const decipher = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(entry.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(entry.encrypted, 'base64')), decipher.final()]).toString('utf8');
  };
  const save = state => {
    masterKey();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  };
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  return {
    list() {
      const state = read();
      return { activeId: state.activeId, environmentConfigured: !!fallbackToken,
        keys: state.keys.map(({ id, label, lastFour, createdAt }) => ({ id, label, lastFour, createdAt })) };
    },
    token() {
      const state = read();
      const entry = state.keys.find(key => key.id === state.activeId);
      if (state.activeId && !entry) throw new Error('Active Browserless key is missing.');
      return entry ? decrypt(entry) : fallbackToken;
    },
    tokenFor(id) {
      if (id === 'environment') {
        if (!fallbackToken) fail('Environment key is not configured.', 404);
        return fallbackToken;
      }
      const entry = read().keys.find(key => key.id === id);
      if (!entry) fail('Key not found.', 404);
      return decrypt(entry);
    },
    add({ token } = {}) {
      if (typeof token !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(token)) fail('Enter an API key of 8–512 characters without spaces.');
      const state = read();
      if (state.keys.length >= 25) fail('You can save up to 25 keys.');
      if (state.keys.some(key => decrypt(key) === token)) fail('This API key is already saved.', 409);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
      const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
      const id = randomUUID();
      const number = Math.max(state.nextNumber || 1, ...state.keys.map(key => Number(/^Browserless (\d+)$/.exec(key.label)?.[1] || 0) + 1));
      state.nextNumber = number + 1;
      state.keys.push({ id, label: `Browserless ${number}`, lastFour: token.slice(-4), createdAt: new Date().toISOString(),
        iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), encrypted: encrypted.toString('base64') });
      if (state.keys.length === 1 && !state.activeId) state.activeId = id;
      save(state);
    },
    activate(id) {
      const state = read();
      if (id !== null && !state.keys.some(key => key.id === id)) fail('Key not found.', 404);
      state.activeId = id;
      save(state);
    },
    remove(id) {
      const state = read();
      if (!state.keys.some(key => key.id === id)) fail('Key not found.', 404);
      state.keys = state.keys.filter(key => key.id !== id);
      if (state.activeId === id) state.activeId = null;
      save(state);
    },
  };
}

module.exports = { createBrowserlessSettings };
