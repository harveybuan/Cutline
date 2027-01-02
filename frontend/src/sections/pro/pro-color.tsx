// Colour work on the selected picture: the grading effect laid out in sections. It is put on
// the clip the first time something is changed.
import type { ReactNode } from 'react';
import type { SetValue } from './pro-params';
import type { Value as Held, ParamInfo } from './engine-types';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Collapse from '@mui/material/Collapse';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { chosen } from './pro-values';
import { Tool } from '../editor/editor-controls';
import { CurveEditor } from './pro-curve';
import { gradesOf } from './pro-looks-model';
import { Looks as Library } from './pro-looks';
import { setViewer, useViewer } from './pro-viewer';
import { ticks } from './engine-types';
import { Pick, Hint, panel, Range, ParamControl } from './pro-params';
import {
  ask,
  run,
  query,
  notify,
  useClip,
  pickSave,
  pickFiles,
  refresh,
  useEngine,
  useEffects,
  readPlayhead,
} from './engine';

type Lut = { ref: string; name: string; input?: boolean };
type Look = { name: string; folder: string; description?: string };

const titles: Record<string, string> = {
  basic: 'Basic',
  creative: 'Creative',
  curves: 'Curves',
  wheels: 'Wheels',
  hsl: 'HSL secondary',
  vignette: 'Vignette',
};
const tones = [
  ['curve_luma', 'Luma', '#fff'],
  ['curve_red', 'Red', '#FF5A3C'],
  ['curve_green', 'Green', '#2BC266'],
  ['curve_blue', 'Blue', '#4d8dff'],
] as const;

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>
        {label}
      </Typography>
      {children}
    </Box>
  );
}

