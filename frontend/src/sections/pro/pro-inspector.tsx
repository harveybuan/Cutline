// Every effect of the selected clip with its settings, keyframes and masks. A selected
// transition shows its own settings instead.
import type { Chosen } from './pro-values';
import type { Target } from './pro-keyframes';
import type {
  Effect,
  ParamInfo,
  EffectInfo,
  Transition,
  ClipDetail,
  Value as Held,
} from './engine-types';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Divider from '@mui/material/Divider';
import Collapse from '@mui/material/Collapse';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { chosen } from './pro-values';
import { TICKS, seconds } from './engine-types';
import { KeyLane, KeyButtons } from './pro-keyframes';
import { Tool, Value } from '../editor/editor-controls';
import { run, query, useClip, useEngine, useEffects } from './engine';
import { Pick, Hint, panel, Range, ParamControl } from './pro-params';

const useFrame = () => {
  const rate = useEngine().sequence?.settings.frame_rate;
  return rate ? (TICKS * rate.den) / rate.num : TICKS / 30;
};

function Row({
  label,
  side,
  children,
}: {
  label: string;
  side?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Box>
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ minHeight: 24 }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>
          {label}
        </Typography>
        {side}
      </Stack>
      {children}
    </Box>
  );
}

function ParamRow({
  info,
  effect,
  index,
  detail,
  reverse,
}: {
  info: ParamInfo;
  effect: Effect;
  index: number;
  detail: ClipDetail;
  reverse: boolean;
}) {
  const frame = useFrame();
  const target: Target = {
    detail,
    frame,
    reverse,
    input: { clip: detail.clip.id, effect: index, param: info.id },
  };
  const param = effect.params[info.id];
  const keys = param?.keyframes;
  return (
    <Row
      label={info.label}
      side={info.animatable && <KeyButtons target={target} label={info.label} keys={keys} />}
    >
      <ParamControl
        info={info}
        value={detail.now[index]?.[info.id] ?? param?.value}
        onSet={(value, gesture) => run('effects.setParam', { ...target.input, value, ...gesture })}
      />
      {!!keys?.length && <KeyLane target={target} label={info.label} keys={keys} />}
    </Row>
  );
}

type Mask = {
  effect: number;
  mask: number;
  name: string;
  mode: string;
  inverted: boolean;
  feather: number;
  opacity: number;
  expansion: number;
};
const modes = ['none', 'add', 'subtract', 'intersect', 'lighten', 'darken', 'difference'];
const shapes = [
  ['ellipse', 'material-symbols:circle-outline'],
  ['rectangle', 'material-symbols:rectangle-outline-rounded'],
  ['polygon', 'material-symbols:pentagon-outline-rounded'],
] as const;

function Masks({ clip, effect, masks }: { clip: number; effect: number; masks: Mask[] }) {
  return (
    <Stack spacing={1}>
      <Stack direction="row" alignItems="center">
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
          Masks
        </Typography>
        {shapes.map(([shape, icon]) => (
          <Tool
            key={shape}
            label={`Add ${shape} mask`}
            icon={icon}
            onClick={() => void run('masks.add', { clip, effect, shape })}
          />
        ))}
      </Stack>
      {masks.map((mask) => {
        const at = { clip, effect, mask: mask.mask };
        return (
          <Stack
            key={mask.mask}
            spacing={0.5}
            sx={{ pl: 1, borderLeft: 2, borderColor: 'divider' }}
          >
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography variant="caption" sx={{ flex: 1 }} noWrap>
                {mask.name}
              </Typography>
              <Box sx={{ width: 110 }}>
                <Pick
                  label={mask.name + ' mode'}
                  value={mask.mode.toLowerCase()}
                  options={modes.map((m) => [m, m.charAt(0).toUpperCase() + m.slice(1)] as const)}
                  onPick={(mode) => void run('masks.set', { ...at, mode })}
                />
              </Box>
              <Tool
                label={'Invert ' + mask.name}
                icon="material-symbols:invert-colors-rounded"
                active={mask.inverted}
                onClick={() => void run('masks.set', { ...at, inverted: !mask.inverted })}
              />
              <Tool
                label={'Remove ' + mask.name}
                icon="material-symbols:delete-outline-rounded"
                onClick={() => void run('masks.remove', at)}
              />
            </Stack>
            {(
              [
                ['feather', 'Feather', 0, 200, 'px'],
                ['opacity', 'Opacity', 0, 100, '%'],
                ['expansion', 'Expansion', -200, 200, 'px'],
              ] as const
            ).map(([key, name, min, max, unit]) => (
              <Row key={key} label={name}>
                <Range
                  label={`${mask.name} ${name}`}
                  value={mask[key]}
                  min={min}
                  max={max}
                  step={1}
                  unit={unit}
                  onSet={(value, gesture) =>
                    run('masks.set', {
                      ...at,
                      [key]: value,
                      ...(gesture && {
                        merge: `${clip}:${effect}:${mask.mask}:${key}`,
                        begin: gesture.begin,
                      }),
                    })
                  }
                />
              </Row>
            ))}
          </Stack>
        );
      })}
    </Stack>
  );
}

