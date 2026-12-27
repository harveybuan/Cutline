// Starting a script, how it reads, and how to begin.
import type { ReactNode } from 'react';
import type { SetupDoes } from './pro-script-setup';
import type { Doc, Take } from './pro-script-model';
import type { MenuTarget } from './pro-script-does';
import type { Settings } from './pro-script-settings';

import { useState } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import MenuItem from '@mui/material/MenuItem';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { query } from './engine';
import { perform, useQuery } from './pro-fields';
import { useColourChoices } from './pro-script-tools';
import { RANGES, preroll } from './pro-script-settings';
import { Sheet } from '../studio/studio-controls';
import { covers, toggled, recolour, pictureTime } from './pro-script-model';
import { hitAt, EXAMPLE, videoFile, menuTarget } from './pro-script-does';

/** Empty rows left above imported text, so that pictures have room. */
export const FREE_ROWS = '\n'.repeat(5);
export const importScript = (name: string, text: string) =>
  perform<{ item: number }>('script.importText', {
    name,
    text: FREE_ROWS + text.replace(/^\uFEFF/, ''),
  });

export function NewScript({
  close,
  made,
}: {
  close: () => void;
  /** `blank` asks for typing to start at once. */
  made: (item: number, blank: boolean) => void;
}) {
  const [name, setName] = useState('Script');
  const [text, setText] = useState('');
  const create = async () => {
    const blank = !text.trim();
    const result = blank
      ? await perform<{ item: number }>('script.create', { name: name.trim() })
      : await importScript(name.trim(), text);
    if (!result) return;
    made(result.item, blank);
    close();
  };
  return (
    <Sheet title="New script" close={close}>
      <TextField size="small" label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <TextField
        multiline
        minRows={10}
        maxRows={20}
        label="Script text, one row for each line"
        helperText="Leave empty to type on a blank page"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button variant="contained" disabled={!name.trim()} onClick={() => void create()}>
        Create script
      </Button>
    </Sheet>
  );
}

const SLIDERS: [keyof typeof RANGES, string][] = [
  ['textSize', 'Text size'],
  ['rowSpacing', 'Row spacing'],
  ['leftMargin', 'Left margin'],
  ['wrap', 'Text width, per cent of the panel'],
  ['pictureWidth', 'Picture size'],
  ['lineWidth', 'Line width'],
  ['lineDistance', 'Line distance'],
];
const SHOWN = [
  ['keepPictures', 'Keep pictures in view while scrolling'],
  ['shading', 'Shade every other row'],
  ['lineNumbers', 'Show line numbers'],
  ['pageNumbers', 'Show page numbers'],
] as const;
const PREROLL = 'playback.linedScriptPrerollSeconds';

function Measure({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  onDone,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** The control was let go. */
  onDone?: () => void;
}) {
  return (
    <Box>
      <Typography variant="caption">
        {label}: {value}
      </Typography>
      <Slider
        size="small"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(_, next) => onChange(next as number)}
        onChangeCommitted={onDone}
      />
    </Box>
  );
}

export function Display({
  settings,
  change,
  close,
}: {
  settings: Settings;
  change: (next: Partial<Settings>) => void;
  close: () => void;
}) {
  const prefs = useQuery<{ values: { playback?: { linedScriptPrerollSeconds?: number } } }>(
    'prefs.get'
  );
  const [draft, setDraft] = useState<number>();
  const lead = draft ?? prefs?.values.playback?.linedScriptPrerollSeconds ?? 0.5;
  const commit = () => {
    if (draft !== undefined)
      void perform('prefs.set', { key: PREROLL, value: preroll(draft) }).then(() =>
        setDraft(undefined)
      );
  };
  return (
    <Sheet title="Script display" close={close}>
      {SLIDERS.map(([key, label]) => (
        <Measure
          key={key}
          label={label}
          value={settings[key]}
          min={RANGES[key][0]}
          max={RANGES[key][1]}
          onChange={(value) => change({ [key]: value })}
        />
      ))}
      <Measure
        label="Seconds played before a cue"
        value={lead}
        min={0}
        max={5}
        step={0.1}
        onChange={setDraft}
        onDone={commit}
      />
      <Stack>
        {SHOWN.map(([key, label]) => (
          <FormControlLabel
            key={key}
            label={label}
            control={
              <Switch
                checked={settings[key]}
                onChange={(e) => change({ [key]: e.target.checked })}
              />
            }
          />
        ))}
      </Stack>
    </Sheet>
  );
}