function Section({
  title,
  on,
  onSwitch,
  children,
}: {
  title: string;
  on: boolean;
  onSwitch: (on: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(title === titles.basic);
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" alignItems="center" sx={{ px: 1 }}>
        <ButtonBase
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          sx={{ flex: 1, justifyContent: 'flex-start', gap: 0.5, py: 0.75 }}
        >
          <Icon
            icon={
              open
                ? 'material-symbols:keyboard-arrow-down-rounded'
                : 'material-symbols:chevron-right-rounded'
            }
            width={18}
          />
          <Typography variant="subtitle2" sx={{ fontSize: 12.5 }}>
            {title}
          </Typography>
        </ButtonBase>
        <Switch
          size="small"
          checked={on}
          slotProps={{ input: { 'aria-label': title + ' on' } }}
          onChange={(_, next) => onSwitch(next)}
        />
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Stack spacing={1} sx={{ px: 2, pb: 1.5 }}>
          {children}
        </Stack>
      </Collapse>
    </Box>
  );
}

function LutPick({
  label,
  value,
  luts,
  onPick,
  onImport,
  onRemove,
}: {
  label: string;
  value: string;
  luts: Lut[];
  onPick: (lut: string) => void;
  onImport: () => void;
  onRemove: (lut: string) => void;
}) {
  return (
    <Labelled label={label}>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <Pick
          label={label}
          value={value}
          options={[
            ['', 'None'],
            ...luts.map((l) => [l.ref, l.name] as const),
            ...(value && !luts.some((l) => l.ref === value) ? [[value, value] as const] : []),
          ]}
          onPick={onPick}
        />
        <Tool
          label={`Load a LUT file for ${label.toLowerCase()}`}
          icon="material-symbols:folder-open-outline-rounded"
          onClick={onImport}
        />
        {value.startsWith('lib:') && (
          <Tool
            label={`Remove the loaded LUT file of ${label.toLowerCase()}`}
            icon="material-symbols:delete-outline-rounded"
            onClick={() => onRemove(value)}
          />
        )}
      </Stack>
    </Labelled>
  );
}

function Grade({ clip, clips }: { clip: number; clips: number[] }) {
  const detail = useClip(clip);
  const { state } = useEngine();
  const { compare } = useViewer();
  const effects = useEffects();
  const info = effects.find((e) => e.id === 'lumetri');
  const ready = detail?.clip.id === clip ? detail : undefined;
  const grades = gradesOf(ready?.clip.effects ?? []);
  const [picked, setPicked] = useState<number>();
  // The last one: an object gets colours of its own after the conversion of the whole picture.
  const grade = grades.find((g) => g.index === picked) ?? grades.at(-1);
  const index = grade?.index ?? -1;
  const object = !!grade?.object;
  const [luts, setLuts] = useState<Lut[]>([]);
  const [looks, setLooks] = useState<Look[]>([]);
  const [showLooks, setShowLooks] = useState(false);
  const [removed, setRemoved] = useState(0);
  const [tone, setTone] = useState<string>(tones[0][0]);
  const [hue, setHue] = useState('hue_vs_sat');
  const [reference, setReference] = useState<number>();
  const adding = useRef<Promise<unknown>>(undefined);

  useEffect(() => {
    if (index >= 0) adding.current = undefined;
  }, [index]);
  useEffect(() => {
    query<{ presets: Look[] }>('lumetri.presets')
      .then((reply) => setLooks(reply.presets))
      .catch(() => {});
  }, []);
  useEffect(() => {
    query<{ builtin: Lut[]; library: Lut[] }>('lut.list')
      .then((reply) => setLuts([...reply.library, ...reply.builtin]))
      .catch(() => {});
  }, [state?.revision, removed]);

  if (!ready || !info) return <Hint>Reading the clip…</Hint>;

  const value = (id: string): Held | undefined =>
    ready.now[index]?.[id] ?? info.paramInfo.find((p) => p.id === id)?.default;
  const curve = (id: string): [number, number][] => {
    const held = value(id);
    return held && 'Curve' in held ? held.Curve : [];
  };
  const text = (id: string) => {
    const held = value(id);
    return held && 'Text' in held ? held.Text : '';
  };
  /** Several quick changes must not put the effect on twice. */
  const ensure = async () => {
    if (index >= 0) return true;
    adding.current ??= run('effects.apply', { clips: [clip], effect: 'lumetri' });
    const added = await adding.current;
    if (!added) adding.current = undefined;
    return !!added;
  };
  const set =
    (param: string): SetValue =>
    async (next, gesture) => {
      if (!(await ensure())) return undefined;
      return run('effects.setParam', {
        clip,
        effect: index >= 0 ? index : 'lumetri',
        param,
        value: next,
        ...gesture,
      });
    };
  const control = (p: ParamInfo) => (
    <Labelled key={p.id} label={p.label}>
      <ParamControl info={p} value={value(p.id)} onSet={set(p.id)} />
    </Labelled>
  );
  /** On the grade that is shown. A camera's table goes on the whole picture, wherever that is. */
  const putLut = async (command: 'lumetri.setInputLut' | 'lumetri.setLook', lut: string) => {
    if (command === 'lumetri.setLook' && index >= 0) return set('look_lut')(lut);
    return run(command, { clip, lut });
  };
  const look = (name: string) => run('lumetri.applyPreset', { name, clips: [clip] });
  const load = async (command: 'lumetri.setInputLut' | 'lumetri.setLook') => {
    const [path] = await pickFiles(['cube', '3dl']);
    if (!path) return;
    const lut = await run<{ ref: string }>('lut.import', { path });
    if (lut) await putLut(command, lut.ref);
  };
  const removeLut = async (id: string, command: 'lumetri.setInputLut' | 'lumetri.setLook') => {
    // Take it off the clip first, so the clip does not point at a file that is gone.
    await putLut(command, '');
    // Other clips may share it. Then it stays, and nobody has to be told.
    await query('lut.remove', { id }).catch(() => {});
    await refresh();
    setRemoved((n) => n + 1);
  };
  const exportCube = async () => {
    const path = await pickSave('colour.cube', ['cube']);
    if (path && (await run('lumetri.exportCube', { clip, path }))) notify('Saved the .cube file.');
  };

  // Every "…_on" setting starts a section.
  const sections: { id: string; params: ParamInfo[] }[] = [];
  for (const p of info.paramInfo) {
    if (p.id.endsWith('_on')) sections.push({ id: p.id.slice(0, -3), params: [] });
    else sections.at(-1)?.params.push(p);
  }

  const body = (id: string, params: ParamInfo[]) => {
    if (id === 'curves') {
      const [, name, color] = tones.find((t) => t[0] === tone) ?? tones[0];
      const hues = params.filter((p) => p.id.includes('_vs_'));
      const picked = hues.find((p) => p.id === hue) ?? hues[0];
      return (
        <>
          <Pick
            label="Tone curve channel"
            value={tone}
            options={tones.map(([key, label]) => [key, label] as const)}
            onPick={setTone}
          />
          <CurveEditor
            key={tone}
            label={name + ' curve'}
            points={curve(tone)}
            color={color}
            onSet={set(tone)}
          />
          {picked && (
            <>
              <Pick
                label="Hue and saturation curve"
                value={picked.id}
                options={hues.map((p) => [p.id, p.label] as const)}
                onPick={setHue}
              />
              <CurveEditor
                key={picked.id}
                label={picked.label}
                points={curve(picked.id)}
                hue
                onSet={set(picked.id)}
              />
            </>
          )}
          {params.filter((p) => p.type === 'float').map(control)}
        </>
      );
    }
    if (id === 'wheels')
      return (
        <Stack direction="row" flexWrap="wrap" justifyContent="center" gap={2}>
          {params
            .filter((p) => p.type === 'wheel')
            .map((p) => {
              const light = value(p.id + '_l');
              return (
                <Stack key={p.id} alignItems="center" spacing={0.5} sx={{ width: 190 }}>
                  <Typography variant="caption" color="text.secondary">
                    {p.label}
                  </Typography>
                  <ParamControl info={p} value={value(p.id)} onSet={set(p.id)} />
                  <Box sx={{ width: 1 }}>
                    <Range
                      label={p.label + ' lightness'}
                      value={light && 'Float' in light ? light.Float : 0}
                      min={-100}
                      max={100}
                      step={1}
                      hard={{ min: -100, max: 100 }}
                      onSet={set(p.id + '_l')}
                    />
                  </Box>
                </Stack>
              );
            })}
        </Stack>
      );
    return params.map((p) => {
      // A camera's conversion is for the whole picture, never for the object alone.
      if (p.id === 'input_lut' && object && !text(p.id)) return null;
      if (p.id === 'input_lut')
        return (
          <LutPick
            key={p.id}
            label="Input LUT"
            value={text(p.id)}
            luts={luts.filter((l) => l.input || l.ref.startsWith('lib:'))}
            onPick={(lut) => void putLut('lumetri.setInputLut', lut)}
            onImport={() => void load('lumetri.setInputLut')}
            onRemove={(lut) => void removeLut(lut, 'lumetri.setInputLut')}
          />
        );
      if (p.id === 'look_lut')
        return (
          <LutPick
            key={p.id}
            label="Look LUT"
            value={text(p.id)}
            luts={luts.filter((l) => !l.input)}
            onPick={(lut) => void putLut('lumetri.setLook', lut)}
            onImport={() => void load('lumetri.setLook')}
            onRemove={(lut) => void removeLut(lut, 'lumetri.setLook')}
          />
        );
      return control(p);
    });
  };

  const held = value('look_intensity');
  const strength = held && 'Float' in held ? held.Float : 100;

  return (
    <>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 0.75 }}>
        <Typography translate="no" variant="subtitle2" noWrap sx={{ flex: 1 }}>
          {ready.clip.name}
        </Typography>
        <Tool
          label="Before and after the grade"
          active={compare === 'grade'}
          icon="material-symbols:compare-outline-rounded"
          onClick={() => setViewer({ compare: compare === 'grade' ? 'off' : 'grade' })}
        />
        <Tool
          label="Reset colour"
          icon="material-symbols:restart-alt-rounded"
          disabled={index < 0}
          onClick={() => void run('effects.reset', { clip, index })}
        />
      </Stack>
      {grades.length > 1 && (
        <Box sx={{ px: 2, pb: 1 }}>
          <Labelled label="Colours for">
            <Pick
              label="Colours for"
              value={index}
              options={grades.map((g) => [g.index, g.label] as const)}
              onPick={(next) => setPicked(Number(next))}
            />
          </Labelled>
        </Box>
      )}
      {!object && (
        <Box sx={{ px: 2, pb: 1 }}>
          <Labelled label="Ready-made looks">
            <Pick
              label="Ready-made looks"
              value=""
              options={[
                ['', 'Choose a look…'],
                ...looks.map((l) => [l.name, `${l.folder}: ${l.name}`] as const),
              ]}
              onPick={(name) => name && void look(name)}
            />
          </Labelled>
          <Button
            size="small"
            color="inherit"
            aria-expanded={showLooks}
            onClick={() => setShowLooks(!showLooks)}
            sx={{ mx: -0.5, alignSelf: 'flex-start' }}
          >
            {showLooks ? 'Hide the pictures' : 'Show pictures of the looks'}
          </Button>
          {showLooks && <Looks looks={looks} onPick={(name) => void look(name)} />}
        </Box>
      )}
      <Library
        clip={clip}
        // Only this clip has the object.
        clips={object ? [clip] : [clip, ...clips.filter((c) => c !== clip)]}
        effect={index >= 0 ? index : undefined}
        graded={index >= 0}
        strength={text('look_lut') ? strength : undefined}
        onStrength={set('look_intensity')}
      />
      {sections.map(({ id, params }) => {
        const on = value(id + '_on');
        return (
          <Section
            key={id}
            title={titles[id] ?? id}
            on={!!on && 'Bool' in on && on.Bool}
            onSwitch={(next) =>
              void (index >= 0
                ? set(`${id}_on`)(next)
                : run('lumetri.setSection', { clip, section: id, on: next }))
            }
          >
            {body(id, params)}
          </Section>
        );
      })}
      {!object && (
        <Stack spacing={1} sx={{ p: 2, borderTop: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle2" sx={{ fontSize: 12.5 }}>
            Colour match
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Put the playhead on the shot to copy and mark it. Then go back to this clip and match.
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              variant="outlined"
              onClick={() => setReference(ticks(readPlayhead()))}
            >
              {reference === undefined ? 'Mark reference' : 'Mark again'}
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={reference === undefined}
              onClick={() => void run('lumetri.applyMatch', { clip, referenceTime: reference })}
            >
              Match colour
            </Button>
          </Stack>
          <Button size="small" variant="outlined" disabled={index < 0} onClick={exportCube}>
            Export .cube file
          </Button>
        </Stack>
      )}
    </>
  );
}

type Sheet = { url: string; presets: string[]; columns: number; cell: [number, number] };
/** The engine draws every look on one picture, 4 pixels apart. */
let sheet: Promise<Sheet> | undefined;
function Looks({ looks, onPick }: { looks: Look[]; onPick: (name: string) => void }) {
  const [drawn, set] = useState<Sheet>();
  useEffect(() => {
    let open = true;
    sheet ??= ask<Sheet>('looks', { width: 96, columns: 3 });
    sheet
      .then((next) => open && set(next))
      .catch(() => {
        sheet = undefined;
      });
    return () => {
      open = false;
    };
  }, []);
  if (!drawn) return <Typography variant="caption">Drawing the looks…</Typography>;
  const [width, height] = drawn.cell;
  return (
    <Stack direction="row" flexWrap="wrap" gap={1} role="group" aria-label="Pictures of the looks">
      {drawn.presets.map((name, i) => (
        <ButtonBase
          key={name}
          title={looks.find((l) => l.name === name)?.description ?? name}
          onClick={() => onPick(name)}
          sx={{ width, display: 'block', textAlign: 'left', borderRadius: 0.5 }}
        >
          <Box
            sx={{ borderRadius: 0.5 }}
            style={{
              width,
              height,
              backgroundImage: `url(${drawn.url})`,
              backgroundPosition: `-${4 + (i % drawn.columns) * (width + 4)}px -${4 + Math.floor(i / drawn.columns) * (height + 4)}px`,
            }}
          />
          <Typography noWrap sx={{ fontSize: 10 }}>
            {name}
          </Typography>
        </ButtonBase>
      ))}
    </Stack>
  );
}

export function ColorPanel() {
  const { sequence } = useEngine();
  const all = chosen(sequence).filter((c) => c.video);
  const [item] = all;
  if (!item) return <Hint>Select a video clip to work on its colour.</Hint>;
  return (
    <Box sx={panel}>
      <Grade key={item.clip} clip={item.clip} clips={all.map((c) => c.clip)} />
    </Box>
  );
}
