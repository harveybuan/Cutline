// Lined script: the script down the page, each setup's picture beside the lines it covers, and
// under it a coverage line for every take.
import type { BinItem } from './engine-types';
import type { ScriptTask } from './pro-script-actions';
import type { Doc, Line, Take } from './pro-script-model';
import type { Picked } from './pro-script-page';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

import { entriesOf, filesOf } from './pro-tree';
import { useLabels } from './pro-labels';
import { seconds, ticks } from './engine-types';
import { ScriptPage } from './pro-script-page';
import { ScriptTabs } from './pro-script-tabs';
import { scriptDoes } from './pro-script-does';
import { FindBar, TakeBar } from './pro-script-bar';
import { typingIn, scriptTyping } from './pro-script-typing';
import { perform, useQuery } from './pro-fields';
import { onScriptTask } from './pro-script-actions';
import { Tool, PanelBar } from '../editor/editor-controls';
import { usePass } from './pro-script-source';
import { seek, play, notify, useEngine } from './engine';
import { useTabs, useLogged, useScriptSettings } from './pro-script-hooks';
import { findAll, stepHit, hitCount } from './pro-script-search';
import {
  Help,
  Display,
  NewScript,
  addExample,
  ScriptMenus,
  importScript,
} from './pro-script-dialogs';
import {
  AddTake,
  TakeTools,
  LineTools,
  CoverEnds,
  SetupTools,
  useColourChoices,
} from './pro-script-tools';
import { span, covers, inEdit, stepped, toggled, recolour, pictureTime } from './pro-script-model';

type Script = { item: number; name: string; document: Doc };

