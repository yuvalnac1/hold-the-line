import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim.js';
import { AI, aiPickHand } from '../src/ai.js';
import { ARENAS, setArena } from '../src/arena.js';
import { STARTER_UNLOCKS } from '../src/config.js';

for (const a of ARENAS) test(a.name + ' covers a bottom rush and all three lanes', () => {
  setArena(a.id);
  for (const guided of [false,true]) {
    const g = new Game({hands:[STARTER_UNLOCKS, aiPickHand(STARTER_UNLOCKS)],headless:true});
    g.guided = guided;
    const ai = new AI(g,1,0.18);
    for(let j=0;j<6;j++) g.sendUndead(0,'zombie',2);
    for(let k=0;k<2400;k++){
      ai.update(1/60);g.update(1/60);
      if(k===110) assert.ok(g.laneCoverage(1,2)>0);
      if(k===235) for(const lane of [0,1,2]) assert.ok(g.laneCoverage(1,lane)>0);
      if(guided && k===1700) assert.equal(g.players[1].sent,0);
    }
    assert.ok(!g.over);
  }
});
