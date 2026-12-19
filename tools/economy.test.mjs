import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim.js';
import { BUILD_TILES } from '../src/arena.js';

test('one soul pool refills passively, paid sends add recurring income, both caps hold', () => {
  const g = new Game({ hands: [['skeleton'], []] });
  const p = g.players[0];
  assert.equal(p.energy, 330);
  g.update(2);
  assert.ok(p.energy >= 336);
  const base = g.incomePerTick(0);
  g.sendUndead(0, 'skeleton', 0);
  assert.ok(Math.abs(g.incomePerTick(0) - base - 0.14) < 1e-8);
  p.eco = 1000;
  assert.equal(g.incomePerTick(0), base + 7);
  g.devEnergy(0, 500);
  g.update(2);
  assert.equal(p.energy, 400);
});

test('ten defenders per side, selling frees capacity and respects the soul cap', () => {
  const g = new Game();
  const deploy = ({i,j}) => g.placeDefender(0,'rifleman',i,j,true);
  for (const tile of BUILD_TILES[0].slice(0,10)) assert.ok(deploy(tile));
  assert.equal(deploy(BUILD_TILES[0][10]), null);
  g.devEnergy(0,500);
  g.sell(g.defenders[0]);
  assert.equal(g.players[0].energy,400);
  assert.ok(deploy(BUILD_TILES[0][10]));
});

test('final minute ramps continuously, practice stays untimed', () => {
  const g = new Game();
  assert.equal(g.lateStacks(240),0);
  assert.ok(g.lateStacks(270)>0 && g.lateStacks(270)<g.lateStacks(300));
  g.tutorial = true;
  g.t = 300;
  g.update(1/60);
  assert.equal(g.frenzy(),0);
  assert.equal(g.over,false);
});

test('at five minutes higher remaining health percentage wins, including a true draw', () => {
  for (const [hp, winner] of [[90,0],[80,-1],[70,1]]) {
    const g = new Game();
    Object.assign(g.players[0], {bunkerMax:100,bunkerHp:hp});
    Object.assign(g.players[1], {bunkerMax:150,bunkerHp:120});
    g.t = 300 - 1/60;
    g.update(1/60);
    assert.equal(g.winner,winner);
    assert.equal(g.endReason,'time');
  }
});

test('kills pay immediately, neutral waves pay less, excess is discarded', () => {
  const g = new Game();
  const p = g.players[0];
  const kill = neutral => g.kill(g.spawnUnit('skeleton',0,0,0,{neutral}));
  kill(false);
  assert.equal(p.energy,330.75);
  kill(true);
  assert.ok(Math.abs(p.energy - 330.8625) < 1e-8);
  p.energy = 399.9;
  kill(false);
  assert.equal(p.energy,400);
});
