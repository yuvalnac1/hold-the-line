import test from 'node:test';
import assert from 'node:assert/strict';
import {ALL_CARDS, STARTER_UNLOCKS} from '../src/config.js';
import {validHand, fillHand, progress, cardGroup, GROUPS} from '../src/progress.js';
import {aiPickHand} from '../src/ai.js';

test('starter mix is 5/4/3 and older saves keep all eleven selections', () => {
  assert.deepEqual(GROUPS.map(g => fillHand([]).filter(id => cardGroup(id) === g).length), [5,4,3]);
  assert.equal(validHand(['skeleton','skeleton','dragon','imp','unknown']).length,1);
  progress.owned = ALL_CARDS;
  const old = ALL_CARDS.slice(-11);
  assert.equal(fillHand(old).length,12);
  assert.ok(old.every(id => fillHand(old).includes(id)));
});
test('all legal category splits survive validation, auto-fill and grouping', () => {
  progress.owned = ALL_CARDS;
  const groups = GROUPS.map(g => ALL_CARDS.filter(id => cardGroup(id) === g));
  for (let a=0;a<=10;a++) for (let d=0;d<=10;d++) {
    const m=12-a-d;
    if (m<0 || m>8) continue;
    const chosen = groups.flatMap((group,i) => group.slice(0,[a,d,m][i]));
    assert.deepEqual(fillHand(chosen),chosen);
    assert.deepEqual(validHand([...chosen,...ALL_CARDS]),chosen);
  }
});
test('bot can also fill twelve slots when the recommended mix is unavailable', () => {
  for (const pool of [STARTER_UNLOCKS, ALL_CARDS, ALL_CARDS.slice(-12)]) {
    const hand = aiPickHand(pool);
    assert.equal(hand.length,12);
    assert.equal(new Set(hand).size,12);
    assert.ok(hand.every(id => pool.includes(id)));
  }
});
