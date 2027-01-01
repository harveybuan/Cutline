// Pure helpers over the engine's command list: inputs, shortcuts, menus and what the app keeps
// for itself. No React and no engine calls, so Node can test them.
import type { Command } from './engine-types';

import { TICKS } from './engine-types';
import { LABELS } from './pro-label-names';

export type Kind =
  | 'number'
  | 'ticks'
  | 'text'
  | 'bool'
  | 'choice'
  | 'color'
  | 'path'
  | 'paths'
  | 'id'
  | 'ids'
  | 'pair'
  | 'json';
export type Field = {
  name: string;
  kind: Kind;
  required: boolean;
  choices?: string[];
  default?: string;
  label?: string;
};
export type Values = Record<string, string | boolean>;

/** Commands the app handles itself or hides, each with why. */
export const OWN: Record<string, string> = {
  'file.newProject': 'The app creates projects itself.',
  'file.newProjectFromTemplate': 'The app creates projects itself.',
  'file.open': 'The app opens projects itself.',
  'file.openDemoProject': 'The app has its own start page.',
  'file.save': 'The app saves projects itself.',
  'file.saveAs': 'The app saves projects itself.',
  'file.saveCopy': 'The app saves projects itself.',
  'file.saveAll': 'The app holds one project.',
  'file.revert': 'The app reopens projects itself.',
  'file.closeProject': 'The app closes projects itself.',
  'file.closeAllProjects': 'The app holds one project.',
  'file.closeAllOtherProjects': 'The app holds one project.',
  'file.recover': 'The app offers it when the project it belongs to is opened.',
  'file.discardRecovery': 'Deletes recovery files from disk.',
  'home.hideDemoProject': 'The app has its own start page.',
  'project.freeform.options': 'The app has no freeform view.',
  'project.cleanUpBackups': 'Deletes backup files from disk.',
  'mediaCache.clean': 'Deletes cache files from disk.',
  'sequence.deleteRenderFiles': 'Deletes render files from disk.',
  'sequence.deleteRenderFilesInToOut': 'Deletes render files from disk.',
  'export.queue.addBin': 'Exports go through the export window.',
  'export.queue.start': 'Exports go through the export window.',
  'export.queue.retry': 'Exports go through the export window.',
  'audio.voiceover.start': 'The record button does this together with playback.',
  'audio.voiceover.sync': 'The record button does this together with playback.',
  'audio.voiceover.stop': 'The record button does this together with playback.',
  'graphics.template.remove': 'Deletes a template file from disk.',
};
/** Inputs never offered: they delete files, or ask for a number only the engine knows. */
export const HIDDEN_FIELDS: Record<string, string[]> = {
  'media.makeOffline': ['deleteFiles'],
};
/** Details the app writes on files. YouTube clips stop working if they are changed. */
export const APP_DETAILS = [
  'YouTube Video',
  'YouTube Shift',
  'Cutline Source',
  'Cutline Original',

  'Cutline Original Made',
];
export const isAppDetail = (name: string) =>
  APP_DETAILS.some((d) => d.toLowerCase() === name.trim().toLowerCase());
/** Inputs the engine fills from the selection and playhead when they are left out. */
const CONTEXT = [
  'clip',
  'clips',
  'items',
  'item',
  'sequence',
  'track',
  'bin',
  'time',
  'target',
  'reference',
  'caption',
  'captions',
  'layer',
  'layers',
  'marker',
  'markers',
  'merge',
  'begin',
  'wait',
];
const ALIAS: Record<string, string> = {
  'file.exportGraphicsTemplate': '{"name":str,"category":str?,"description":str?,"path":str?}',
};

/** The engine's own product names are not shown to people. */
export const clean = (text: string) =>
  text
    .replace(/FilmCraft/g, 'Cutline')
    .replace(/Lumetri/g, 'Color')
    .replace(/Essential Sound/g, 'Sound');