function EffectBlock({
  detail,
  index,
  info,
  masks,
  reverse,
  video,
}: {
  detail: ClipDetail;
  index: number;
  info?: EffectInfo;
  masks: Mask[];
  reverse: boolean;
  video: boolean;
}) {
  const effect = detail.clip.effects[index];
  const [open, setOpen] = useState(effect.effect !== 'lumetri');
  const name = effect.effect === 'lumetri' ? 'Colour' : (info?.name ?? effect.effect);
  const at = { clip: detail.clip.id, index };
  // Built-in parts of every clip have no folder and cannot be removed.
  const built = info?.path === '';
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" alignItems="center" sx={{ pl: 1.5, pr: 1 }}>
        <ButtonBase
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 0.5, py: 0.75 }}
        >
          <Icon
            icon={
              open
                ? 'material-symbols:keyboard-arrow-down-rounded'
                : 'material-symbols:chevron-right-rounded'
            }
            width={18}
          />
          <Typography variant="subtitle2" sx={{ fontSize: 12.5 }} noWrap>
            {name}
          </Typography>
        </ButtonBase>
        <Switch
          size="small"
          checked={effect.enabled}
          slotProps={{ input: { 'aria-label': name + ' on' } }}
          onChange={() => void run('effects.toggleEnabled', at)}
        />
        <Tool
          label={'Reset ' + name}
          icon="material-symbols:restart-alt-rounded"
          onClick={() => void run('effects.reset', at)}
        />
        {!built && (
          <Tool
            label={'Remove ' + name}
            icon="material-symbols:close-rounded"
            onClick={() => void run('effects.remove', at)}
          />
        )}
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Stack spacing={1} sx={{ px: 2, pb: 1.5 }}>
          {effect.effect === 'warp_stabilizer' && (
            // It has to study the whole shot before it can steady it.
            <Button
              size="small"
              variant="outlined"
              onClick={() => void run('effects.stabilize', { clip: detail.clip.id, effect: index })}
            >
              Analyse and steady this shot
            </Button>
          )}
          {info?.paramInfo.map((param, i) => (
            <Box key={param.id}>
              {param.group && param.group !== info.paramInfo[i - 1]?.group && (
                <Typography variant="overline" color="text.secondary">
                  {param.group}
                </Typography>
              )}
              <ParamRow
                info={param}
                effect={effect}
                index={index}
                detail={detail}
                reverse={reverse}
              />
            </Box>
          ))}
          {video && effect.effect !== 'time_remap' && (
            <Masks clip={detail.clip.id} effect={index} masks={masks} />
          )}
        </Stack>
      </Collapse>
    </Box>
  );
}