const STEPS = [
  'Make a new script or import a text file.',
  'Click the first line a take covers, then Shift-click the last.',
  'Drag a clip from the project onto those lines. Drop more clips on its picture for more takes.',
  'Double-click the line beside the text to hear it in Source.',
  'Press Record and click each line as you hear it. Double-click a mark to hear that reading again.',
];

/** Make the practice script, with a take over some lines when there is a video file. */
export async function addExample(files: { item: number; type: string }[]) {
  const made = await perform<{ item: number }>('script.importText', {
    name: EXAMPLE.name,
    text: EXAMPLE.text,
  });
  const video = videoFile(files);
  if (!made || !video) return made?.item;
  const script = await query<{ document: Doc }>('script.inspect', { item: made.item }).catch(
    () => undefined
  );
  const [start, end] = EXAMPLE.take.map((row) => script?.document.lines[row]?.id);
  if (start !== undefined && end !== undefined)
    await perform('script.addTake', {
      item: made.item,
      source: video.item,
      startLine: start,
      endLine: end,
    });
  return made.item;
}

export function Help({ example }: { example: () => void }) {
  return (
    <Box component="section" aria-label="How to use the script" sx={{ px: 2, py: 1, fontSize: 12 }}>
      <Box component="ol" sx={{ m: 0, pl: 2 }}>
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </Box>
      <Button size="small" onClick={example} sx={{ mx: -0.5 }}>
        Add an example script
      </Button>
    </Box>
  );
}

type Asked = { target: MenuTarget; x: number; y: number };
type Choice = { name: string; go: () => void; off?: boolean; stays?: boolean };
type Page = 'all' | 'take' | 'line' | 'outline' | 'clip';

