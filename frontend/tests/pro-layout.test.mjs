import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
const P = await import('../src/sections/pro/pro-panels.ts');
const W = await import('../src/sections/pro/pro-workspaces.ts');

const editing = () => W.load(null).current;
const everyId = P.PANELS.map((p) => p.id);
const placed = (layout) => P.GROUPS.flatMap((group) => layout.groups[group]);
const whole = (layout) => assert.deepEqual([...placed(layout)].sort(), [...everyId].sort());

test('every panel starts in one place, the pictures in the middle', () => {
  const layout = editing();
  whole(layout);
  assert.deepEqual(layout.closed, P.SELDOM);
  assert.deepEqual(layout.groups.stage, ['youtube', 'source', 'edit', 'trim', 'cameras']);
  assert.equal(layout.groups.left[0], 'media');
  assert.equal(layout.groups.right[0], 'controls');
});

test('old and damaged layouts keep every panel', () => {
  const old = W.clean({ left: 'effects', right: 'color', stage: 'edit', leftWidth: 300 });
  whole(old);
  assert.deepEqual(old.groups, editing().groups);
  for (const bad of [null, 3, 'x', [], { groups: 'no', closed: 'no' }, { groups: { left: 5 } }])
    whole(W.clean(bad));
  const odd = W.clean({
    groups: {
      left: ['color', 'gone', 'color', 'source', 7, 'media'],
      right: ['media', 'effects'],
      stage: ['edit', 'history'],
    },
    closed: ['mixer', 'mixer', 'gone', 4],
  });
  whole(odd);
  assert.deepEqual(odd.groups.left.slice(0, 2), ['color', 'media']);
  assert.equal(odd.groups.right[0], 'effects');
  // A picture cannot sit at a side, nor a side panel in the middle.
  assert.equal(odd.groups.stage[0], 'edit');
  assert.ok(odd.groups.stage.includes('source'));
  assert.ok(odd.groups.left.includes('history'));
  // Panels it does not know yet wait in the list.
  assert.deepEqual(odd.closed, ['mixer', ...P.SELDOM]);
  // Once known, an open one stays open.
  const known = W.clean({ groups: editing().groups, closed: ['mixer'] });
  assert.deepEqual(known.closed, ['mixer']);
});

test('a panel moves to a chosen place', () => {
  const start = editing();
  const moved = P.place(start, 'color', 'left', 'browse');
  whole(moved);
  assert.deepEqual(moved.groups.left.slice(0, 3), ['media', 'color', 'browse']);
  assert.equal(moved.left, 'color');
  assert.ok(!moved.groups.right.includes('color'));
  assert.equal(P.place(start, 'media', 'left', null).groups.left.at(-1), 'media');
  // The side it left opens the neighbour.
  assert.equal(P.place(start, 'controls', 'left', null).right, 'masks');
});

test('a move that is not allowed changes nothing', () => {
  const start = editing();
  assert.equal(P.place(start, 'source', 'left', null), start);
  assert.equal(P.place(start, 'media', 'stage', null), start);
  assert.equal(P.place(start, 'gone', 'left', null), start);
  assert.equal(P.place(start, 'media', 'left', 'media'), start);
  assert.equal(P.place(start, 'media', 'left', 'browse'), start);
  assert.equal(P.step(start, 'media', -1), start);
  assert.equal(P.step(start, 'gone', 1), start);
  assert.equal(P.otherSide(start, 'trim'), start);
  assert.equal(P.closePanel(start, 'gone'), start);
});

test('moving one step passes over closed panels', () => {
  const layout = P.closePanel(editing(), 'browse');
  assert.deepEqual(P.visible(P.step(layout, 'media', 1), 'left').slice(0, 2), ['effects', 'media']);
  assert.deepEqual(P.visible(P.step(layout, 'effects', -1), 'left').slice(0, 2), [
    'effects',
    'media',
  ]);
  assert.equal(P.step(editing(), 'trim', -1).groups.stage[2], 'trim');
  assert.equal(P.otherSide(editing(), 'mixer').groups.left.at(-1), 'mixer');
});

test('closing opens the neighbour and opening brings it back where it was', () => {
  const start = editing();
  const closed = P.closePanel(start, 'media');
  assert.equal(closed.left, 'browse');
  assert.ok(!P.visible(closed, 'left').includes('media'));
  assert.equal(P.closePanel(closed, 'media'), closed);
  const back = P.showPanel(closed, 'media');
  assert.equal(back.left, 'media');
  assert.deepEqual(back.groups, start.groups);
  assert.deepEqual(back.closed, start.closed);
  // The last tab of a group hands over to the one before it.
  assert.equal(P.closePanel(P.showPanel(start, 'scopes'), 'scopes').right, 'mixer');
  const none = start.groups.right.reduce(P.closePanel, start);
  assert.deepEqual(P.visible(none, 'right'), []);
  assert.equal(P.openIn(none, 'right'), '');
});

test('in a narrow editor the right panels are listed with the left ones', () => {
  const layout = P.closePanel(editing(), 'masks');
  const list = P.visible(layout, 'left', true);
  assert.ok(list.includes('controls') && list.includes('media') && !list.includes('masks'));
  assert.deepEqual(P.visible(layout, 'right', true), []);
  assert.equal(P.openIn(layout, 'left', 'mixer', true), 'mixer');
  assert.equal(P.openIn(layout, 'left', 'masks', true), 'media');
  assert.equal(P.openIn(layout, 'left', 'mixer'), 'media');
});

test('built-in and saved layouts carry the arrangement', () => {
  const fresh = W.load(null);
  for (const name of Object.keys(W.BUILT_IN)) whole(W.choose(fresh, name).current);
  const assembly = W.choose(fresh, 'Assembly').current;
  assert.deepEqual([assembly.left, assembly.stage], ['media', 'source']);
  assert.deepEqual(P.visible(assembly, 'right'), []);
  const review = W.choose(fresh, 'Review').current;
  assert.deepEqual([review.left, review.stage], ['markers', 'edit']);
  assert.deepEqual(P.visible(review, 'right'), []);
  assert.deepEqual(W.choose(fresh, 'All panels').current.closed, []);

  const own = W.saveAs(
    { ...fresh, current: P.closePanel(P.place(fresh.current, 'color', 'left', 'media'), 'info') },
    'Mine'
  );
  const kept = W.load(JSON.stringify(own));
  assert.deepEqual(kept.current, own.current);
  assert.equal(W.choose(W.choose(kept, 'Editing'), 'Mine').current.groups.left[0], 'color');
});
