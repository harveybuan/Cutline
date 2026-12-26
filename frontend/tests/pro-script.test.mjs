import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';

const S = await import('../src/sections/pro/pro-script-model.ts');
const L = await import('../src/sections/pro/pro-script-layout.ts');
const F = await import('../src/sections/pro/pro-script-search.ts');
const P = await import('../src/sections/pro/pro-script-settings.ts');
const A = await import('../src/sections/pro/pro-actions.ts');
const T = await import('../src/sections/pro/pro-script-actions.ts');

test('a take box shows the logged take, else the place in the setup', () => {
  assert.deepEqual(S.takeLabel(' 12b ', 1), { full: '12b', short: '12' });
  assert.deepEqual(S.takeLabel('  ', 3), { full: '3', short: '3' });
  assert.deepEqual(S.takeLabel(undefined, 2), { full: '2', short: '2' });
});

test('single lines take their own colour and give it back', () => {
  const take = { color: 'Blue', line_colors: [{ line: 1, color: 'Rose' }] };
  assert.equal(S.lineColour(take, 1), 'Rose');
  assert.equal(S.lineColour(take, 2), 'Blue');
  assert.deepEqual(S.recolour(take.line_colors, [1, 2], 'Teal'), [
    { line: 1, color: 'Teal' },
    { line: 2, color: 'Teal' },
  ]);
  assert.deepEqual(S.recolour(take.line_colors, [1], undefined), []);
  assert.deepEqual(S.recolour(undefined, [], 'Teal'), []);
});

test('offscreen is cleared only when every picked line has it', () => {
  assert.deepEqual(S.toggled([1], [1, 2]), [1, 2]);
  assert.deepEqual(S.toggled([1, 2, 3], [1, 2]), [3]);
  assert.deepEqual(S.toggled(undefined, [4]), [4]);
});

test('places in a row are counted as the engine counts them', () => {
  assert.equal(S.characters('a😀b', 3), 2);
  assert.equal(S.position('a😀b', 2), 3);
  assert.equal(S.position('ab', 9), 2);
});

test('picture frames stay inside the file', () => {
  assert.equal(S.stepped(100, -5, 40, 1000), 0);
  assert.equal(S.stepped(900, 5, 40, 1000), 960);
  assert.equal(S.stepped(0, 1, 40, 0), 0);
  assert.equal(S.shuttle(0), 1);
  assert.ok(S.shuttle(30) > S.shuttle(10));
  assert.equal(S.frameRate('25 fps'), 25);
  assert.equal(S.frameRate('nonsense'), 30);
  assert.equal(S.frameRate(undefined), 30);
});

test('Play and Record stop, switch and hand over', () => {
  const one = { id: 1, source: 9 };
  const started = S.nextPass(undefined, one, false);
  assert.equal(started.command, 'start');
  const recording = S.nextPass(started.pass, one, true);
  assert.deepEqual([recording.command, recording.pass.recording], ['keep', true]);
  assert.deepEqual(S.nextPass(recording.pass, one, true), { command: 'stop' });
  assert.equal(S.nextPass(recording.pass, { id: 2, source: 9 }, true).command, 'start');
});

test('only a clip from the project can be dropped', () => {
  assert.equal(S.draggedItem('{"item":4,"name":"a"}'), 4);
  for (const bad of ['', 'x', 'null', '{"item":"4"}', '{"item":0}'])
    assert.equal(S.draggedItem(bad), undefined);
});

const rows = [1, 2, 3, 4, 5, 6, 7, 8].map((id, at) => ({ id, top: at * 20, height: 20 }));
const sizes = {
  width: 800,
  textRight: 400,
  pictureWidth: 112,
  lineWidth: 4,
  lineDistance: 3,
};
const take = (id, start_line, end_line) => ({ id, start_line, end_line });
const block = L.pictureHeight(112) + L.NUMBER_HEIGHT;

test('pictures stand above their row, side by side when they would meet', () => {
  const doc = {
    lines: [],
    slates: [
      { id: 1, name: 'a', takes: [take(1, 6, 8), take(2, 6, 7)] },
      { id: 2, name: 'b', takes: [take(3, 7, 8)] },
    ],
  };
  const { setups, width, height } = L.layout(doc, rows, sizes);
  const [a, b] = setups;
  assert.equal(a.top, rows[5].top - block);
  assert.ok(a.left >= sizes.textRight);
  assert.ok(b.left >= a.left + a.width);
  const [first, second] = a.takes;
  assert.equal(second.x - first.x, L.pitch(4, 3));
  assert.ok(width >= b.left + b.width);
  assert.equal(height, 160);
});

