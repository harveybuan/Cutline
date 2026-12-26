// Sound by what it is (speech, music, effects or ambience), with the fixes that suit it.
import type { Chosen } from './pro-values';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';

import { chosen, words } from './pro-values';
import { Tool } from '../editor/editor-controls';
import { Fix, Level, Remix, Section } from './pro-sound-parts';
import { run, group, query, useEngine } from './engine';
import { Pick, Hint, panel, TextBox } from './pro-params';
import type { Slot, Change } from './pro-sound-parts';

type Settings = {
  loudness: { enabled: boolean; measured_lufs: number | null; gain_db: number };
  repair: { enabled: boolean; hum_hz: number } & Record<string, unknown>;
  clarity: { enabled: boolean; eq_preset: string; enhance_tone: number } & Record<string, unknown>;
  creative: { enabled: boolean; reverb: Slot; reverb_preset: string; width: Slot };
  ducking: {
    enabled: boolean;
    sensitivity: number;
    reduce_db: number;
    fade_s: number;
    against: string[];
    against_untyped: boolean;
  };
  pan: { enabled: boolean; value: number };
  volume: { on: boolean; level_db: number };
  mute: boolean;
};
type Report = {
  clips: { clip: number; settings: Settings | null }[];
  type: string | null;
  presets: Record<string, { name: string; builtin: boolean }[]>;
  sections: Record<string, string[]>;
  eqPresets: string[];
  reverbPresets: string[];
};

const types = [
  ['dialogue', 'Dialogue'],
  ['music', 'Music'],
  ['sfx', 'Effects'],
  ['ambience', 'Ambience'],
] as const;

