import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim.js';
import { CONFIG } from '../src/config.js';
import { ARENAS, setArena } from '../src/arena.js';

const dt = 1 / 60;
function squad(count, side = 0) {
  const game = new Game({headless:true});
  game.sendUndead(side, 'golem', 1, true);
  for (let i=0; i<count; i++) game.sendUndead(side, 'skeleton', 1, true, .55 * (1.35 + i));
  return game;
}

test('mixed squads catch up, maintain order and arrive earlier on both sides of every arena', () => {
  for (const arena of ARENAS) {
    setArena(arena.id);
    for (const side of [0,1]) {
      const times = [];
      for (const count of [0,1,2,3,5]) {
        const g = squad(count, side);
        const [lead,...tail] = g.units;
        let peak = 0, ticks = 0;
        while (lead.alive && ticks++ < 6000) {
          g.updateUnits(dt);
          peak = Math.max(peak,lead.pushBonus);
          for (const u of tail) assert.ok(u.d < lead.d);
        }
        assert.ok(!lead.alive);
        assert.equal(peak, Math.min(count,3)*15);
        times.push(ticks);
      }
      assert.ok(times[0]>times[1] && times[1]>times[2] && times[2]>times[3]);
      assert.equal(times[3],times[4]);
    }
  }
});

test('freeze halts a push, thaw resumes it, and losing the pusher ends it',()=>{
  const g=squad(1);
  for(let i=0;i<120;i++)g.updateUnits(dt);
  const [lead,back]=g.units;
  assert.equal(lead.pushBonus,15);
  const at=lead.d;
  g.freezeUntil[1][1]=1;
  g.updateUnits(dt);
  assert.equal(lead.d,at);
  assert.equal(lead.pushBonus,0);
  g.t=2;
  g.updateUnits(dt);
  assert.equal(lead.pushBonus,15);
  back.alive=false;
  g.updateUnits(dt);
  assert.equal(lead.moveSpeed, CONFIG.undead.golem.speed);
});

test('no boost from other lanes, other sides, ghosts, flyers, distant or neutral troops',()=>{
  const g=squad(0);
  const lead=g.units[0];
  lead.d=4;
  g.spawnUnit('skeleton',1,0,3.6);
  g.spawnUnit('skeleton',0,1,3.6);
  g.spawnUnit('ghost',1,1,3.6);
  g.spawnUnit('bats',1,1,3.6);
  g.spawnUnit('skeleton',1,1,3.6,null,null,true);
  g.spawnUnit('skeleton',1,1,1);
  g.updateUnits(dt);
  assert.equal(lead.pushBonus,0);
});

test('slower units behind cannot accelerate the front',()=>{
  const g=new Game({headless:true});
  const lead=g.spawnUnit('skeleton',1,1,3);
  g.spawnUnit('golem',1,1,2.6);
  g.updateUnits(dt);
  assert.equal(lead.pushBonus,0);
});

test('separate sends on one tick form a line behind the golem', () => {
  const g=squad(0);
  g.sendUndead(0,'skeleton',1,true);
  g.sendUndead(0,'skeleton',1,true);
  for(let i=0;i<180;i++)g.updateUnits(dt);
  const [front,a,b]=g.units;
  assert.ok(front.d>a.d && a.d>b.d);
  assert.equal(front.pushBonus,30);
});
