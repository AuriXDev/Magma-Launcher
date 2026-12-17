'use strict';
const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const issuer = 'https://account.ely.by';
const client = 'magma-launcher';
const random = () => randomBytes(32).toString('base64url');

function authorize(open, signal) {
  const state = random(), verifier = random();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return new Promise((resolve, reject) => {
    const server = http.createServer({ maxHeaderSize: 8192 }, (req, res) => {
      const reply = (status, text) => {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer', Connection: 'close' });
        res.end(text);
      };
      if (req.method !== 'GET' || req.headers.host !== host || !req.url.startsWith('/callback?'))
        return reply(404, 'Not found');
      const params = new URLSearchParams(req.url.slice('/callback?'.length));
      if (done || params.get('state') !== state || (params.has('iss') && params.get('iss') !== issuer))
        return reply(400, 'Неверный запрос.');
      const code = params.get('code');
      if (params.has('error') || !code) {
        reply(400, 'Вход не выполнен. Вернитесь в Magma Launcher.');
        return finish(new Error('Ely.by не подтвердил вход'));
      }
      reply(200, 'Ответ получен. Вернитесь в Magma Launcher, эту вкладку можно закрыть.');
      finish(null, { code, redirect_uri: redirect, code_verifier: verifier });
    });
    let host, redirect, done = false;
    const cancel = () => finish(new Error('Вход отменён'));
    const timer = setTimeout(() => finish(new Error('Время входа истекло')), 180000);
    function finish(error, data) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      server.close();
      server.closeIdleConnections?.();
      if (error) reject(error);
      else resolve(data);
    }
    server.on('error', () => finish(new Error('Не удалось открыть локальный порт')));
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel);
    server.listen(0, '127.0.0.1', async () => {
      if (done) return server.close();
      host = '127.0.0.1:' + server.address().port;
      redirect = 'http://' + host + '/callback';
      const query = new URLSearchParams({ client_id: client, response_type: 'code', redirect_uri: redirect,
        scope: 'account_info offline_access minecraft_server_session', prompt: 'select_account',
        code_challenge_method: 'S256', code_challenge: challenge, state });
      try { await open(issuer + '/oauth2/v1?' + query); }
      catch { finish(new Error('Не удалось открыть браузер')); }
    });
  });
}

async function request(path, options) {
  let response, data;
  try {
    response = await fetch(issuer + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    data = await response.json();
  } catch { throw new Error('Нет ответа от Ely.by'); }
  if (!response.ok || data.error) {
    const error = new Error('Ошибка Ely.by (HTTP ' + response.status + ')');
    error.expired = data.error === 'invalid_grant' || response.status === 401;
    throw error;
  }
  return data;
}

async function exchange(fields) {
  const data = await request('/api/oauth2/v1/token', { method: 'POST',
    body: new URLSearchParams({ client_id: client, ...fields }) });
  const refresh = data.refresh_token || fields.refresh_token;
  if (!refresh || !data.access_token || !(Number(data.expires_in) > 0))
    throw new Error('Ely.by не выдал полную сессию');
  return { access: data.access_token, refresh, expires: Date.now() + Number(data.expires_in) * 1000 };
}

async function profile(session) {
  const info = await request('/api/account/v1/info', { headers: { Authorization: 'Bearer ' + session.access } });
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(info.uuid) ||
      typeof info.username !== 'string' || !info.username.trim() || info.username.length > 64)
    throw new Error('Некорректный профиль Ely.by');
  return { id: 'ely:' + info.uuid, name: info.username, provider: 'ely' };
}

async function skin(name) {
  const res = await fetch('https://skinsystem.ely.by/skins/' + encodeURIComponent(name) + '.png',
    { signal: AbortSignal.timeout(6000) });
  if (!res.ok || Number(res.headers.get('content-length')) > 524288) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 524288) return null;
    chunks.push(chunk);
  }
  const png = Buffer.concat(chunks);
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 ||
      png.readUInt32BE(16) > 1024 || png.readUInt32BE(20) > 1024) return null;
  return 'data:image/png;base64,' + png.toString('base64');
}
module.exports = { authorize, exchange, profile, skin };
