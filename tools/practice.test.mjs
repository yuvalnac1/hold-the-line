import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim.js';
import { ARENAS, setArena, BUILD_TILES, distToLane, LANES } from '../src/arena.js';

test('the practice Rifleman stops the swarm even if the player takes time to read', () => {
  setArena(ARENAS[0].id);
  for (const t of [0, 60, 600]) {
    const g = new Game();
    g.tutorial = true;
    g.t = t;
    const d = g.placeDefender(0,'rifleman',11,9,true);
    assert.ok(g.upgrade(d));
    for (let k=0;k<3;k++) g.spawnUnit('skeleton',0,1,-k*0.85,null,null,true);
    for (let k=0;k<300;k++) g.update(1/60);
    assert.equal(g.players[0].kills,3);
    assert.equal(g.players[0].bunkerHp,g.players[0].bunkerMax);
  }
});

test('Samurai strikes, including whirlwind, stay on the closest lane on both sides', () => {
  for (const arena of ARENAS) {
    setArena(arena.id);
    for (const side of [0,1]) {
      const g = new Game();
      const tile = BUILD_TILES[side].find(t=>distToLane(LANES[side][2],t.x,t.y)<1.7 &&
        LANES[side].slice(0,2).every(l=>distToLane(l,t.x,t.y)>2));
      const d = g.placeDefender(side,'samurai',tile.i,tile.j,true);
      assert.equal(d.guardLane,2);
      // Overlap targets to isolate the lane restriction from the distance check.
      const enemies = [0,1,2,2].map(l => {
        const u = g.spawnUnit('zombie',side,l,1,null,100);
        u.x=d.x+1.65; u.y=d.y;
        return u;
      });
      const hp = () => enemies.map(u=>u.hp);
      d.cooldown=0;
      g.updateDefenders(1/60);
      assert.deepEqual(hp(),[100,100,97.5,100]);
      g.upgrade(d,true);g.upgrade(d,true);
      d.cooldown=0;
      g.updateDefenders(1/60);
      assert.deepEqual(hp(),[100,100,92.5,95]);
      assert.equal(g.laneCoverage(side,1),0);
    }
  }
});