test('a stored place is a part of the panel, and a moved picture keeps its row', () => {
  const doc = {
    lines: [],
    slates: [
      { id: 1, name: 'a', thumbnail_line: 8, thumbnail_x: 0.5, takes: [take(1, 1, 2)] },
      // Its lines are not there: it is left without coverage, and does not throw.
      { id: 2, name: 'b', thumbnail_x: 0, takes: [take(2, 90, 91)] },
    ],
  };
  const [a, b] = L.layout(doc, rows, sizes).setups;
  assert.equal(a.anchor, 7);
  assert.equal(a.left + a.width / 2, 400);
  assert.equal(b.takes.length, 0);
  assert.equal(b.left, 0);
  assert.deepEqual(L.layout(doc, [], sizes).setups, []);
});

test('rows, places and pinning hold at the edges', () => {
  assert.equal(L.rowAt(rows, -5), 0);
  assert.equal(L.rowAt(rows, 45), 2);
  assert.equal(L.rowAt(rows, 999), 7);
  assert.equal(L.rowAt([], 3), undefined);
  assert.equal(L.share(-20, 800), 0);
  assert.equal(L.share(400, 800), 0.5);
  assert.equal(L.share(10, 0), 0);
  assert.equal(L.share(NaN, 800), 0);
  assert.equal(L.pinned(50, 0, 500, 80), 50);
  assert.equal(L.pinned(50, 200, 500, 80), 200);
  assert.equal(L.pinned(50, 900, 500, 80), 420);
  assert.equal(L.zigzag(10, 8), '1,0 7,4 1,8 7,10');
});

test('search finds every place and goes round', () => {
  const lines = [
    { id: 1, text: 'No, no.' },
    { id: 2, text: 'Yes', scene: '4A' },
    { id: 3, text: 'NOW', page: '2' },
  ];
  const hits = F.findAll(lines, 'no');
  assert.deepEqual(
    hits.map((h) => [h.line, h.from]),
    [
      [1, 0],
      [1, 4],
      [3, 0],
    ]
  );
  assert.deepEqual(F.findAll(lines, '  '), []);
  assert.equal(F.stepHit(3, -1, 1), 0);
  assert.equal(F.stepHit(3, -1, -1), 2);
  assert.equal(F.stepHit(3, 2, 1), 0);
  assert.equal(F.stepHit(3, 0, -1), 2);
  assert.equal(F.stepHit(0, 0, 1), -1);
  assert.equal(F.hitCount(3, 1, 'no'), '2 of 3');
  assert.equal(F.hitCount(0, -1, 'zz'), 'No matches');
  assert.equal(F.hitCount(0, -1, ''), '');
  assert.deepEqual(
    F.pieces('No, no.', hits.slice(0, 2)).map((p) => p.text),
    ['No', ', ', 'no', '.']
  );
  assert.deepEqual(F.labelled(lines, 'scene'), [['2', '4A']]);
  assert.deepEqual(F.labelled(lines, 'page'), [['3', '2']]);
});

test('display settings survive damaged storage', () => {
  const fresh = P.readSettings(null);
  assert.equal(fresh.lineDistance, 3);
  assert.equal(fresh.keepPictures, true);
  for (const bad of ['{', 'null', '4', '"x"']) assert.deepEqual(P.readSettings(bad), fresh);
  const read = P.readSettings(
    '{"lineDistance":99,"textSize":"big","rowSpacing":-1,"shading":"yes","pageNumbers":false}'
  );
  assert.deepEqual(
    [read.lineDistance, read.textSize, read.rowSpacing, read.shading, read.pageNumbers],
    [10, fresh.textSize, 0, false, false]
  );
  assert.equal(P.preroll(7), 5);
  assert.equal(P.preroll(-1), 0);
  assert.equal(P.preroll(0.30000000000000004), 0.3);
  assert.equal(P.preroll(NaN), 0.5);
});

test('tabs keep the chosen order as scripts come and go', () => {
  assert.deepEqual(P.orderTabs([1, 2, 3], '[3,9,1,3]'), [3, 1, 2]);
  assert.deepEqual(P.orderTabs([1, 2], 'broken'), [1, 2]);
  assert.deepEqual(P.orderTabs([1, 2], '{"a":1}'), [1, 2]);
  assert.deepEqual(P.moveTab([1, 2, 3], 3, 0), [3, 1, 2]);
  assert.deepEqual(P.moveTab([1, 2, 3], 1, 9), [2, 3, 1]);
  assert.deepEqual(P.moveTab([1, 2], 7, 0), [1, 2]);
});