function Sound({ items }: { items: Chosen[] }) {
  const ids = items.map((c) => c.clip);
  const key = ids.join(',');
  const { state } = useEngine();
  const [report, setReport] = useState<Report>();
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    let open = true;
    query<Report>('essentialSound.inspect', { clips: key.split(',').map(Number) })
      .then((next) => open && setReport(next))
      .catch(() => open && setReport(undefined));
    return () => {
      open = false;
    };
  }, [key, saved, state?.revision]);
  if (!report) return <Hint>Reading the clip…</Hint>;

  const label = report.type && report.type !== 'mixed' ? report.type : undefined;
  const type = label?.toLowerCase();
  const settings = report.clips[0]?.settings;
  const has = (section: string) => !!label && !!report.sections[label]?.includes(section);
  const change: Change = (name, value, gesture) =>
    run('essentialSound.set', { clips: ids, key: name, value, ...gesture });
  const reload = () => setSaved((n) => n + 1);
  // One step to undo: make it music, duck it against speech and untyped sound, write the fades.
  const duck = () =>
    group('Duck music under speech', [
      { command: 'essentialSound.setType', input: { clips: ids, type: 'music' } },
      {
        command: 'essentialSound.set',
        input: {
          clips: ids,
          values: {
            'ducking.enabled': true,
            'ducking.against': ['dialogue'],
            'ducking.against_untyped': true,
          },
        },
      },
      { command: 'essentialSound.generateDucking', input: { clips: ids } },
    ]);
  const presets = label ? (report.presets[label] ?? []) : [];
  const own = presets.filter((p) => !p.builtin);

  return (
    <>
      <Stack spacing={1} sx={{ p: 2 }}>
        <Stack direction="row" spacing={0.5}>
          {types.map(([id, name]) => (
            <Button
              key={id}
              size="small"
              aria-pressed={type === id}
              variant={type === id ? 'contained' : 'outlined'}
              onClick={() => void run('essentialSound.setType', { clips: ids, type: id })}
              sx={{ flex: 1, minWidth: 0, px: 0.5 }}
            >
              {name}
            </Button>
          ))}
        </Stack>
        {(!type || type === 'music') && (
          <Button variant="soft" onClick={() => void duck()}>
            Duck music under speech
          </Button>
        )}
        {!label && (
          <Typography variant="caption" color="text.secondary">
            {report.type === 'mixed'
              ? 'The selected clips are of different kinds. Choose one kind for all of them.'
              : 'Say what this sound is to see the tools for it.'}
          </Typography>
        )}
        {label && (
          <>
            <Pick
              label="Sound preset"
              value=""
              options={[['', 'Apply a preset…'], ...presets.map((p) => [p.name, p.name] as const)]}
              onPick={(preset) =>
                preset && void run('essentialSound.applyPreset', { clips: ids, preset, type })
              }
            />
            <TextBox
              label="Name of a new sound preset"
              placeholder="Save these settings as…"
              value=""
              onCommit={(name) => {
                if (name.trim())
                  void run('essentialSound.savePreset', { clips: ids, name: name.trim() }).then(
                    reload
                  );
              }}
            />
            {own.map((p) => (
              <Stack key={p.name} direction="row" alignItems="center">
                <Typography variant="caption" sx={{ flex: 1 }}>
                  {p.name}
                </Typography>
                <Tool
                  label={'Delete sound preset ' + p.name}
                  icon="material-symbols:delete-outline-rounded"
                  onClick={() =>
                    void run('essentialSound.deletePreset', { name: p.name, type }).then(reload)
                  }
                />
              </Stack>
            ))}
            <Button
              size="small"
              onClick={() => void run('essentialSound.clearType', { clips: ids })}
            >
              Clear sound type
            </Button>
          </>
        )}
      </Stack>

      {settings && label && (
        <>
          <Section
            title="Loudness"
            on={settings.loudness.enabled}
            onSwitch={(on) => void change('loudness.enabled', on)}
          >
            <Button
              size="small"
              variant="outlined"
              onClick={() => void run('essentialSound.autoMatch', { clips: ids })}
            >
              Auto-match loudness
            </Button>
            {settings.loudness.measured_lufs !== null && (
              <Typography variant="caption" color="text.secondary">
                Measured {settings.loudness.measured_lufs.toFixed(1)} LUFS, adjusted by{' '}
                {settings.loudness.gain_db.toFixed(1)} dB.
              </Typography>
            )}
          </Section>
          {has('Repair') && (
            <Section
              title="Repair"
              on={settings.repair.enabled}
              onSwitch={(on) => void change('repair.enabled', on)}
            >
              {(
                [
                  ['noise', 'Reduce noise'],
                  ['rumble', 'Reduce rumble'],
                  ['dehum', 'Remove hum'],
                  ['deess', 'Soften S sounds'],
                  ['reverb', 'Reduce echo'],
                ] as const
              ).map(([id, name]) => (
                <Fix
                  key={id}
                  label={name}
                  name={'repair.' + id}
                  slot={settings.repair[id] as Slot}
                  change={change}
                />
              ))}
              <Pick
                label="Hum frequency"
                value={settings.repair.hum_hz}
                options={[
                  [50, '50 Hz'],
                  [60, '60 Hz'],
                ]}
                onPick={(hz) => void change('repair.hum_hz', Number(hz))}
              />
            </Section>
          )}
          {has('Clarity') && (
            <Section
              title="Clarity"
              on={settings.clarity.enabled}
              onSwitch={(on) => void change('clarity.enabled', on)}
            >
              <Fix
                label="Even out levels"
                name="clarity.dynamics"
                slot={settings.clarity.dynamics as Slot}
                change={change}
              />
              <Fix
                label="Equaliser"
                name="clarity.eq"
                slot={settings.clarity.eq as Slot}
                change={change}
              />
              <Pick
                label="Equaliser preset"
                value={settings.clarity.eq_preset}
                options={report.eqPresets.map((p) => [p, p] as const)}
                onPick={(preset) => void change('clarity.eq_preset', preset)}
              />
              <Fix
                label="Enhance speech"
                name="clarity.enhance"
                slot={settings.clarity.enhance as Slot}
                change={change}
              />
              <Pick
                label="Voice tone"
                value={settings.clarity.enhance_tone}
                options={[
                  [0, 'Lower voice'],
                  [1, 'Higher voice'],
                ]}
                onPick={(tone) => void change('clarity.enhance_tone', Number(tone))}
              />
            </Section>
          )}
          {has('Creative') && (
            <Section
              title="Creative"
              on={settings.creative.enabled}
              onSwitch={(on) => void change('creative.enabled', on)}
            >
              <Fix
                label="Reverb"
                name="creative.reverb"
                slot={settings.creative.reverb}
                change={change}
              />
              <Pick
                label="Reverb preset"
                value={settings.creative.reverb_preset}
                options={report.reverbPresets.map((p) => [p, p] as const)}
                onPick={(preset) => void change('creative.reverb_preset', preset)}
              />
              {type === 'ambience' && (
                <Fix
                  label="Stereo width"
                  name="creative.width"
                  slot={settings.creative.width}
                  change={change}
                />
              )}
            </Section>
          )}
          {has('Ducking') && (
            <Section
              title="Ducking"
              on={settings.ducking.enabled}
              onSwitch={(on) => void change('ducking.enabled', on)}
            >
              {types
                .filter(([id]) => id !== type)
                .map(([id]) => {
                  const kind = id === 'sfx' ? 'SFX' : words(id);
                  const on = settings.ducking.against.includes(kind);
                  return (
                    <Stack key={id} direction="row" justifyContent="space-between">
                      <Typography variant="caption">Duck under {kind}</Typography>
                      <Switch
                        size="small"
                        checked={on}
                        slotProps={{ input: { 'aria-label': 'Duck under ' + kind } }}
                        onChange={() =>
                          void change(
                            'ducking.against',
                            on
                              ? settings.ducking.against.filter((k) => k !== kind)
                              : [...settings.ducking.against, kind]
                          )
                        }
                      />
                    </Stack>
                  );
                })}
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="caption">Duck under sound with no type</Typography>
                <Switch
                  size="small"
                  checked={settings.ducking.against_untyped}
                  slotProps={{ input: { 'aria-label': 'Duck under sound with no type' } }}
                  onChange={(_, on) => void change('ducking.against_untyped', on)}
                />
              </Stack>
              <Level
                label="Reduce by"
                name="ducking.reduce_db"
                value={settings.ducking.reduce_db}
                min={-40}
                max={0}
                unit="dB"
                change={change}
              />
              <Level
                label="Sensitivity"
                name="ducking.sensitivity"
                value={settings.ducking.sensitivity}
                min={0}
                max={10}
                change={change}
              />
              <Level
                label="Fade length"
                name="ducking.fade_s"
                value={settings.ducking.fade_s}
                min={0}
                max={5}
                unit="s"
                change={change}
              />
              <Button
                size="small"
                variant="outlined"
                onClick={() => void run('essentialSound.generateDucking', { clips: ids })}
              >
                Write ducking keyframes
              </Button>
            </Section>
          )}
          {has('Pan') && (
            <Section
              title="Pan"
              on={settings.pan.enabled}
              onSwitch={(on) => void change('pan.enabled', on)}
            >
              <Level
                label="Left to right"
                name="pan.value"
                value={settings.pan.value}
                min={-100}
                max={100}
                step={1}
                change={change}
              />
            </Section>
          )}
          <Section
            title="Clip volume"
            on={settings.volume.on}
            onSwitch={(on) => void change('volume.on', on)}
          >
            <Level
              label="Level"
              name="volume.level_db"
              value={settings.volume.level_db}
              min={-96}
              max={15}
              unit="dB"
              change={change}
            />
            <Stack direction="row" justifyContent="space-between">
              <Typography variant="caption">Mute</Typography>
              <Switch
                size="small"
                checked={settings.mute}
                slotProps={{ input: { 'aria-label': 'Mute clip' } }}
                onChange={(_, on) => void change('mute', on)}
              />
            </Stack>
          </Section>
        </>
      )}
      {type === 'music' && <Remix key={`${items[0].clip}:${items[0].duration}`} clip={items[0]} />}
    </>
  );
}

export function SoundPanel() {
  const { sequence } = useEngine();
  const items = chosen(sequence).filter((c) => !c.video);
  if (!items.length) return <Hint>Select a clip with sound to work on it.</Hint>;
  return (
    <Box sx={panel}>
      <Sound key={items.map((c) => c.clip).join(',')} items={items} />
    </Box>
  );
}
