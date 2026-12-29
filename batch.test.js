import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

test('batch continues after a failure and rejects overlapping jobs', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rosetta-test-'));
  let server;
  try {
    await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
    await copyFile(new URL('./library.js', import.meta.url), path.join(root, 'library.js'));
    for (const dir of ['.venv/bin', '.local/bin', '.models']) await mkdir(path.join(root, dir), { recursive: true });
    await writeFile(path.join(root, '.venv/bin/python'), '#!/bin/sh\nsleep 0.2\nexit 1\n', { mode: 0o755 });
    await writeFile(path.join(root, '.local/bin/whisper-cli'), '');
    await writeFile(path.join(root, '.models/ggml-base.bin'), '');
    const { handleLibrary } = await import(pathToFileURL(path.join(root, 'library.js')).href);
    server = createServer((req, res) => { handleLibrary(req, res, req.url); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const post = (url, body = {}) => fetch(base + url, { method: 'POST', body: JSON.stringify(body) });
    const imported = await (await post('/api/library', { text: 'https://youtu.be/abcdefghijk\nhttps://youtu.be/ABCDEFGHIJK' })).json();
    assert.equal(imported.added, 2);
    assert.equal((await post('/api/library/transcribe-all')).status, 202);
    assert.equal((await post('/api/library/clear')).status, 409);
    assert.equal((await post('/api/library/' + imported.items[0].id + '/transcribe')).status, 409);
    let state;
    for (let i = 0; i < 100; i++) {
      state = await (await fetch(base + '/api/library')).json();
      if (!state.batching) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(state.batching, false);
    assert.deepEqual(state.items.map(item => item.status), ['failed', 'failed']);
    assert.equal(state.active, null);
    assert.deepEqual(await (await post('/api/library/clear')).json(), { cleared: 2 });
    assert.deepEqual((await (await fetch(base + '/api/library')).json()).items, []);
    assert.deepEqual(JSON.parse(await readFile(path.join(root, 'data/library.json'), 'utf8')), []);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
