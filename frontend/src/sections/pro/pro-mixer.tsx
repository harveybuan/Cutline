// The audio mixer: a strip for every track, submix and the Mix, as the engine reports them.
import type { SetValue } from './pro-params';
import type { EffectInfo } from './engine-types';

import { useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';

import { db, tagged } from './pro-values';
import { MODES, writes, Control, ClipStrip, playheadTime } from './pro-automation';
import { Tool, Value } from '../editor/editor-controls';
import { Bar, FLOOR } from './pro-meter';
import { MIX, run, query, useLevels, useEngine, useEffects, usePlayhead } from './engine';
import { Pick, Hint, Range, useDrag, ParamControl } from './pro-params';

type Insert = {
  slot: number;
  effect: string;
  name: string;
  enabled: boolean;
  params: Record<string, unknown>;
};
type Send = {
  send: number;
  target: string;
  levelDb: number;
  pan: number;
  preFader: boolean;
  muted: boolean;
};
type Strip = {
  id: number;
  ref: string;
  name: string;
  kind: 'audio' | 'submix' | 'mix';
  mode: string;
  solo: boolean;
  recordArm: boolean;
  output: string;
  inserts: Insert[];
  sends: Send[];
  at: { volumeDb: number; pan: number; mute: boolean };
};

type Recording = { touch: (value: number) => void; release: () => void };

function Fader({
  label,
  value,
  record,
  onSet,
}: {
  label: string;
  value: number;
  /** Set while playing in a mode that writes the moves down. */
  record?: Recording;
  onSet: SetValue;
}) {
  // Strips cannot merge steps, so only the place the fader is let go counts.
  const drag = useDrag<number>(record ? () => Promise.resolve(record.release()) : onSet, false);
  const shown = drag.held ?? value;
  return (
    <Stack alignItems="center" spacing={0.75}>
      <Slider
        orientation="vertical"
        size="small"
        aria-label={label}
        getAriaValueText={db}
        min={-60}
        max={15}
        step={0.1}
        value={shown}
        onChange={(_, next) => {
          drag.change(next as number);
          record?.touch(next as number);
        }}
        onChangeCommitted={drag.release}
        sx={{ height: 150 }}
      />
      <Value
        label={label + ' in decibels'}
        value={shown}
        min={-96}
        max={15}
        unit="dB"
        onCommit={(next) => void onSet(next)}
      />
    </Stack>
  );
}

function InsertRow({ strip, insert, info }: { strip: Strip; insert: Insert; info?: EffectInfo }) {
  const [open, setOpen] = useState(false);
  const at = { strip: strip.id, slot: insert.slot };
  const label = `${insert.name} on ${strip.name}`;
  return (
    <Box>
      <Stack direction="row" alignItems="center">
        <Switch
          size="small"
          checked={insert.enabled}
          slotProps={{ input: { 'aria-label': label + ' on' } }}
          onChange={(_, enabled) => void run('mixer.setInsert', { ...at, enabled })}
        />
        <Typography variant="caption" noWrap sx={{ flex: 1 }} title={insert.name}>
          {insert.name}
        </Typography>
        <Tool
          label={'Settings of ' + label}
          icon="material-symbols:tune-rounded"
          active={open}
          size={15}
          onClick={() => setOpen(!open)}
        />
        <Tool
          label={'Remove ' + label}
          icon="material-symbols:close-rounded"
          size={15}
          onClick={() => void run('mixer.removeInsert', at)}
        />
      </Stack>
      {open &&
        info?.paramInfo.map((p) => {
          const value = tagged(p.type, insert.params[p.id]);
          if (!value) return null;
          return (
            <Box key={p.id}>
              <Typography variant="caption" color="text.secondary">
                {p.group ? `${p.group}: ${p.label}` : p.label}
              </Typography>
              <ParamControl
                info={p}
                label={`${label} ${p.id}`}
                value={value}
                live={false}
                onSet={(next) => run('mixer.setInsert', { ...at, params: { [p.id]: next } })}
              />
            </Box>
          );
        })}
    </Box>
  );
}

function StripView({
  strip,
  submixes,
  effects,
  clipMode,
  time,
  onMode,
  inputOnly,
}: {
  strip: Strip;
  submixes: Strip[];
  effects: EffectInfo[];
  clipMode?: string;
  /** Seconds. */
  time: number;
  onMode: () => void;
  /** Meters show only what the microphone hears. */
  inputOnly: boolean;
}) {
  const { sequence, playing } = useEngine();
  const record = (lane: string) => {
    if (!playing || !writes(strip.mode)) return undefined;
    const at = { strip: strip.id, lane };
    return {
      touch: (value: number) =>
        void query('mixer.touch', { ...at, value, time: playheadTime() }).catch(() => {}),
      release: () => void run('mixer.release', { ...at, time: playheadTime() }),
    };
  };
  const set = (change: Record<string, unknown>) =>
    run('mixer.setStrip', { strip: strip.id, ...change });
  const audio = effects.filter((e) => e.kind === 'Audio' && e.path);
  const targets = submixes.filter((s) => s.id !== strip.id);
  const master = strip.kind === 'mix';
  return (
    <Stack
      component="section"
      aria-label={strip.name}
      spacing={1}
      sx={{
        width: 230,
        flexShrink: 0,
        px: 2,
        py: 1,
        borderRight: 1,
        borderColor: 'divider',
        overflow: 'auto',
      }}
    >
      <Stack direction="row" alignItems="center">
        <Typography translate="no" variant="subtitle2" noWrap sx={{ flex: 1 }}>
          {strip.name}
        </Typography>
        {strip.kind === 'submix' && (
          <Tool
            label={'Delete ' + strip.name}
            icon="material-symbols:delete-outline-rounded"
            onClick={() => void run('mixer.deleteSubmix', { strip: strip.id })}
          />
        )}
      </Stack>
      <Pick
        label={strip.name + ' automation mode'}
        value={strip.mode}
        options={MODES.map((m) => [m, m] as const)}
        onPick={(mode) => void set({ mode })}
      />
      <Stack direction="row" justifyContent="center">
        <Tool
          label={'Mute ' + strip.name}
          icon="material-symbols:volume-off-outline-rounded"
          active={strip.at.mute}
          onClick={() => {
            const mute = record('mute');
            if (!mute) return void set({ muted: !strip.at.mute });
            mute.touch(strip.at.mute ? 0 : 1);
            return mute.release();
          }}
        />
        {!master && (
          <>
            <Tool
              label={'Solo ' + strip.name}
              icon="material-symbols:headphones-outline-rounded"
              active={strip.solo}
              onClick={() => void set({ solo: !strip.solo })}
            />
            <Tool
              label={'Arm ' + strip.name + ' for recording'}
              icon="material-symbols:fiber-manual-record"
              active={strip.recordArm}
              onClick={() => void set({ recordArm: !strip.recordArm })}
            />
          </>
        )}
      </Stack>
      <Box>
        <Typography variant="caption" color="text.secondary">
          Pan
        </Typography>
        <Control
          label={strip.name + ' pan'}
          value={strip.at.pan}
          min={-100}
          max={100}
          step={1}
          record={record('pan')}
          onSet={(pan) => set({ pan })}
        />
      </Box>
      <Stack direction="row" justifyContent="center" spacing={1}>
        <Fader
          label={strip.name + ' volume'}
          value={strip.at.volumeDb}
          record={record('volume')}
          onSet={(volumeDb) => set({ volumeDb })}
        />
        <StripMeter strip={strip} inputOnly={inputOnly} />
      </Stack>
      {!master && (
        <Pick
          label={strip.name + ' output'}
          value={strip.output}
          options={[['Mix', 'To Mix'], ...targets.map((s) => [s.ref, 'To ' + s.name] as const)]}
          onPick={(output) => void set({ output })}
        />
      )}
      <Typography variant="caption" color="text.secondary">
        Effects
      </Typography>
      {strip.inserts.map((insert) => (
        <InsertRow
          key={`${insert.slot}:${insert.effect}`}
          strip={strip}
          insert={insert}
          info={effects.find((e) => e.id === insert.effect)}
        />
      ))}
      <Pick
        label={'Add an effect to ' + strip.name}
        value=""
        options={[['', 'Add effect…'], ...audio.map((e) => [e.id, e.name] as const)]}
        onPick={(effect) => effect && void run('mixer.addInsert', { strip: strip.id, effect })}
      />
      {!master && (
        <>
          <Typography variant="caption" color="text.secondary">
            Sends
          </Typography>
          {strip.sends.map((send) => {
            const at = { strip: strip.id, send: send.send };
            const name = submixes.find((s) => s.ref === send.target)?.name ?? send.target;
            return (
              <Box key={send.send}>
                <Stack direction="row" alignItems="center">
                  <Typography variant="caption" noWrap sx={{ flex: 1 }}>
                    {name}
                  </Typography>
                  <Tool
                    label={`Send to ${name} before the fader`}
                    icon="material-symbols:start-rounded"
                    active={send.preFader}
                    size={15}
                    onClick={() => void run('mixer.setSend', { ...at, preFader: !send.preFader })}
                  />
                  <Tool
                    label={'Mute send to ' + name}
                    icon="material-symbols:volume-off-outline-rounded"
                    active={send.muted}
                    size={15}
                    onClick={() => void run('mixer.setSend', { ...at, muted: !send.muted })}
                  />
                  <Tool
                    label={'Remove send to ' + name}
                    icon="material-symbols:close-rounded"
                    size={15}
                    onClick={() => void run('mixer.removeSend', at)}
                  />
                </Stack>
                <Range
                  label={`${strip.name} send to ${name}`}
                  value={send.levelDb}
                  min={-60}
                  max={15}
                  step={0.1}
                  unit="dB"
                  live={false}
                  onSet={(levelDb) => run('mixer.setSend', { ...at, levelDb })}
                />
                <Control
                  label={`${strip.name} send pan to ${name}`}
                  value={send.pan}
                  min={-100}
                  max={100}
                  step={1}
                  onSet={(pan) => run('mixer.setSend', { ...at, pan })}
                />
              </Box>
            );
          })}
          {targets.length > 0 ? (
            <Pick
              label={'Add a send from ' + strip.name}
              value=""
              options={[['', 'Add send…'], ...targets.map((s) => [s.ref, s.name] as const)]}
              onPick={(target) =>
                target && void run('mixer.addSend', { strip: strip.id, target, levelDb: 0 })
              }
            />
          ) : (
            <Typography variant="caption" color="text.disabled">
              Add a submix to send to.
            </Typography>
          )}
        </>
      )}
      {strip.kind === 'audio' && sequence && clipMode && (
        <ClipStrip
          sequence={sequence}
          track={strip.id}
          name={strip.name}
          mode={clipMode}
          time={time}
          onMode={onMode}
        />
      )}
    </Stack>
  );
}

/** How loud one strip is. While the voice is recorded it can show the microphone instead. */
function StripMeter({ strip, inputOnly }: { strip: Strip; inputOnly: boolean }) {
  const { playing } = useEngine();
  const { strips, input } = useLevels();
  const heard =
    inputOnly && strip.recordArm && input?.length
      ? input
      : inputOnly
        ? []
        : (strips[strip.kind === 'mix' ? MIX : String(strip.id)] ?? []);
  const [left = FLOOR, right = left] = heard;
  return (
    <Box sx={{ width: 14, height: 150, display: 'flex', gap: '2px' }}>
      <Bar db={left} live={playing} label={`${strip.name}, left`} />
      <Bar db={right} live={playing} label={`${strip.name}, right`} />
    </Box>
  );
}

export function Mixer() {
  const { state, sequence, playing } = useEngine();
  const time = usePlayhead();
  const effects = useEffects();
  const [strips, setStrips] = useState<Strip[]>([]);
  const [target, setTarget] = useState(0);
  const [clipModes, setClipModes] = useState<{ track: string; mode: string }[]>([]);
  const [hidden, setHidden] = useState<number[]>([]);
  const [inputOnly, setInputOnly] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [again, setAgain] = useState(0);
  const reread = useCallback(() => setAgain((n) => n + 1), []);
  const at = playing ? 0 : time;
  useEffect(() => {
    let open = true;
    query<{ strips: Strip[]; clipModes: { track: string; mode: string }[] }>('mixer.inspect')
      .then((reply) => {
        if (!open) return;
        setStrips(reply.strips);
        setClipModes(reply.clipModes);
      })
      .catch(() => open && setStrips([]));
    return () => {
      open = false;
    };
  }, [state?.revision, sequence?.id, at, again]);
  if (!sequence) return <Hint>Open a sequence to mix its sound.</Hint>;
  const submixes = strips.filter((s) => s.kind === 'submix');
  return (
    <Stack sx={{ height: 1, minHeight: 0 }}>
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{
          px: 2,
          py: 1,
          flexShrink: 0,
          flexWrap: 'wrap',
          '& .MuiButton-root': { whiteSpace: 'nowrap' },
        }}
      >
        <Button size="small" variant="outlined" onClick={() => void run('mixer.addSubmix')}>
          Add submix
        </Button>
        <Button
          size="small"
          color="inherit"
          aria-haspopup="menu"
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          Show
        </Button>
        {anchor && (
          <Menu open anchorEl={anchor} onClose={() => setAnchor(undefined)}>
            {strips
              .filter((s) => s.kind !== 'mix')
              .map((s) => (
                <MenuItem
                  dense
                  key={s.id}
                  role="menuitemcheckbox"
                  aria-checked={!hidden.includes(s.id)}
                  onClick={() =>
                    setHidden(
                      hidden.includes(s.id) ? hidden.filter((id) => id !== s.id) : [...hidden, s.id]
                    )
                  }
                >
                  {hidden.includes(s.id) ? '' : '✓ '}
                  {s.name}
                </MenuItem>
              ))}
            <MenuItem dense disabled={!hidden.length} onClick={() => setHidden([])}>
              Show all
            </MenuItem>
            <MenuItem
              dense
              role="menuitemcheckbox"
              aria-checked={inputOnly}
              onClick={() => setInputOnly(!inputOnly)}
            >
              {inputOnly && '✓ '}Meters show only the microphone
            </MenuItem>
          </Menu>
        )}
        <Stack direction="row" alignItems="center" spacing={1} sx={{ ml: 'auto' }}>
          <Box sx={{ width: 76 }}>
            <Value
              label="Peak level for normalising, in decibels"
              value={target}
              min={-96}
              max={0}
              unit="dB"
              onCommit={setTarget}
            />
          </Box>
          <Button
            size="small"
            variant="outlined"
            onClick={() => void run('sequence.normalizeMixTrack', { db: target })}
          >
            Normalise mix
          </Button>
        </Stack>
      </Stack>
      <Stack direction="row" sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {[
          ...strips.filter((s) => s.kind !== 'mix' && !hidden.includes(s.id)),
          ...strips.filter((s) => s.kind === 'mix'),
        ].map((strip) => (
          <StripView
            key={strip.id}
            strip={strip}
            submixes={submixes}
            effects={effects}
            clipMode={clipModes.find((c) => c.track === strip.ref)?.mode}
            time={time}
            onMode={reread}
            inputOnly={inputOnly}
          />
        ))}
      </Stack>
    </Stack>
  );
}
