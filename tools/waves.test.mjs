import test from 'node:test';
import assert from 'node:assert/strict';
import {Game} from '../src/sim.js';
import {CONFIG} from '../src/config.js';

test('neutral waves keep their opening pace, intensify smoothly, then stabilize', () => {
  const g = new Game();
  const opening = g.wavePace(45);
  assert.equal(opening.interval, CONFIG.global.waveEvery);
  let prev = opening;
  for (let t=46; t<=300; t++) {
    const now = g.wavePace(t);
    assert.ok(now.interval <= prev.interval);
    assert.ok(now.budget >= prev.budget);
    assert.ok(now.skeletonChance <= prev.skeletonChance);
    prev = now;
  }
  assert.equal(prev.interval, CONFIG.global.waveMinInterval);
  assert.ok(prev.budget > opening.budget);
  assert.ok(prev.skeletonChance < opening.skeletonChance);
  assert.deepEqual(g.wavePace(900), prev);
});

test('actual swarms mirror types and lanes, respect the timer and skip practice', () => {
  const g = new Game();
  g.t = 240;
  g.tutorial = true;
  g.updateWaves(1/60);
  assert.equal(g.units.length,0);
  g.tutorial = false;
  g.updateWaves(1/60);
  assert.equal(g.waveNo,1);
  const wave = side => g.units.filter(u => u.side === side).map(u => [u.type,u.lane,u.d]);
  assert.deepEqual(wave(0),wave(1));
  assert.ok(g.units.length && g.units.every(u=>u.neutral));
  g.updateWaves(g.wavePace(g.t).interval - 0.01);
  assert.equal(g.waveNo,1);
  g.updateWaves(0.02);
  assert.equal(g.waveNo,2);
});

test('paid and automatic hits apply different damage, capped at remaining HP', () => {
  const g = new Game();
  const p = g.players[0];
  const hit = neutral => {
    const u = g.spawnUnit('skeleton',1,0,0,null,null,neutral);
    u.d = 999;
    g.updateUnits(1/60);
  };
  hit(true);
  assert.equal(g.players[1].bunkerHp,99);
  assert.equal(p.damageDealt,0);
  hit(false);
  assert.equal(g.players[1].bunkerHp,97);
  g.players[1].bunkerHp = 1;
  hit(false);
  assert.equal(p.damageDealt,3);
  assert.equal(g.winner,0);
});

test('bosses and split units retain automatic scaling through Frenzy', () => {
  const g = new Game();
  g.t = 270;
  g.spawnBoss({units:[['pumpkin',1]]});
  const boss = g.units[0];
  assert.ok(boss.neutral);
  g.kill(boss);
  const imps = g.units.filter(u => u.type === 'imp');
  assert.ok(imps.length && imps.every(u => u.neutral && u.hpMult === boss.hpMult));
  const boost = CONFIG.global.lateSpeed * g.pace * g.lateStacks();
  assert.equal(g.speedMult(true),1 + boost * 0.5);
  assert.ok(g.speedMult(false) > g.speedMult(true));
  assert.ok(g.hpMult(false) > g.hpMult(true));
});

test('paid boosts grow gradually, stop at the cap and skip neutral waves and practice', () => {
  const g = new Game();
  assert.equal(g.paidRamp(false),0);
  g.t = 180;
  assert.equal(g.paidRamp(false),0.5);
  assert.equal(g.paidRamp(true),0);
  g.t = 300;
  assert.equal(g.paidRamp(false),1);
  g.tutorial = true;
  assert.equal(g.paidRamp(false),0);
});

test('extra setup time delays only the first automatic wave', () => {
  const g = new Game();
  g.t = CONFIG.global.waveStart + 5 - 1/60;
  g.updateWaves(1/60);
  assert.equal(g.waveNo,0);
  g.t += 1/60;
  g.updateWaves(1/60);
  assert.equal(g.waveNo,1);
  assert.equal(g.waveTimer,CONFIG.global.waveEvery);
});

test('all troop impacts are whole numbers even with Frenzy and partial shields', () => {
  const g = new Game();
  assert.equal(g.bunkerDamage('golem'),11);
  const p = g.players[1];
  p.shieldHp = 4;
  p.shieldUntil = 10;
  g.spawnUnit('golem',1,0).d = 999;
  g.updateUnits(1/60);
  assert.equal(p.shieldHp,0);
  assert.equal(p.bunkerHp,93);
  assert.equal(g.players[0].damageDealt,7);
  for (const t of [0,240,251.33,279.8,300]) {
    g.t = t;
    for (const id of Object.keys(CONFIG.undead)) {
      for (const neutral of [true,false]) {
        const damage = g.bunkerDamage(id,neutral);
        assert.ok(Number.isInteger(damage) && damage > 0,id);
      }
    }
  }
});