/** Split at commas that are not inside brackets or quotes. */
function split(body: string) {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && !depth) {
      parts.push(body.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(body.slice(from));
  return parts;
}
/** The inside of the first `{...}`. Later ones are other ways to call the same command. */
function firstObject(text: string) {
  if (!text.startsWith('{')) return '';
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    if (quoted) continue;
    if (text[i] === '{') depth++;
    if (text[i] === '}' && !--depth) return text.slice(1, i);
  }
  return text.slice(1);
}
/** Remove remarks in parentheses. */
const bare = (text: string) => {
  let out = text;
  let last = '';
  while (out !== last) {
    last = out;
    out = out.replace(/\s*\([^()]*\)/g, '');
  }
  return out.trim();
};

function kindOf(name: string, type: string): Pick<Field, 'kind' | 'choices'> {
  // "a"|"b" lists the choices one by one. A <placeholder> among them is not one.
  if (/^"[^"|]*"(\|"[^"]*")+$/.test(type)) {
    const listed = [...type.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    return { kind: 'choice', choices: listed.filter((c) => !c.startsWith('<')) };
  }
  if (type.startsWith('label_or_hex')) return { kind: 'choice', choices: LABELS };
  const quoted = /^"([^"]*)"/.exec(type)?.[1];
  if (quoted?.startsWith('#')) return { kind: 'color' };
  if (quoted?.includes('|')) return { kind: 'choice', choices: quoted.split('|') };
  if (name === 'path') return { kind: 'path' };
  if (name === 'paths') return { kind: 'paths' };
  if (/^bool/.test(type)) return { kind: 'bool' };
  if (/^-?\d+(\|-?\d+)+$/.test(type)) return { kind: 'choice', choices: type.split('|') };
  if (/^ticks/.test(type)) return { kind: 'ticks' };
  if (/^(u32|i64|f32|f64|int|n\b|frames|percent|index|px|char|-?\d+\.\.)/.test(type))
    return { kind: 'number' };
  if (/^\[(id|itemId|binId|str|family)/.test(type)) return { kind: 'ids' };
  if (/^\[[a-z],[a-z]\]/i.test(type)) return { kind: 'pair' };
  if (/^[[{]/.test(type) || /^(any|object|ExportSettings|range)/.test(type))
    return { kind: 'json' };
  if (/^(id|itemId|binId|clip)\b/.test(type)) return { kind: 'id' };
  return { kind: 'text' };
}

/** The inputs a command takes, read from the engine's description of them. */
export function parseParams(params: string): Field[] {
  const fields: Field[] = [];
  for (const part of split(firstObject(params.trim()))) {
    const found = /^\s*"(\w+)"\s*:\s*([\s\S]*)$/.exec(part);
    if (!found) continue;
    const [, name, rest] = found;
    let type = bare(rest);
    let fallback: string | undefined;
    const equals = /=(?=[^"]*(?:"[^"]*"[^"]*)*$)/.exec(type);
    if (equals) {
      fallback = type.slice(equals.index + 1).replace(/^"(.*)"\??$/, '$1');
      type = type.slice(0, equals.index);
      fallback = fallback.replace(/\?$/, '');
    }
    const optional = type.endsWith('?');
    if (optional) type = type.slice(0, -1);
    // "time":ticks|"frame":i64 names other ways to say the same thing, all of them optional.
    const either = /\|"\w+":/.test(type);
    fields.push({
      name,
      ...kindOf(name, type),
      required: !optional && !either && fallback === undefined,
      default: fallback,
    });
  }
  return fields;
}

export const fieldsOf = (command: Pick<Command, 'id' | 'params'>) =>
  parseParams(ALIAS[command.id] ?? command.params).filter(
    (f) => !HIDDEN_FIELDS[command.id]?.includes(f.name)
  );

/** The fields a generated form shows. */
export const formFields = (command: Pick<Command, 'id' | 'params'>) =>
  fieldsOf(command).filter((f) => f.required || !CONTEXT.includes(f.name));

/** Whether to ask before running. */
export function needsForm(command: Pick<Command, 'id' | 'label' | 'params'>) {
  const fields = formFields(command);
  if (fields.some((f) => f.kind === 'path' || f.kind === 'paths')) return true;
  if (fields.some((f) => f.required && f.kind !== 'bool')) return true;
  return command.label.endsWith('…') && fields.length > 0;
}

/** What the form holds, turned into the command's input. Blank inputs are left out. */
export function toInput(fields: Field[], values: Values) {
  const input: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const id = (text: string) => (/^\d+$/.test(text) ? Number(text) : text);
  for (const field of fields) {
    const value = values[field.name];
    if (field.kind === 'bool') {
      if (value !== undefined && value !== '') input[field.name] = value === true;
      continue;
    }
    const text = String(value ?? '').trim();
    if (!text) {
      if (field.required) errors[field.name] = 'Required';
      continue;
    }
    if (field.kind === 'number' || field.kind === 'ticks') {
      const n = Number(text);
      if (!Number.isFinite(n)) errors[field.name] = 'Enter a number';
      else input[field.name] = field.kind === 'ticks' ? Math.round(n * TICKS) : n;
    } else if (field.kind === 'id') input[field.name] = id(text);
    else if (field.kind === 'ids')
      input[field.name] = text
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .map(id);
    else if (field.kind === 'paths') input[field.name] = text.split('\n').filter(Boolean);
    else if (field.kind === 'pair') {
      const pair = text.split(/[,x×]/).map(Number);
      if (pair.length !== 2 || !pair.every(Number.isFinite))
        errors[field.name] = 'Enter two numbers';
      else input[field.name] = pair;
    } else if (field.kind === 'json') {
      try {
        input[field.name] = JSON.parse(text);
      } catch {
        errors[field.name] = 'Enter valid JSON';
      }
    } else if (field.kind === 'choice' && /^-?\d+$/.test(text)) input[field.name] = Number(text);
    else input[field.name] = text;
  }
  return { input, errors };
}

export type Keys = { meta: boolean; ctrl: boolean; alt: boolean; shift: boolean; key: string };
export function parseShortcut(shortcut: string): Keys {
  const parts = shortcut.split('+');
  // A trailing "+" is the key itself.
  const key = parts.pop() || '+';
  return {
    meta: parts.includes('Cmd'),
    ctrl: parts.includes('Ctrl'),
    alt: parts.includes('Alt'),
    shift: parts.includes('Shift'),
    key,
  };
}
const CODES: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Space: 'Space',
  Backquote: '`',
  Backslash: '\\',
};
export type KeyPress = {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};
/** The key's name as shortcuts write it. Letters come from the key's place, so Alt keeps them. */
export function keyName({ key, code }: Pick<KeyPress, 'key' | 'code'>) {
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^(Digit|Numpad)\d$/.test(code)) return code.slice(-1);
  return CODES[code] ?? key.replace(/^Arrow/, '');
}
export function matches(press: KeyPress, shortcut: string) {
  const k = parseShortcut(shortcut);
  return (
    press.metaKey === k.meta &&
    press.ctrlKey === k.ctrl &&
    press.altKey === k.alt &&
    press.shiftKey === k.shift &&
    keyName(press) === k.key
  );
}
const SIGNS: Record<string, string> = {
  Right: '→',
  Left: '←',
  Up: '↑',
  Down: '↓',
  Backspace: '⌫',
  Delete: '⌦',
  Enter: '↩',
};
export function shortcutText(shortcut: string) {
  const k = parseShortcut(shortcut);
  return (
    (k.ctrl ? '⌃' : '') +
    (k.alt ? '⌥' : '') +
    (k.shift ? '⇧' : '') +
    (k.meta ? '⌘' : '') +
    (SIGNS[k.key] ?? k.key)
  );
}

/** Every command the search offers. */
export const searchable = (commands: Command[]) => commands.filter((c) => !c.query && !OWN[c.id]);

export const MENUS = [
  'File',
  'Edit',
  'Clip',
  'Sequence',
  'Markers',
  'Graphics',
  'View',
  'Playback',
  'Help',
];
export type Node = { label: string; command?: Command; children?: Node[] };
/** The menus, with submenus, in the order the engine lists the commands. */
export function menuTree(commands: Command[]) {
  const roots: Node[] = MENUS.map((label) => ({ label, children: [] }));
  for (const command of searchable(commands)) {
    let node = roots.find((r) => r.label === command.menu[0]);
    if (!node) continue;
    for (const label of command.menu.slice(1)) {
      let next: Node | undefined = node.children!.find((c) => c.children && c.label === label);
      if (!next) node.children!.push((next = { label, children: [] }));
      node = next;
    }
    node.children!.push({ label: clean(command.label), command });
  }
  return roots.filter((r) => r.children!.length);
}
