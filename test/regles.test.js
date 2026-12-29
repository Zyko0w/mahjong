// Règles, anti-triche et classement : ce que le serveur recalcule doit toujours correspondre au jeu.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_PAIRS, LAYOUTS, MahjongGame } from '../public/js/game.js';
import { CATEGORIES, Run, dailyChallenge, parisDate, replayLog, shiftDate } from '../public/js/rules.js';
import { cleanPseudo, emptyBoard, normalizeBoard, parseScore, publicBoard, recordDuel, startDailyAttempt, submitSolo } from '../lib/leaderboard.js';

// Joue une partie jusqu'au bout, en mélangeant dès qu'on est bloqué.
function play({ layout, seed = 1, step = 1000, ...more } = {}) {
  const run = new Run({ layout, seed, ...more });
  let t = 0;
  while (run.game.remaining) {
    t += step;
    const pair = run.game.availablePairs()[0];
    if (pair) assert.ok(run.match(t, ...pair));
    else assert.ok(run.shuffle(t), 'mélange possible');
    assert.ok(run.log.length < 2000, 'la partie se termine');
  }
  return { run, end: t };
}
const layout = Object.keys(LAYOUTS)[0];

test('chaque plateau donne une partie complète et soluble', () => {
  for (const [key, def] of Object.entries(LAYOUTS)) {
    assert.equal(def.positions.length % 2, 0, `${key} : nombre pair de tuiles`);
    assert.ok(def.positions.length / 2 <= ALL_PAIRS.length, `${key} : assez de tuiles`);
    assert.equal(new Set(def.positions.map((p) => `${p.x},${p.y},${p.z}`)).size, def.positions.length, `${key} : aucune tuile superposée`);
    for (const seed of [1, 2, 3]) {
      const game = new MahjongGame(key, seed);
      assert.ok(game.solvable, `${key} : donne ${seed} soluble`);
      assert.deepEqual(game.faces, new MahjongGame(key, seed).faces, `${key} : même graine, même donne`);
    }
  }
});

test('une tuile bloquée ne se joue pas, une paire se reprend', () => {
  const game = new MahjongGame(layout, 7);
  const blocked = game.tiles.find((t) => !game.isFree(t.id)).id;
  const [a, b] = game.availablePairs()[0];
  assert.equal(game.match(a, a), false);
  assert.equal(game.match(blocked, a), false);
  assert.ok(game.match(a, b));
  assert.equal(game.match(a, b), false);
  assert.deepEqual(game.undo(), [a, b]);
  assert.equal(game.remaining, game.total);
});

test('le serveur retrouve exactement le score du navigateur', () => {
  for (const key of Object.keys(LAYOUTS)) {
    const { run, end } = play({ layout: key, seed: 42 });
    const replay = replayLog({ layout: key, seed: 42, difficulty: 'normal', variant: 'classic', log: run.log });
    assert.deepEqual(replay.result, run.finish(end), key);
  }
});

test('les parties truquées sont refusées', () => {
  const { run } = play({ layout, seed: 5 });
  const send = (log, more) => () => replayLog({ layout, seed: 5, difficulty: 'normal', variant: 'classic', log, ...more });
  assert.doesNotThrow(send(run.log));
  assert.throws(send(run.log.slice(0, -1)), /non vidé/);
  assert.throws(send(run.log, { seed: 6 }));
  assert.throws(send(run.log.map(([t, ...e], i) => [i * 10, ...e])), /trop rapide/);
  assert.throws(send(run.log.map(([t, ...e], i) => [i === 1 ? 0 : t, ...e])), /temps/);
  assert.throws(send([[1000, 9]]), /action/);
  assert.throws(send('triche'), /log/);
  assert.throws(send([[1000, 2]], { difficulty: 'hardcore' }), /impossible/, 'pas d’indice en hardcore');
});

test('le défi du jour change à minuit, heure de Paris', () => {
  assert.equal(parisDate(new Date('2026-07-01T21:59:00Z')), '2026-07-01');
  assert.equal(parisDate(new Date('2026-07-01T22:01:00Z')), '2026-07-02');
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(dailyChallenge('2026-07-01'), dailyChallenge('2026-07-01'));
  assert.notEqual(dailyChallenge('2026-07-01').seed, dailyChallenge('2026-07-02').seed);
});

test('classement : meilleur score gardé, un défi par jour', () => {
  const { run } = play({ layout, seed: 5 });
  const entry = parseScore({ pseudo: ' Zoé<script> ', layout, seed: 5, variant: 'classic', difficulty: 'normal', log: run.log });
  assert.equal(entry.pseudo, 'Zoéscript');
  assert.ok(CATEGORIES.includes(entry.category));
  const board = emptyBoard();
  assert.deepEqual(submitSolo(board, entry), { rank: 1, improved: true, score: entry.score });
  assert.equal(submitSolo(board, { ...entry, score: entry.score - 1 }).improved, false);
  assert.equal(submitSolo(board, { ...entry, pseudo: 'Autre', score: entry.score + 1 }).rank, 1);
  assert.equal(board[entry.category].length, 2);

  const now = new Date('2026-07-01T12:00:00Z');
  const daily = { ...entry, category: 'daily', daily: '2026-07-01' };
  assert.throws(() => submitSolo(board, daily), { status: 403 });
  startDailyAttempt(board, { pseudo: entry.pseudo }, now);
  assert.throws(() => startDailyAttempt(board, { pseudo: entry.pseudo.toUpperCase() }, now), { status: 409 });
  submitSolo(board, daily);
  assert.throws(() => submitSolo(board, daily), { status: 409 });
  assert.equal(publicBoard(board, now).daily['2026-07-01'].length, 1);
});

test('pseudos, duels et anciens fichiers de classement', () => {
  assert.equal(cleanPseudo('a'), null);
  assert.equal(cleanPseudo(42), null);
  const board = emptyBoard();
  recordDuel(board, 'Ana', 'Bob', 61.23, layout, 'normal');
  assert.deepEqual(publicBoard(board).duel[layout].map((p) => [p.pseudo, p.wins, p.losses, p.best]), [['Ana', 1, 0, 61.2], ['Bob', 0, 1, null]]);
  assert.deepEqual(normalizeBoard({ duel: { ana: { wins: 2 } } }).duel, { all: { ana: { wins: 2 } } });
  assert.deepEqual(normalizeBoard(null), emptyBoard());
});