function ScriptMenu({
  asked,
  close,
  item,
  doc,
  lines,
  files,
  does,
  takePicture,
}: {
  asked: Asked;
  close: () => void;
  item: number;
  doc: Doc;
  /** The selected lines. */
  lines: number[];
  files: { item: number; name: string }[];
  does: SetupDoes;
  takePicture: (take: Take) => void;
}) {
  const colours = useColourChoices();
  const [page, setPage] = useState<Page>('all');
  const { target } = asked;
  const slate = doc.slates.find((s) => s.id === target.slate);
  const take = slate?.takes.find((t) => t.id === ('take' in target ? target.take : undefined));
  if (!slate || (target.kind !== 'setup' && !take)) return null;

  const to = (name: string, next: Page): Choice => ({
    name,
    stays: true,
    go: () => setPage(next),
  });
  const colour = (pick: (value: string) => void): Choice[] =>
    colours.map((c) => {
      const [value, name] = typeof c === 'string' ? [c, c] : c;
      return { name, go: () => pick(value) };
    });
  const style = (change: Record<string, unknown>) =>
    void perform('script.setTakeStyle', { item, take: take!.id, ...change });

  const takeChoices = (): Choice[] => {
    const place = slate.takes.indexOf(take!);
    const range = lines.length
      ? { startLine: lines[0], endLine: lines[lines.length - 1] }
      : undefined;
    return [
      { name: 'Move left', off: place === 0, go: () => does.moveTake(take!.id, { direction: -1 }) },
      {
        name: 'Move right',
        off: place === slate.takes.length - 1,
        go: () => does.moveTake(take!.id, { direction: 1 }),
      },
      { name: 'Use as picture', go: () => takePicture(take!) },
      {
        name: 'Cover the selected lines',
        off: !range,
        go: () => void perform('script.setCoverage', { item, take: take!.id, ...range }),
      },
      to('Colour of the take…', 'take'),
      to('Link to another clip…', 'clip'),
      { name: 'Delete take', go: () => does.deleteTake(take!.id) },
    ];
  };

  const choices = (): Choice[] => {
    if (page === 'take') return colour((color) => style({ color }));
    if (page === 'outline')
      return colour(
        (color) => void perform('script.setTreeOutlineColor', { item, slate: slate.id, color })
      );
    if (page === 'clip')
      return files.map((f) => ({
        name: f.name,
        off: f.item === take!.source,
        go: () => void perform('script.rebindTake', { item, take: take!.id, source: f.item }),
      }));
    if (target.kind === 'setup') {
      const shown = slate.takes[0];
      return [
        {
          name: 'Show the picture in Source',
          off: !shown,
          go: () => does.cuePicture(shown.source, pictureTime(doc.lines, shown)),
        },
        to('Outline colour…', 'outline'),
        { name: 'Delete setup', go: () => does.deleteSlate(slate.id) },
      ];
    }
    if (target.kind === 'take') return takeChoices();
    if (target.kind === 'cover') {
      const { line } = target;
      const pen = (value: string | undefined) =>
        style({ lineColors: recolour(take!.line_colors, [line], value) });
      if (page === 'line')
        return [{ name: 'Same as the take', go: () => pen(undefined) }, ...colour(pen)];
      return [
        to('Colour of this line…', 'line'),
        {
          name: 'Toggle offscreen for this line',
          go: () => style({ offscreenLines: toggled(take!.offscreen_lines, [line]) }),
        },
        ...takeChoices(),
      ];
    }
    const mark = take!.marks?.find((m) => m.id === target.mark);
    if (!mark) return [];
    const covered = covers(doc.lines, take!);
    const at = covered.indexOf(mark.line);
    const move = (name: string, line: number | undefined): Choice => ({
      name,
      off: line === undefined,
      go: () => does.moveMark(take!.id, mark.id, line!),
    });
    return [
      { name: 'Hear it in Source', go: () => does.cueMark(take!.id, mark.id, true) },
      { name: 'Set its time again', go: () => does.markLine(take!.id, mark.line) },
      move('Move up a line', covered[at - 1]),
      move('Move down a line', covered[at + 1]),
      { name: 'Delete mark', go: () => does.deleteMark(take!.id, mark.id) },
    ];
  };

  return (
    // Made anew for each page, so that focus lands in the new list.
    <Menu
      key={page}
      open
      onClose={close}
      anchorReference="anchorPosition"
      anchorPosition={{ top: asked.y, left: asked.x }}
    >
      {choices().map((choice, at) => (
        <MenuItem
          translate="no"
          dense
          key={at}
          disabled={choice.off}
          onClick={() => {
            choice.go();
            if (!choice.stays) close();
          }}
        >
          {choice.name}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** Right-click, or Shift+F10, on the take numbers, marks, coverage lines and pictures. */
export function ScriptMenus({
  children,
  ...rest
}: Omit<Parameters<typeof ScriptMenu>[0], 'asked' | 'close'> & { children: ReactNode }) {
  const [asked, setAsked] = useState<Asked>();
  const ask = (from: EventTarget, x: number, y: number) => {
    const hit = hitAt(from as Element);
    const target = hit && menuTarget(rest.doc, hit);
    if (!target) return false;
    if (target.kind !== 'setup') rest.does.pickTake(target.slate, target.take);
    setAsked({ target, x, y });
    return true;
  };
  return (
    <Box
      onContextMenu={(e) => {
        if (ask(e.target, e.clientX, e.clientY)) e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
        const box = (e.target as HTMLElement).getBoundingClientRect();
        if (!ask(e.target, box.left, box.bottom)) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {children}
      {asked && <ScriptMenu {...rest} asked={asked} close={() => setAsked(undefined)} />}
    </Box>
  );
}
