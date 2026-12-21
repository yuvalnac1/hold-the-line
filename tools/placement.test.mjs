import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { View } from '../src/render/view.js';
import { Game } from '../src/sim.js';

test('placement previews show only the relevant tiles, paths or spell area', () => {
  // Use the real Three.js helpers without a WebGL context.
  const view = Object.assign(Object.create(View.prototype), { scene: new Scene() });
  view.buildHelpers();
  const game = new Game();
  function check(id, tiles, left, right, half = 0) {
    view.guideCard(id, game);
    view.clearPreview();
    assert.equal(view.tiles.visible, tiles, id);
    assert.deepEqual(view.laneRibbons.map(row => row.filter(m => m.visible).length), [left,right], id);
    assert.equal(view.halfHi.visible ? Math.sign(view.halfHi.position.x) : 0, half, id);
  }
  check('rifleman', true, 0, 0);
  for (const id of ['skeleton', 'fog']) check(id, false, 0, 3);
  check('freeze', false, 3, 0);
  for (const id of ['shield', 'flare', 'warcry']) check(id, false, 0, 0, -1);
  for (const id of ['vigor', 'raise', 'emp']) check(id, false, 0, 0, 1);
  game.tutorial = true;
  check('fog', false, 0, 1);
  assert.ok(view.laneRibbons[1][1].visible);
  check(null, false, 0, 0);
});
