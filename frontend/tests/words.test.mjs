// The language layer: what is looked up, what is left alone, and every catalogue.
import test from 'node:test';
import assert from 'node:assert/strict';
import './extensionless.mjs';
import { readFileSync } from 'node:fs';

import { texts } from '../scripts/words.mjs';
const { say, spoken, setWords } = await import('../src/ui/words/say.ts');
const { LANGUAGES } = await import('../src/ui/languages.ts');
const A = await import('../src/ui/appearance.ts');

const WORDS = {
  Media: 'Medien',
  Music: 'Musik',
  Show: 'Zeigen',
  'Show {0}': '{0} zeigen',
  'Open {0}': '{0} öffnen',
  '{0} of {1}': '{0} von {1}',
  'Delete “{0}”': '„{0}“ löschen',
  '{0} files, {1}': '{0} Dateien, {1}',
  'Scale {0}, corner {1}': 'Ecke {1} von {0} skalieren',
};
test('texts are shown in the chosen language, others in English', () => {
  assert.equal(say('Media'), 'Media');
  setWords(WORDS);
  assert.equal(say('Media'), 'Medien');
  assert.equal(say(' Media '), ' Medien ');
  assert.equal(say('Never seen'), 'Never seen');
  assert.equal(say('constructor'), 'constructor');
  assert.equal(say('00:01:02:03'), '00:01:02:03');
  assert.equal(say('Open Media'), 'Medien öffnen');
  assert.equal(say('Scale Title, corner 2'), 'Ecke 2 von Title skalieren');
  setWords();
  assert.equal(say('Media'), 'Media');
});
test('names the user gave stay as they are', () => {
  setWords(WORDS);
  assert.equal(say('Delete “Music”'), '„Music“ löschen');
  // It would fit “{0} of {1}”, which is only for numbers.
  assert.equal(say('Best of summer'), 'Best of summer');
  assert.equal(say('3 of 12'), '3 von 12');
  // A channel called Music is not one called Musik.
  setWords({ ...WORDS, 'Upload to {0}': 'Hochladen zu {0}' });
  assert.equal(say('Upload to Music'), 'Hochladen zu Music');
  assert.equal(say('Show Music'), 'Music zeigen');
  assert.equal(say('Open constructor'), 'constructor öffnen');
  // Signs that mean something to a pattern are only text here.
  assert.equal(say('Show $1 {0} $&'), '$1 {0} $& zeigen');
  const mine = { translate: 'no', children: 'Music', title: 'Music', 'aria-label': 'Show Music' };
  assert.deepEqual(spoken('span', mine), { ...mine, 'aria-label': 'Music zeigen' });
  setWords();
});
test('an element shows a sentence with its values in one piece', () => {
  setWords(WORDS);
  const icon = { type: 'svg' };
  assert.deepEqual(spoken('p', { children: [icon, 12, ' files, ', '3 MB'] }).children, [
    icon,
    '12 Dateien, 3 MB',
    null,
    null,
  ]);
  const same = { children: [icon, 'Nothing to say'], value: 'Media' };
  assert.equal(spoken('p', same), same);
  // A component of the app gets the English text, because it may compare it.
  const props = { label: 'Media' };
  assert.equal(
    spoken(() => null, props),
    props
  );
  assert.equal(spoken({}, props).label, 'Medien');
  assert.equal(props.label, 'Media');
  setWords();
});

const catalogue = (code) =>
  JSON.parse(readFileSync(new URL(`../src/ui/words/${code}.json`, import.meta.url), 'utf8'));
const holes = (text) => [...text.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
test('every language has nearly every text, with all that is filled in', () => {
  const wanted = [...texts()];
  assert.ok(wanted.length > 1500);
  for (const [code] of LANGUAGES.slice(1)) {
    const words = catalogue(code);
    const missing = wanted.filter((text) => !words[text]);
    // A new text is shown in English until it is translated.
    assert.ok(missing.length < wanted.length / 20, `${code} lacks ${missing.length}`);
    for (const [from, to] of Object.entries(words)) {
      assert.deepEqual(holes(to), holes(from), `${code}: ${from}`);
      assert.ok(to.trim(), `${code}: ${from}`);
    }
  }
});

test('the look, language and size are read carefully and move in steps', () => {
  assert.deepEqual(A.readAppearance(null), A.USUAL);
  for (const bad of [
    '{',
    'null',
    '3',
    '{"look":"pink","zoom":9,"language":"xx","accent":1,"tips":"no","start":{}}',
  ])
    assert.deepEqual(A.readAppearance(bad), A.USUAL);
  const chosen = {
    language: 'ja',
    look: 'light',
    zoom: 1.25,
    accent: 'blue',
    contrast: true,
    motion: false,
    tips: false,
    start: 'list',
  };
  assert.deepEqual(A.readAppearance(JSON.stringify(chosen)), chosen);
  assert.equal(A.nextZoom(1, 1), 1.1);
  assert.equal(A.nextZoom(0.7, -1), 0.7);
  assert.equal(A.nextZoom(1.6, 1), 1.6);
  assert.deepEqual(A.LOOKS.map(A.nextLook), ['dark', 'light', 'auto', 'darkest']);
});