function ClipSection({ item }: { item: Chosen }) {
  const detail = useClip(item.clip);
  const effects = useEffects();
  const { state } = useEngine();
  const [masks, setMasks] = useState<Mask[]>([]);
  useEffect(() => {
    let open = true;
    if (item.video)
      query<{ masks: Mask[] }>('masks.list', { clip: item.clip })
        .then((reply) => open && setMasks(reply.masks))
        .catch(() => {});
    return () => {
      open = false;
    };
  }, [item.clip, item.video, state?.revision, detail?.mediaTime]);
  return (
    <Box>
      <Stack sx={{ px: 2, py: 1 }}>
        <Typography translate="no" variant="subtitle2" noWrap>
          {item.name}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {item.video ? 'Picture' : 'Sound'}
        </Typography>
      </Stack>
      {detail?.clip.id === item.clip &&
        detail.clip.effects.map((effect, index) => (
          <EffectBlock
            // The index is how commands name an effect.
            key={`${item.clip}:${index}:${effect.effect}`}
            detail={detail}
            index={index}
            info={effects.find((e) => e.id === effect.effect)}
            masks={masks.filter((m) => m.effect === index)}
            reverse={item.reverse}
            video={item.video}
          />
        ))}
    </Box>
  );
}

function TransitionSettings({ transition }: { transition: Transition }) {
  const info = useEffects().find((e) => e.id === transition.effect);
  const frame = useFrame();
  const id = transition.id;
  const set = (input: Record<string, unknown>) =>
    run('sequence.setTransition', { transition: id, ...input });
  return (
    <Stack spacing={1.25} sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center">
        <Typography variant="subtitle2" sx={{ flex: 1 }}>
          {info?.name ?? 'Transition'}
        </Typography>
        <Tool
          label="Reset transition"
          icon="material-symbols:restart-alt-rounded"
          onClick={() => void set({ reset: true })}
        />
        <Tool
          label="Remove transition"
          icon="material-symbols:delete-outline-rounded"
          onClick={() => void run('sequence.removeTransition', { transitions: [id] })}
        />
      </Stack>
      <Row label="Duration">
        <Value
          label="Transition duration in seconds"
          value={seconds(transition.duration)}
          min={seconds(frame)}
          step={seconds(frame)}
          unit="s"
          onCommit={(value) => void set({ duration: Math.round(value * TICKS) })}
        />
      </Row>
      <Row label="Alignment">
        <Pick
          label="Transition alignment"
          value={transition.align}
          options={[
            ['center', 'Centre on cut'],
            ['start', 'Start at cut'],
            ['end', 'End at cut'],
            ...(['center', 'start', 'end'].includes(transition.align)
              ? []
              : [[transition.align, 'Custom'] as const]),
          ]}
          onPick={(align) => void set({ align })}
        />
      </Row>
      <Row label="Reverse">
        <Switch
          size="small"
          checked={transition.reverse}
          slotProps={{ input: { 'aria-label': 'Reverse transition' } }}
          onChange={(_, reverse) => void set({ reverse })}
        />
      </Row>
      <Divider />
      {info?.paramInfo.map((param) => (
        <Row key={`${id}:${param.id}`} label={param.label}>
          <ParamControl
            info={param}
            value={transition.params[param.id] as Held | undefined}
            onSet={(value, gesture) => set({ params: { [param.id]: value }, ...gesture })}
          />
        </Row>
      ))}
    </Stack>
  );
}

export function EffectControls() {
  const { sequence } = useEngine();
  const picked = sequence?.transitionSelection[0];
  const transition = sequence
    ? [...sequence.video, ...sequence.audio]
        .flatMap((track) => track.transitions)
        .find((t) => t.id === picked)
    : undefined;
  const clips = chosen(sequence);
  // One picture and one sound at a time keep the panel readable.
  const shown = [clips.find((c) => c.video), clips.find((c) => !c.video)].filter(
    (c): c is Chosen => !!c
  );
  if (transition)
    return (
      <Box sx={panel}>
        <TransitionSettings key={transition.id} transition={transition} />
      </Box>
    );
  if (!shown.length) return <Hint>Select a clip or a transition to change its effects.</Hint>;
  return (
    <Box sx={panel}>
      {clips.length > shown.length && <Hint>Showing the first of the selected clips.</Hint>}
      {shown.map((item) => (
        <ClipSection key={item.clip} item={item} />
      ))}
    </Box>
  );
}
