// Le vrai serveur, lancé sur un port libre : pages, classement et duel.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import WebSocket from 'ws';
import { LAYOUTS } from '../lib/leaderboard.js';

let server, port, data;
const url = (p) => `http://127.0.0.1:${port}${p}`;

before(async () => {
  port = await new Promise((resolve) => {
    const s = net.createServer().listen(0, () => { const { port: p } = s.address(); s.close(() => resolve(p)); });
  });
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'mahjong-'));
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: port, DATA_DIR: data, LEADERBOARD_URL: '', ALLOWED_ORIGINS: '' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(url('/health')).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('le serveur ne démarre pas');
});
after(() => { server.kill(); fs.rmSync(data, { recursive: true, force: true }); });

test('sert le jeu et ses bibliothèques', async () => {
  for (const p of ['/', '/js/main.js', '/config.js', '/vendor/three/build/three.module.js', '/vendor/lucide/lucide.min.js']) {
    assert.equal((await fetch(url(p))).status, 200, p);
  }
  assert.equal((await fetch(url('/absent'))).status, 404);
  assert.notEqual((await fetch(url('/..%2fpackage.json'))).status, 200);
});

test('refuse un score inventé', async () => {
  const r = await fetch(url('/api/score'), { method: 'POST', body: JSON.stringify({ pseudo: 'Tricheur', layout: LAYOUTS[0], seed: 1, variant: 'classic', score: 999999, log: [] }) });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /non vidé/);
  assert.ok((await (await fetch(url('/api/leaderboard'))).json()).today);
});

test('accepte une connexion de duel', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  ws.close();
});