test('the actions reach the panel that is open, and only that one', () => {
  const ids = A.actionCommands().map((c) => c.id);
  for (const id of ['playTake', 'recordMarks', 'addMark', 'offscreen', 'find'])
    assert.ok(ids.includes(`app.script.${id}`));
  const seen = [];
  const first = T.onScriptTask((t) => seen.push(['first', t]));
  const second = T.onScriptTask((t) => seen.push(['second', t]));
  // The panel that left must not take the new one with it.
  first();
  A.runAction('app.script.pictureBack');
  assert.deepEqual(seen, [['second', 'pictureBack']]);
  second();
});

// The panel's sums live beside the calls they lead to. The parts in JSX are not needed here.
const { register } = await import('node:module');
register(
  'data:text/javascript,' +
    encodeURIComponent(
      "export const resolve=(s,c,n)=>/pro-(fields|script-source)$/.test(s)?{url:'data:text/javascript,export const perform=0,heard=0,focusSource=0',shortCircuit:true}:n(s,c)"
    )
);
const D = await import('../src/sections/pro/pro-script-does.ts');

test('dragging an end changes what a take covers, ends never crossing', () => {
  const lines = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  const take = { start_line: 2, end_line: 3 };
  assert.deepEqual(D.moveEnd(lines, take, 'end', 3), { startLine: 2, endLine: 4 });
  assert.deepEqual(D.moveEnd(lines, take, 'start', 0), { startLine: 1, endLine: 3 });
  assert.deepEqual(D.moveEnd(lines, take, 'start', 3), { startLine: 3, endLine: 3 });
  assert.deepEqual(D.moveEnd(lines, take, 'end', -5), { startLine: 2, endLine: 2 });
  // Stored the other way round, it is put in script order.
  assert.deepEqual(D.moveEnd(lines, { start_line: 3, end_line: 2 }, 'end', 3), {
    startLine: 2,
    endLine: 4,
  });
  assert.equal(D.moveEnd(lines, take, 'end', 2), undefined);
  assert.equal(D.moveEnd(lines, { start_line: 9, end_line: 3 }, 'end', 0), undefined);
});

test('what was right-clicked is found by its place', () => {
  const doc = {
    lines: [{ id: 1 }, { id: 2 }, { id: 3 }],
    slates: [
      {
        id: 7,
        takes: [
          { id: 8, start_line: 99, end_line: 99 },
          {
            id: 9,
            start_line: 2,
            end_line: 3,
            marks: [
              { id: 5, line: 1 },
              { id: 6, line: 3 },
            ],
          },
        ],
      },
    ],
  };
  const found = (hit) => D.menuTarget(doc, hit);
  // A take whose lines are gone has no number on the page.
  assert.deepEqual(found({ slate: 7, number: 0 }), { kind: 'take', slate: 7, take: 9 });
  assert.deepEqual(found({ take: 9, row: 1 }), { kind: 'cover', slate: 7, take: 9, line: 2 });
  // Only marks on covered lines are drawn.
  assert.deepEqual(found({ take: 9, mark: 0 }), { kind: 'mark', slate: 7, take: 9, mark: 6 });
  assert.deepEqual(found({ slate: 7 }), { kind: 'setup', slate: 7 });
  assert.equal(found({ slate: 70 }), undefined);
  assert.equal(found({ take: 9, row: 9 }), undefined);
  assert.equal(found({ take: 9, mark: 3 }), undefined);
  assert.equal(found({ slate: 7, number: 4 }), undefined);
});

test('the example script is about ten lines, with room above and a take over some', () => {
  const rows = D.EXAMPLE.text.split('\n');
  const spoken = rows.filter((r) => r.trim());
  assert.ok(spoken.length >= 9 && spoken.length <= 12);
  const [from, to] = D.EXAMPLE.take;
  assert.ok(from < to && rows[from].trim() && rows[to].trim());
  const files = [
    { item: 1, type: 'Audio' },
    { item: 2, type: 'Still Image' },
    { item: 3, type: 'Movie' },
  ];
  assert.equal(D.videoFile(files).item, 3);
  assert.equal(D.videoFile(files.slice(0, 2)), undefined);
});
