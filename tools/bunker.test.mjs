import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Game} from '../src/sim.js';
import {bunkerStats, BUNKER_LEVELS, CONFIG} from '../src/config.js';
import {BUNKER} from '../src/arena.js';
import {buildUndead, buildDefender, DEFENDER_MODELS} from '../src/render/models.js';

test('legacy bunker stats are preserved, equipment bonuses stack independently', () => {
  for (const [i, level] of BUNKER_LEVELS.entries()) {
    const base = bunkerStats(i+1);
    assert.equal(base.bunkerMax, CONFIG.global.bunkerHealth + level.hp);
    assert.equal(base.reveal,level.reveal);
    assert.deepEqual(base.turret,level.turret);
    const full = bunkerStats(i+1,{armor:3,rifle:3,light:3});
    assert.equal(full.bunkerMax,base.bunkerMax+30);
    assert.ok(full.reveal>base.reveal && full.piercesFog);
    assert.ok(full.turret.damage>(base.turret?.damage||0));
    assert.equal(bunkerStats(i+1,{armor:1}).reveal,base.reveal);
  }
});

test('searchlight only pierces fog at rank two and inside the radius',()=>{
  for(const side of [0,1]) for(const light of [1,2,3]) {
    const mods = {bunkerLevel:3,bunkerGear:{light}};
    const game=new Game({mods:[mods,mods]});
    const unit=game.spawnUnit('ghost',side,1,1);
    const b=BUNKER[side];
    unit.x=b.x+1;unit.y=b.y;
    game.fogUntil[side][1]=10;
    game.updateReveal();
    assert.equal(unit.revealed,true);
    assert.equal(game.canTarget({side},{},unit),light>=2);
    const hp=unit.hp;
    game.updateBunkerTurrets(1/60);
    assert.equal(unit.hp<hp,light>=2);
    unit.x=b.x+game.players[side].reveal+0.1;
    assert.equal(game.canTarget({side},{},unit),false);
    assert.equal(game.fogUntil[side][1],10);
  }
});

test('both teams have distinct gear at all defender levels and on player undead',()=>{
  function colors(root) {
    const result=[];
    root.traverse(m=>{if (m.isMesh) result.push(m.material.color.getHex())});
    return result;
  }
  for(const id of Object.keys(DEFENDER_MODELS)) for(let lv=0;lv<3;lv++){
    for(const side of [0,1])assert.ok(colors(buildDefender(id,side,lv).root).includes(side?0xf41628:0x1162ff),id);
  }
  for(const id of Object.keys(CONFIG.undead).filter(id=>!['abom','lich'].includes(id))){
    for(const side of [0,1])assert.ok(colors(buildUndead(id,side).root).includes(side?0xf41628:0x1162ff),id);
    assert.ok(!colors(buildUndead(id).root).includes(0x1162ff));
  }
});