export function ScriptPanel({ onCue }: { onCue: () => void }) {
  const { project, sequence } = useEngine();
  const all = (project?.root.children ?? []) as BinItem[];
  const scripts = entriesOf(all).filter((e) => e.type === 'Script');
  const files = filesOf(all);
  const [tools, setTools] = useState(true);
  const tabs = useTabs(scripts.map((s) => s.item));
  const item = tabs.active;
  const script = useQuery<Script>('script.inspect', item === undefined ? {} : { item });
  const doc = item !== undefined && script?.item === item ? script.document : undefined;

  const [settings, change] = useScriptSettings();
  const { colour } = useLabels();
  const choices = useColourChoices();
  const [picked, setPicked] = useState<Picked>({ lines: [] });
  const [shownIn, setShownIn] = useState<Record<number, number>>({});
  const [edit, setEdit] = useState(false);
  const [editing, setEditing] = useState<{ line: number; caret: number }>();
  const [words, setWords] = useState('');
  const [hit, setHit] = useState(-1);
  const [reveal, setReveal] = useState<{ line: number }>();
  const [adding, setAdding] = useState(false);
  const [display, setDisplay] = useState(false);
  const [help, setHelp] = useState(false);
  /** A blank script waiting to be read, so that typing can start on its fifth row. */
  const [blank, setBlank] = useState<number>();
  const anchor = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const { pass, toggle, stop } = usePass(item, onCue);
  const slates = doc?.slates ?? [];
  const takes = slates.flatMap((slate) => slate.takes.map((take) => ({ slate, take })));
  const current = takes.find((t) => t.take.id === picked.take);
  const setup = slates.find((s) => s.id === picked.slate) ?? current?.slate;
  const lines = picked.lines.filter((id) => doc?.lines.some((l) => l.id === id));
  const logged = useLogged(
    takes.map((t) => t.take.source).filter((s) => files.some((f) => f.item === s))
  );
  const hits = doc ? findAll(doc.lines, words) : [];
  /** The selected lines that a take covers. */
  const within = (take: Take) => covers(doc?.lines ?? [], take).filter((id) => lines.includes(id));

  useEffect(() => {
    setPicked({ lines: [] });
    setEditing(undefined);
    setHit(-1);
  }, [item]);
  useEffect(() => {
    if (blank === undefined || blank !== item || !doc) return;
    const line = doc.lines[Math.min(4, doc.lines.length - 1)];
    if (line) setEditing({ line: line.id, caret: 0 });
    setBlank(undefined);
  }, [blank, item, doc]);

  const select = (id: number, extend: boolean) => {
    const ids = doc!.lines.map((l) => l.id);
    const [a, b] = [ids.indexOf(extend ? anchor.current : id), ids.indexOf(id)];
    if (!extend || a < 0) anchor.current = id;
    const next = a < 0 ? [id] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
    setPicked((old) => ({ ...old, lines: next, mark: undefined }));
  };
  const jump = (line: number) => {
    select(line, false);
    setReveal({ line });
  };
  const step = (direction: 1 | -1) => {
    const next = stepHit(hits.length, hit, direction);
    setHit(next);
    if (next >= 0) setReveal({ line: hits[next].line });
  };

  const { moment, cueLine, markLine, does, drop } = scriptDoes({
    item,
    doc,
    picked,
    setPicked,
    lines,
    shownIn,
    setShownIn,
    select,
    files,
    wrap: settings.wrap,
    stop,
    onCue,
  });
  const setPicture = does.setPicture;
  const { typing, copy, paste, clipboard } = scriptTyping({
    item,
    doc,
    lines,
    edit,
    setEditing,
  });

  const markPicked = () => {
    if (!current) return notify('Select a take first', true);
    const line = within(current.take)[0];
    if (line === undefined) return notify('Select a line that this take covers', true);
    return void markLine(current.take.id, line);
  };
  const run = (recording: boolean) => {
    if (!current) return notify('Select a take first', true);
    if (!files.some((f) => f.item === current.take.source))
      return notify('Link this take to a clip first', true);
    setShownIn((old) => ({ ...old, [current.slate.id]: current.take.id }));
    return void toggle(current.take, within(current.take)[0] ?? current.take.start_line, recording);
  };
  const offscreen = () => {
    const ids = current ? within(current.take) : [];
    if (!ids.length) return notify('Select lines that this take covers', true);
    return void perform('script.setTakeStyle', {
      item,
      take: current!.take.id,
      offscreenLines: toggled(current!.take.offscreen_lines, ids),
    });
  };
  const colourLines = (pen: string) => {
    const ids = current ? within(current.take) : [];
    if (!ids.length) return notify('Select lines that this take covers', true);
    return void perform('script.setTakeStyle', {
      item,
      take: current!.take.id,
      lineColors: recolour(current!.take.line_colors, ids, pen === 'take' ? undefined : pen),
    });
  };
  const nudge = (frames: number) => {
    if (!current || !doc) return notify('Select a take first', true);
    const rate = logged.get(current.take.source)?.rate ?? 30;
    const length = logged.get(current.take.source)?.length || Number.MAX_SAFE_INTEGER;
    const from = pictureTime(doc.lines, current.take);
    return setPicture(current.take.id, stepped(from, frames, ticks(1 / rate), length));
  };

  // The actions of the app come here while the panel is on screen.
  const task = useRef<(t: ScriptTask) => void>(() => {});
  task.current = (name) => {
    const tasks: Record<ScriptTask, () => unknown> = {
      playTake: () => run(false),
      recordMarks: () => run(true),
      addMark: markPicked,
      offscreen,
      lineColour: () => colourLines(settings.pen),
      pictureBack: () => nudge(-1),
      pictureForward: () => nudge(1),
      find: () => search.current?.focus(),
    };
    tasks[name]();
  };
  useEffect(() => onScriptTask((t) => task.current(t)), []);

  const importFile = async (chosen?: File) => {
    if (!chosen) return;
    const result = await importScript(chosen.name.replace(/\.[^.]+$/, ''), await chosen.text());
    if (result) tabs.choose(result.item);
  };
  const usePicture = async (take: Take) => {
    const time = await moment(take);
    if (time === undefined) notify('Cue this take first, then find the moment in Source', true);
    else setPicture(take.id, time);
  };
  const playInEdit = async (take: Take) => {
    const found = await cueLine(take.id, within(take)[0] ?? take.start_line);
    if (!found) return;
    const segments = [...(sequence?.video ?? []), ...(sequence?.audio ?? [])].flatMap(
      (t) => t.items
    );
    const at = inEdit(segments, take.source, found.time);
    if (at === undefined) return void notify('Put this clip in the edit to hear the take', true);
    await seek(seconds(at));
    await play();
  };

  const line: Line | undefined =
    lines.length === 1 ? doc?.lines.find((l) => l.id === lines[0]) : undefined;
  return (
    <Stack
      component="section"
      aria-label="Script"
      onCopy={clipboard}
      onPaste={clipboard}
      onKeyDown={(e) => {
        // Menus are drawn elsewhere and keep their own keys.
        if (!e.currentTarget.contains(e.target as Node) || typingIn(e.target)) return;
        const erase = e.key === 'Delete' || e.key === 'Backspace';
        if (!erase && !(e.key === ' ' && pass)) return;
        // Delete in the script must never take clips off the timeline.
        e.preventDefault();
        e.stopPropagation();
        if (!erase) stop();
        else if (picked.mark && picked.take) does.deleteMark(picked.take, picked.mark);
      }}
      sx={{ height: 1, minHeight: 0 }}
    >
      <PanelBar icon="material-symbols:description-outline-rounded" title="Script">
        <Tool
          label="New script"
          icon="material-symbols:add-rounded"
          onClick={() => setAdding(true)}
        />
        <Tool
          label="Import a script file"
          icon="material-symbols:upload-file-outline-rounded"
          onClick={() => file.current?.click()}
        />
        <Tool
          label={edit ? 'Stop editing the words' : 'Edit the words'}
          icon="material-symbols:edit-outline-rounded"
          active={edit}
          disabled={!doc}
          onClick={() => {
            setEdit(!edit);
            setEditing(undefined);
          }}
        />
        <Tool
          label="Script display"
          icon="material-symbols:tune-rounded"
          onClick={() => setDisplay(true)}
        />
        <Tool
          label="How to use the script"
          icon="material-symbols:info-outline-rounded"
          active={help}
          onClick={() => setHelp(!help)}
        />
      </PanelBar>
      <input
        ref={file}
        type="file"
        hidden
        aria-label="Script file"
        accept=".txt,.fountain,text/plain"
        onChange={(e) => {
          void importFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {(help || !scripts.length) && (
        <Help example={() => void addExample(files).then((made) => made && tabs.choose(made))} />
      )}
      {!scripts.length && (
        <Typography variant="caption" color="text.secondary" sx={{ px: 2 }}>
          No script yet. Add one or import a text file.
        </Typography>
      )}
      {item !== undefined && (
        <ScriptTabs
          tabs={tabs.order}
          names={new Map(scripts.map((s) => [s.item, s.name]))}
          active={item}
          choose={tabs.choose}
          reorder={tabs.reorder}
        />
      )}
      {doc && (
        <>
          <FindBar
            lines={doc.lines}
            input={search}
            words={words}
            count={hitCount(hits.length, hit, words)}
            setWords={(next) => {
              setWords(next);
              setHit(-1);
            }}
            step={step}
            jump={jump}
          />
          <TakeBar
            disabled={!current}
            pass={pass}
            pen={settings.pen}
            choices={choices}
            does={{
              play: () => run(false),
              record: () => run(true),
              mark: markPicked,
              offscreen,
              colour: () => colourLines(settings.pen),
              setPen: (pen) => change({ pen }),
            }}
          />
          {edit && (
            <Stack direction="row" gap={1} sx={{ px: 2 }}>
              <Button size="small" disabled={!lines.length} onClick={() => void copy()}>
                Copy passage
              </Button>
              <Button size="small" onClick={() => paste('')}>
                Paste passage
              </Button>
            </Stack>
          )}
          <ScriptMenus
            item={item!}
            doc={doc}
            lines={lines}
            files={files}
            does={does}
            takePicture={usePicture}
          >
            <ScriptPage
              doc={doc}
              settings={settings}
              picked={{ ...picked, lines }}
              shownIn={shownIn}
              hits={hits}
              current={hits[hit]}
              reveal={reveal}
              edit={edit}
              editing={editing}
              typing={typing}
              recording={pass?.recording ? pass.take : undefined}
              logged={logged}
              colour={colour}
              does={does}
              onPick={(id, extend) => {
                select(id, extend);
                setPicked((old) => ({ ...old, slate: undefined }));
              }}
              onEdit={(id) =>
                setEditing({ line: id, caret: doc.lines.find((l) => l.id === id)!.text.length })
              }
              onDrop={drop}
            />
            <CoverEnds key={item} item={item!} doc={doc} />
          </ScriptMenus>
          <Button
            size="small"
            color="inherit"
            aria-expanded={tools}
            disabled={!lines.length && !current && !setup}
            onClick={() => setTools(!tools)}
            sx={{ flexShrink: 0, borderTop: 1, borderColor: 'divider', borderRadius: 0 }}
          >
            {!lines.length && !current && !setup
              ? 'Choose lines or a take to change them'
              : tools
                ? 'Hide the tools'
                : 'Show the tools'}
          </Button>
          <Box
            hidden={!tools || (!lines.length && !current && !setup)}
            sx={{
              flexShrink: 0,
              maxHeight: '40%',
              overflow: 'auto',
              pt: 1,
            }}
          >
            {current && (
              <TakeTools
                item={item!}
                take={current.take}
                slate={current.slate}
                markable={within(current.take).length > 0}
                marked={current.take.marks?.find((m) => within(current.take).includes(m.line))?.id}
                range={span(doc.lines, lines)}
                picked={lines}
                does={{
                  cue: () =>
                    void cueLine(
                      current.take.id,
                      within(current.take)[0] ?? current.take.start_line
                    ),
                  playInEdit: () => void playInEdit(current.take),
                  addMark: markPicked,
                  remarkTime: (mark) => {
                    const at = current.take.marks?.find((m) => m.id === mark)?.line;
                    if (at !== undefined) void markLine(current.take.id, at);
                  },
                  usePicture: () => void usePicture(current.take),
                  offscreen,
                  colourLines,
                  deleteTake: () => does.deleteTake(current.take.id),
                }}
              />
            )}
            {setup && (
              <SetupTools item={item!} slate={setup} onDelete={() => does.deleteSlate(setup.id)} />
            )}
            <AddTake item={item!} slates={doc.slates} range={span(doc.lines, lines)} />
            {line && <LineTools key={line.id} item={item!} line={line} />}
          </Box>
        </>
      )}
      {display && <Display settings={settings} change={change} close={() => setDisplay(false)} />}
      {adding && (
        <NewScript
          close={() => setAdding(false)}
          made={(made, empty) => {
            tabs.choose(made);
            if (empty) {
              setEdit(true);
              setBlank(made);
            }
          }}
        />
      )}
    </Stack>
  );
}
