'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Accounts = require('../scripts/accounts');
const ely = require('../scripts/ely');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgl-account-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = { dir, data: { username: 'OldPlayer', mglAuth: {}, userId: 'kept' },
    get(k) { return this.data[k]; }, set(k,v) { this.data[k] = v; }, save() {} };
  const storage = { isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from(s), decryptString: b => b.toString() };
  const api = { authorize: async () => ({ code: 'mock' }),
    exchange: async () => ({ access: 'fake-token', refresh: 'fake-refresh', expires: 0 }),
    profile: async () => ({ provider: 'ely', name: 'TestEly', id: 'ely:test' }) };
  return { settings, storage, api, a: new Accounts(settings, storage, api) };
}

test('2.0.6 migration, local profiles, ignore old bindings, restart and removal', async t => {
  const { a, settings, storage } = fixture(t);
  assert.deepEqual(settings.data, { username: 'OldPlayer', userId: 'kept' });
  const first = a.find().id;
  a.local('Alex');
  assert.throws(() => a.local('aleX'));
  assert.throws(() => a.local('<bad>'));
  fs.writeFileSync(a.file, JSON.stringify({ ...a.data, bindings: { pack: first } }));
  const b = new Accounts(settings, storage);
  assert.equal(b.snapshot().bindings, undefined);
  assert.equal((await b.gameProfile()).name, 'Alex');
  b.remove(first);
  assert.equal((await b.gameProfile()).name, 'Alex');
  assert.throws(() => b.remove(b.find().id));
});

test('Ely metadata only, no implicit offline game, one concurrent refresh', async t => {
  const { a, api, settings } = fixture(t);
  await a.login();
  const id = a.find().id;
  assert.doesNotMatch(JSON.stringify([settings.data, a.snapshot()]), /fake-token|fake-refresh|sealed/);
  let count = 0;
  api.exchange = async fields => {
    count++;
    assert.equal(fields.refresh_token, 'fake-refresh');
    return { access: 'renewed', refresh: 'new', expires: Date.now() + 3600000 };
  };
  await Promise.all([a.refresh(id), a.refresh(id)]);
  assert.equal(count, 1);
  assert.equal(a.status.get(id), 'ready');
  assert.equal((await a.gameProfile()).access, 'renewed');
  api.profile = async () => { throw Object.assign(new Error(), { expired: true }); };
  await a.refresh(id, true);
  assert.equal(a.status.get(id), 'expired');
  await assert.rejects(a.gameProfile(), /истекла/);
});

test('a late refresh cannot restore a removed account', async t => {
  const { a } = fixture(t);
  await a.login();
  const id = a.find().id;
  const pending = a.refresh(id);
  a.remove(id);
  await pending;
  assert.equal(a.find(id), undefined);
});

test('no plaintext fallback and no overwrite of a damaged store', async t => {
  const { a, storage, settings } = fixture(t);
  storage.isEncryptionAvailable = () => false;
  await assert.rejects(a.login(), /хранилище/);
  fs.writeFileSync(a.file, '{');
  const b = new Accounts(settings, storage);
  assert.throws(() => b.local('Alex'));
  assert.equal(fs.readFileSync(a.file, 'utf8'), '{');
});

test('OAuth loopback rejects wrong state, then completes S256 without a secret', async () => {
  const ctrl = new AbortController();
  let query, bad;
  const result = await ely.authorize(async url => {
    query = new URL(url).searchParams;
    const redirect = query.get('redirect_uri');
    bad = await fetch(redirect + '?code=bad&state=bad');
    await fetch(redirect + '?code=mock&state=' + query.get('state') + '&iss=https%3A%2F%2Faccount.ely.by');
  }, ctrl.signal);
  assert.equal(bad.status, 400);
  assert.equal(query.get('client_id'), 'magma-launcher');
  assert.equal(query.has('client_secret'), false);
  assert.equal(result.code, 'mock');
  assert.equal(query.get('code_challenge'), createHash('sha256').update(result.code_verifier).digest('base64url'));
});

test('OAuth cancellation closes the listener', async () => {
  const ctrl = new AbortController();
  let redirect;
  await assert.rejects(ely.authorize(async url => {
    redirect = new URL(url).searchParams.get('redirect_uri');
    ctrl.abort();
  }, ctrl.signal), /отменён/);
  await assert.rejects(fetch(redirect));
});
