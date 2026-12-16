'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../scripts/mineskin');

test('MineSkin only keeps public entries, parses next cursor and reuses pages', async t => {
  const uuid = '3'.repeat(32);
  const after = '8'.repeat(32);
  const hash = 'a'.repeat(64);
  const mock = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://api.mineskin.org/v2/skins');
    assert.match(opts.headers['User-Agent'], /^MagmaLauncher\//);
    return Response.json({ skins: [
      { uuid, name: 'Example', texture: hash },
      { uuid: after, visibility: 'private' },
      { uuid: 'invalid' }
    ], links: { next: '/v2/skins?size=16&after=' + after } });
  });
  const result = await api.page();
  assert.equal(result.skins.length,1);
  assert.equal(result.skins[0].hash,hash);
  assert.equal(result.after,after);
  await api.page();
  await assert.rejects(api.page('../'));
  assert.equal(mock.mock.callCount(),1);
});

test('Texture download only uses Minecraft texture hashes and validates the file', async t => {
  const hash = 'f'.repeat(64);
  const uuid = '1'.repeat(32);
  const mock = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url,'https://textures.minecraft.net/texture/' + hash);
    return new Response('not png');
  });
  await assert.rejects(api.texture({uuid,hash}), /PNG/);
  await assert.rejects(api.texture({uuid:'bad',hash}));
  assert.equal(mock.mock.callCount(),1);
});
