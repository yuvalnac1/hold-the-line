// Compare hypothetical pacing rules without editing the designer's tuning file.
import { readFileSync } from 'node:fs';
import { Game } from '../src/sim.js';
import { AI, aiPickHand } from '../src/ai.js';
import { ARENAS, setArena, LANES, distToLane } from '../src/arena.js';
import { CONFIG, applyTuning, ALL_CARDS, STARTER_UNLOCKS, UNLOCK_ORDER } from '../src/config.js';

const tuning = JSON.parse(readFileSync(new URL('../public/tuning.json',import.meta.url)));
const runs = Number(process.argv[2] || 60);
const variants = [
  ['Current', {}],
  ['Less bunker HP', {bunkerHealth:75}],
  ['More waves', {waveEvery:7,waveGrowthPerMin:3}],
  ['Gradual A', {lateStart:115,lateJitter:25,lateEvery:16,lateHealth:.22}],
  ['Breach', {}, true],
  ['Gradual breach', {lateStart:115,lateJitter:25,lateEvery:16,lateHealth:.22}, true],
  ['Siege only', {}, 'siege'],
  ['Siege ramp', {lateStart:100,lateJitter:20,lateEvery:10,lateHealth:.30}, 'siege'],
  ['Gradual focused', {lateStart:105,lateJitter:20,lateEvery:12,lateHealth:.28}, true],
];
for (const [label, overrides, breach] of variants.filter(([name])=>!process.argv[3] || name.includes(process.argv[3]))) {
  applyTuning(tuning);
  const config = Object.assign(CONFIG.global,overrides);
  const times = [];
  for(let i=0;i<runs;i++){
    let seed = (i+1)*1399;
    Math.random = () => (seed = seed*16807%2147483647)/2147483647;
    setArena(ARENAS[i%ARENAS.length].id);
    const tier=i%3, bunkerLevel=1+tier*2;
    const pool=[STARTER_UNLOCKS,[...STARTER_UNLOCKS,...UNLOCK_ORDER.slice(0,9)],ALL_CARDS][tier];
    const mods={bunkerLevel,cardLevels:Object.fromEntries(pool.map(id=>[id,1+tier]))};
    const game = new Game({headless:true,hands:[aiPickHand(pool),aiPickHand(pool)],mods:[mods,mods]});
    if(label.startsWith('Gradual') || label==='Siege ramp') game.lateStacks = function(t=this.t){
      return Math.max(0,(t-config.lateStart-this.lateOffset)/config.lateEvery);
    };
    const bots=[0,1].map(side=>new AI(game,side,.1+.34*tier+.1*Math.random()));
    // Experimental siege order. Both bots concentrate a push and weaken
    // the three strongest guns covering that lane, with a per-side cooldown.
    if (breach === 'siege') {
      // Concentrate fire on up to three defenders. Each new strike extends
      // the damage while staying on that lane. No neutral unit can trigger it.
      const baseStats = game.liveStats.bind(game);
      const scaled = new WeakMap();
      game.liveStats = d => {
        const stats = baseStats(d);
        if (!(d.damagedUntil > game.t)) return stats;
        if (!scaled.has(stats)) scaled.set(stats,{...stats,damage:stats.damage*.35,burnDamage:(stats.burnDamage||0)*.35});
        return scaled.get(stats);
      };
      for(const bot of bots){
        const push = bot.push.bind(bot);
        let focus, until = 0;
        bot.push = (cards,lane,budget) => {
          if(game.t<until) lane=focus;
          const before=bot.me.spent.attack;
          push(cards,lane,budget);
          if(game.t<90 || bot.me.spent.attack-before<60)return;
          focus=lane;
          until=game.t+14;
          const side=1-bot.side;
          const distance=d=>distToLane(LANES[side][lane],d.x,d.y);
          const targets=game.defenders.filter(d=>d.side===side && d.type!=='commander' && distance(d)<baseStats(d).range);
          for(const d of targets.sort((a,b)=>distance(a)-distance(b)).slice(0,3))d.damagedUntil=until;
        };
      }
    } else if (breach) {
      const stats = game.liveStats.bind(game);
      const weakened = new WeakMap();
      game.liveStats = d => {
        const s = stats(d);
        if (!(d.breachedUntil > game.t)) return s;
        if (!weakened.has(s)) weakened.set(s,{...s,damage:s.damage*.25,burnDamage:(s.burnDamage||0)*.25});
        return weakened.get(s);
      };
      for(const bot of bots){
        const push = bot.push.bind(bot);
        let ready = 90;
        bot.push = (cards,lane,budget) => {
          const side = 1-bot.side;
          const targets = game.defenders.filter(d => d.side===side && d.type!=='commander' &&
            distToLane(LANES[side][lane],d.x,d.y) < stats(d).range);
          const power = d => stats(d).damage * stats(d).fireRate;
          if(game.t>=ready && targets.length && budget>=60 && bot.me.energy>=100){
            bot.me.energy-=40;
            ready=game.t+35;
            for(const d of targets.sort((a,b)=>power(b)-power(a)).slice(0,3)) d.breachedUntil=game.t+12;
          }
          push(cards,lane,budget);
        };
      }
    }
    while(!game.over && game.t<900){
      for(const ai of bots)ai.update(1/60);
      game.update(1/60);
    }
    if(!game.over) throw Error('Unfinished match');
    times.push(game.t);
  }
  const avg = list => Math.round(list.reduce((a,b)=>a+b,0)/list.length);
  const tiers=[0,1,2].map(k=>avg(times.filter((_,i)=>i%3===k)));
  times.sort((a,b)=>a-b);
  console.log(label,{avg:avg(times),tiers,realSeconds:Math.round(avg(times)/config.gameSpeed),under180:times.filter(t=>t<180).length,over300:times.filter(t=>t>300).length});
}
