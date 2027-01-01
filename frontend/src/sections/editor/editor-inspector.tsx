// Inspect project output or edit one clip. Gestures preview continuously and save once on release.
import type { ReactNode } from 'react';
import type { EditorClock } from './editor-clock';
import type { Clip, Asset, Project } from '../studio/types';

import { z } from 'zod';
import { useRef, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { tint } from 'src/ui/theme';
import { zodResolver } from '@hookform/resolvers/zod';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Select from '@mui/material/Select';
import Slider from '@mui/material/Slider';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';
import { Form, FormField } from 'src/ui/form';

import { call } from '../studio/studio-api';
import { DRIFTS, ARRIVALS } from './editor-motion';
import { sounds, unlink, partners, pictured, swapLinked, dissolveLinked } from './editor-links';
import { Tool, mono, Value, PanelBar } from './editor-controls';
import {
  move,
  trim,
  clamp,
  endOf,
  MAX_END,
  MAX_TRACK,
  clipLabel,
  withClips,
  MIN_LENGTH,
  formatTime,
} from './editor-timeline';

type Props = {
  project: Project;
  clock: EditorClock;
  selected?: Clip;
  onChange: (p: Project) => void;
  onClip: (clip: Clip, transient?: boolean) => void;
  onClear: () => void;
  onMute: (clip: Clip) => void;
  mediaUrl: (assetId: string) => string;
  onLink?: (assetId: string) => void;
  onProfile?: (assetId: string, profile: string) => void;
  onWatch: (video: string, time: number) => void;
};

const ratios = [
  { width: 1920, height: 1080, name: '16:9', label: 'Landscape' },
  { width: 1080, height: 1920, name: '9:16', label: 'Portrait' },
  { width: 1080, height: 1080, name: '1:1', label: 'Square' },
  { width: 1080, height: 1350, name: '4:5', label: 'Vertical' },
];

function Group({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Stack sx={{ gap: 1.2, px: 2, py: 1.75 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography component="h3" variant="subtitle2" sx={{ fontSize: 12.5 }}>
          {title}
        </Typography>
        {action}
      </Stack>
      {children}
    </Stack>
  );
}

const pair = { display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 1 };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack spacing={0.45} sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>
        {label}
      </Typography>
      {children}
    </Stack>
  );
}

function ProjectSettings({ project, onChange }: Pick<Props, 'project' | 'onChange'>) {
  return (
    <>
      <Group
        title="Canvas"
        action={
          <Typography variant="caption" color="text.secondary">
            Aspect ratio
          </Typography>
        }
      >
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 0.7 }}>
          {ratios.map((r) => {
            const active = r.width === project.Width && r.height === project.Height;
            return (
              <ButtonBase
                key={r.name}
                title={r.label}
                aria-label={r.label + ' ' + r.name}
                aria-pressed={active}
                onClick={() => {
                  if (!active) onChange({ ...project, Width: r.width, Height: r.height });
                }}
                sx={(theme) => ({
                  flexDirection: 'column',
                  gap: 0.7,
                  border: '1px solid',
                  borderRadius: 1,
                  py: 1,
                  color: active ? 'primary.main' : 'text.secondary',
                  borderColor: active ? 'primary.main' : 'divider',
                  bgcolor: active
                    ? tint(theme.vars.palette.primary.mainChannel, 0.08)
                    : 'transparent',
                  '&:hover': { borderColor: 'primary.main' },
                })}
              >
                <Box sx={{ display: 'grid', placeItems: 'center', height: 23 }}>
                  <Box
                    sx={{
                      height: (20 * r.height) / Math.max(r.height, r.width),
                      width: (20 * r.width) / Math.max(r.width, r.height),
                      border: '1.5px solid currentColor',
                      borderRadius: '3px',
                    }}
                  />
                </Box>
                <Typography variant="caption" sx={{ fontSize: 11, fontWeight: 650 }}>
                  {r.name}
                </Typography>
              </ButtonBase>
            );
          })}
        </Box>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography variant="caption" color="text.secondary">
            Resolution
          </Typography>
          <Typography variant="caption">
            {project.Width} × {project.Height}
          </Typography>
        </Stack>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography variant="caption" color="text.secondary">
            Frame rate
          </Typography>
          <Typography variant="caption">30 fps</Typography>
        </Stack>
      </Group>
      <Divider />
      <Group
        title="Keyboard shortcuts"
        action={
          <Icon
            icon="material-symbols:keyboard-outline-rounded"
            width={18}
            sx={{ color: 'text.secondary' }}
          />
        }
      >
        {[
          ['Play / pause', 'Space'],
          ['Step one frame', '←  →'],
          ['Mark in / out', 'I  O'],
          ['Split clip', 'S'],
          ['Add title', 'T'],
          ['Duplicate', 'D'],
          ['Undo / redo', '⌘Z  ⇧⌘Z'],
        ].map(([title, shortcut]) => (
          <Stack key={title} direction="row" alignItems="center" justifyContent="space-between">
            <Typography variant="caption" color="text.secondary">
              {title}
            </Typography>
            <Stack direction="row" spacing={0.5}>
              {shortcut.split('  ').map((key) => (
                <Box
                  key={key}
                  component="kbd"
                  sx={{
                    fontFamily: mono,
                    fontSize: 10.5,
                    fontWeight: 500,
                    px: 0.65,
                    py: 0.15,
                    borderRadius: 0.55,
                    bgcolor: 'action.hover',
                    border: '1px solid',
                    borderColor: 'divider',
                  }}
                >
                  {key}
                </Box>
              ))}
            </Stack>
          </Stack>
        ))}
      </Group>
    </>
  );
}

type AdjustmentProps = {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number, transient: boolean) => void;
};
function Adjustment({ label, min, max, value, onChange }: AdjustmentProps) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.75}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Slider
        size="small"
        aria-label={label}
        min={min}
        max={max}
        value={value}
        onChange={(_, n) => onChange(n as number, true)}
        onChangeCommitted={(_, n) => onChange(n as number, false)}
        sx={{ flex: 1, minWidth: 24, '& .MuiSlider-thumb': { width: 11, height: 11 } }}
      />
      <Box sx={{ width: 72 }}>
        <Value
          label={label + ' percent'}
          min={min}
          max={max}
          value={value}
          unit="%"
          onCommit={(n) => onChange(n, false)}
        />
      </Box>
    </Stack>
  );
}

const titleSchema = z.object({
  text: z
    .string()
    .max(500)
    .refine((value) => !!value.trim(), 'Enter a title'),
});
function TitleText({ clip, onClip }: { clip: Clip; onClip: Props['onClip'] }) {
  const form = useForm<{ text: string }>({
    resolver: zodResolver(titleSchema),
    defaultValues: { text: clip.Text },
  });
  const focused = useRef(false);
  const { reset } = form;
  useEffect(() => {
    if (!focused.current) reset({ text: clip.Text });
  }, [clip.Text, reset]);
  return (
    <Form methods={form}>
      <FormField
        name="text"
        multiline
        minRows={2}
        maxRows={5}
        size="small"
        slotProps={{ htmlInput: { maxLength: 500, 'aria-label': 'Title text' } }}
        onFocus={(e) => {
          focused.current = true;
          e.target.select();
        }}
        onChange={(e) => {
          const value = e.target.value;
          form.setValue('text', value, { shouldValidate: true });
          if (titleSchema.safeParse({ text: value }).success)
            onClip({ ...clip, Text: value }, true);
        }}
        onBlur={(e) => {
          focused.current = false;
          const result = titleSchema.safeParse({ text: e.target.value });
          if (result.success) onClip({ ...clip, Text: result.data.text });
          else {
            reset({ text: clip.Text });
            onClip(clip);
          }
        }}
        sx={{ '& textarea': { fontSize: 13 } }}
      />
    </Form>
  );
}

function Choice({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value?: string;
  options: readonly (readonly [string, string])[];
  onPick: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <Select
        size="small"
        variant="outlined"
        displayEmpty
        value={value ?? ''}
        inputProps={{ 'aria-label': label }}
        onChange={(e) => onPick(e.target.value)}
        sx={{ height: 28, fontSize: 12, bgcolor: 'background.default' }}
      >
        {options.map(([id, name]) => (
          <MenuItem key={id} value={id} sx={{ fontSize: 12 }}>
            {name}
          </MenuItem>
        ))}
      </Select>
    </Field>
  );
}

const PROFILES = [
  ['', 'Normal, as the file says'],
  ['dcinelike', 'DJI D-Cinelike'],
  ['dlog', 'DJI D-Log'],
  ['dlogm', 'DJI D-Log M…'],
] as const;
/** How the camera recorded a source. It is about the whole file, so every clip of it changes. */
function Recording({ asset, onPick }: { asset: Asset; onPick: (profile: string) => void }) {
  const profile = asset.Profile ?? '';
  const table = profile.startsWith('dlogm:');
  return (
    <Group title="Recorded as">
      <Choice
        label="Camera profile"
        value={table ? 'dlogm' : profile}
        options={PROFILES}
        onPick={onPick}
      />
      {table && (
        <Button size="small" variant="outlined" color="inherit" onClick={() => onPick('dlogm')}>
          Choose another table
        </Button>
      )}
      <Typography variant="caption" color="text.secondary">
        {profile === 'dcinelike'
          ? 'D-Cinelike is shown and exported as it was recorded.'
          : profile === 'dlog'
            ? 'Cutline converts D-Log by itself, in the preview and in exports. The original is never changed.'
            : 'D-Log M needs DJI’s own conversion table for your drone, a .cube file. Get it from DJI first. The original is never changed.'}
      </Typography>
      {profile !== 'dcinelike' && (
        <Stack direction="row" spacing={1}>
          {(
            [
              ['dji-flip', 'Table for DJI Flip'],
              ['dji-tables', 'Other DJI tables'],
            ] as const
          ).map(([link, name]) => (
            <Button
              key={link}
              size="small"
              color="inherit"
              onClick={() => void call('open_link', { name: link }).catch(() => {})}
              sx={{ fontSize: 11 }}
            >
              {name}
            </Button>
          ))}
        </Stack>
      )}
    </Group>
  );
}

function ClipSettings({
  project,
  clip,
  clock,
  onClip,
  onChange,
  onMute,
  mediaUrl,
  onLink,
  onProfile,
  onWatch,
}: Omit<Props, 'selected' | 'onClear'> & { clip: Clip }) {
  const asset = project.Assets.find((a) => a.Id === clip.AssetId);
  const lane = project.Clips.filter((c) => c.Track === clip.Track).sort(
    (a, b) => a.Start - b.Start
  );
  const index = lane.findIndex((c) => c.Id === clip.Id);
  const previous = lane[index - 1];
  const next = lane[index + 1];
  const swap = (first: Clip, second: Clip) => {
    const updated = swapLinked(project.Clips, first, second);
    onChange(withClips(project, updated));
    const moved = updated.find((c) => c.Id === clip.Id);
    if (moved) clock.seek(moved.Start);
  };
  const change = (fields: Partial<Clip>) => onClip({ ...clip, ...fields });
  const position = (item: Clip) => {
    onClip(item);
    clock.seek(item.Start);
  };
  const seen = pictured(clip, asset);
  const fill = asset?.Width
    ? Math.max(
        asset.Width / asset.Height / (project.Width / project.Height),
        project.Width / project.Height / (asset.Width / asset.Height)
      )
    : 1;
  return (
    <>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pb: 1.5 }}>
        <Icon
          width={17}
          icon={
            clip.Text
              ? 'material-symbols:title-rounded'
              : seen
                ? 'material-symbols:movie-outline-rounded'
                : 'material-symbols:graphic-eq-rounded'
          }
          sx={{ color: 'primary.main' }}
        />
        <Typography
          variant="subtitle2"
          sx={{ flex: 1, fontSize: 12.5 }}
          title={clipLabel(clip, asset)}
          noWrap
        >
          {clipLabel(clip, asset)}
        </Typography>
        <Typography
          variant="caption"
          sx={{ color: 'text.secondary', fontSize: 10.5, fontFamily: mono }}
        >
          {formatTime(clip.Duration, 1)}
        </Typography>
      </Stack>
      <Divider />
      {asset?.YouTube && !mediaUrl(asset.Id) && (
        <>
          <Group title="From YouTube">
            <Typography variant="caption" color="text.secondary">
              Plays from YouTube while you edit. The audio graph and export need a file of this
              video. Cutline looks for one in Downloads, Movies and Desktop.
            </Typography>
            <Button
              size="small"
              variant="soft"
              color="primary"
              onClick={() => onLink?.(asset.Id)}
              startIcon={<Icon icon="material-symbols:link-rounded" width={17} />}
            >
              Choose file
            </Button>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              onClick={() => onWatch(asset.YouTube!, clip.Offset - (asset.Shift ?? 0))}
              startIcon={<Icon icon="material-symbols:smart-display-rounded" width={17} />}
            >
              Watch this moment
            </Button>
          </Group>
          <Divider />
        </>
      )}
      {clip.Text && (
        <>
          <Group title="Title">
            <TitleText clip={clip} onClip={onClip} />
            <Box sx={pair}>
              <Field label="Font size">
                <Value
                  label="Font size"
                  unit="px"
                  min={8}
                  max={512}
                  value={clip.FontSize}
                  onCommit={(n) => change({ FontSize: Math.round(n) })}
                />
              </Field>
              <Field label="Color">
                <Stack
                  component="label"
                  direction="row"
                  alignItems="center"
                  spacing={0.75}
                  sx={{
                    height: 28,
                    px: 0.75,
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 0.9,
                    bgcolor: 'background.default',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="color"
                    aria-label="Title color"
                    value={clip.Color}
                    onChange={(e) => change({ Color: e.target.value })}
                    style={{
                      width: 21,
                      height: 23,
                      padding: 0,
                      border: 0,
                      background: 'transparent',
                      cursor: 'pointer',
                    }}
                  />
                  <Typography sx={{ fontFamily: mono, fontSize: 10.5 }}>
                    {clip.Color.toUpperCase()}
                  </Typography>
                </Stack>
              </Field>
            </Box>
          </Group>
          <Divider />
        </>
      )}
      {partners(project.Clips, clip).length > 0 && (
        <>
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            sx={{ px: 2, py: 1 }}
          >
            <Typography variant="caption" color="text.secondary">
              {clip.Part === 'audio' ? 'Linked to its picture' : 'Linked to its sound'}
            </Typography>
            <Button
              size="small"
              color="inherit"
              onClick={() => onChange(withClips(project, unlink(project.Clips, clip)))}
              startIcon={<Icon icon="material-symbols:link-off-rounded" width={16} />}
              sx={{ fontSize: 11.5 }}
            >
              Unlink
            </Button>
          </Stack>
          <Divider />
        </>
      )}
      <Group
        title="Timing"
        action={
          lane.length > 1 && (
            <Stack direction="row">
              <Tool
                label="Swap with previous clip"
                icon="material-symbols:arrow-back-rounded"
                size={16}
                disabled={!previous || endOf(previous) > clip.Start}
                onClick={() => swap(previous, clip)}
              />
              <Tool
                label="Swap with next clip"
                icon="material-symbols:arrow-forward-rounded"
                size={16}
                disabled={!next || endOf(clip) > next.Start}
                onClick={() => swap(clip, next)}
              />
            </Stack>
          )
        }
      >
        <Box sx={pair}>
          <Field label="Start">
            <Value
              time
              label="Clip start"
              value={clip.Start}
              max={MAX_END - clip.Duration}
              step={0.1}
              onCommit={(n) => position(move(clip, n, clip.Track))}
            />
          </Field>
          <Field label="Duration">
            <Value
              time
              label="Clip duration"
              value={clip.Duration}
              min={MIN_LENGTH}
              step={0.1}
              onCommit={(n) => onClip(trim(clip, 'right', n - clip.Duration, asset))}
            />
          </Field>
          {asset && (
            <Field label="Source in">
              <Value
                time
                label="Source in"
                value={clip.Offset}
                step={0.1}
                max={asset.Duration - MIN_LENGTH}
                onCommit={(n) => position(trim({ ...clip, Offset: n }, 'right', 0, asset))}
              />
            </Field>
          )}
          <Field label="Track">
            <Value
              label="Track"
              value={clip.Track + 1}
              min={1}
              max={MAX_TRACK + 1}
              onCommit={(n) => change({ Track: Math.round(n) - 1 })}
            />
          </Field>
        </Box>
      </Group>
      <Divider />
      {!!(clip.Text || seen) && (
        <>
          <Group
            title={clip.Text ? 'Position' : 'Crop & position'}
            action={
              <Stack direction="row" alignItems="center">
                {!clip.Text && (
                  <Button
                    size="small"
                    color="inherit"
                    onClick={() => change({ Scale: clamp(fill, 0.1, 8), X: 0.5, Y: 0.5 })}
                    sx={{ fontSize: 11, minWidth: 35, height: 24 }}
                  >
                    Fill
                  </Button>
                )}
                <Tool
                  label="Reset position and scale"
                  icon="material-symbols:restart-alt-rounded"
                  onClick={() => change({ Scale: 1, X: 0.5, Y: 0.5 })}
                  size={17}
                />
              </Stack>
            }
          >
            {!clip.Text && (
              <Adjustment
                label="Scale"
                value={clip.Scale * 100}
                min={10}
                max={800}
                onChange={(n, transient) => onClip({ ...clip, Scale: n / 100 }, transient)}
              />
            )}
            <Box sx={pair}>
              {(['X', 'Y'] as const).map((axis) => (
                <Field key={axis} label={axis === 'X' ? 'Horizontal' : 'Vertical'}>
                  <Value
                    label={axis + ' position'}
                    value={clip[axis] * 100}
                    unit="%"
                    max={100}
                    onCommit={(n) => change({ [axis]: n / 100 })}
                  />
                </Field>
              ))}
            </Box>
          </Group>
          <Divider />
        </>
      )}
      {asset && !asset.Still && !!asset.Width && onProfile && mediaUrl(asset.Id) && (
        <>
          <Recording asset={asset} onPick={(profile) => onProfile(asset.Id, profile)} />
          <Divider />
        </>
      )}
      {sounds(clip, asset) && (
        <>
          <Group
            title="Audio"
            action={
              <Tool
                label={clip.Volume ? 'Mute clip' : 'Unmute clip'}
                icon={
                  clip.Volume
                    ? 'material-symbols:volume-up-rounded'
                    : 'material-symbols:volume-off-rounded'
                }
                size={17}
                onClick={() => onMute(clip)}
              />
            }
          >
            <Adjustment
              label="Volume"
              value={clip.Volume * 100}
              min={0}
              max={200}
              onChange={(n, transient) => onClip({ ...clip, Volume: n / 100 }, transient)}
            />
          </Group>
          <Divider />
        </>
      )}
      {!!(clip.Text || seen) && (
        <>
          <Group title="Animation">
            <Box sx={pair}>
              <Choice
                label="Arrive"
                value={clip.Enter}
                options={ARRIVALS}
                onPick={(v) => change({ Enter: v })}
              />
              <Choice
                label="Leave"
                value={clip.Exit}
                options={ARRIVALS}
                onPick={(v) => change({ Exit: v })}
              />
              <Choice
                label="Move"
                value={clip.Drift}
                options={DRIFTS}
                onPick={(v) => change({ Drift: v })}
              />
            </Box>
          </Group>
          <Divider />
        </>
      )}
      <Group title="Transitions">
        <Box sx={pair}>
          {(['FadeIn', 'FadeOut'] as const).map((key, fadeIndex) => (
            <Field key={key} label={fadeIndex ? 'Fade out' : 'Fade in'}>
              <Value
                label={fadeIndex ? 'Fade out' : 'Fade in'}
                unit="s"
                value={clip[key]}
                max={clip.Duration - clip[fadeIndex ? 'FadeIn' : 'FadeOut']}
                step={0.1}
                onCommit={(n) => change({ [key]: n })}
              />
            </Field>
          ))}
        </Box>
        {previous && (
          <Button
            size="small"
            color="inherit"
            variant="outlined"
            sx={{ fontSize: 12 }}
            startIcon={<Icon icon="material-symbols:transition-dissolve-rounded" width={17} />}
            onClick={() => {
              const clips = dissolveLinked(project.Clips, clip, previous);
              onChange(withClips(project, clips));
              clock.seek(clips.at(-1)!.Start);
            }}
          >
            {seen ? 'Dissolve' : 'Fade in'} over previous clip
          </Button>
        )}
        <Typography variant="caption" color="text.secondary">
          {previous
            ? 'Overlapping clips mix their audio. Adjust the previous fade out to crossfade.'
            : 'Picture and sound fade separately. Place a second clip on this track for a transition.'}
        </Typography>
      </Group>
    </>
  );
}

export function Inspector({
  project,
  selected,
  clock,
  onChange,
  onClip,
  onClear,
  onMute,
  mediaUrl,
  onLink,
  onProfile,
  onWatch,
}: Props) {
  return (
    <Stack component="aside" aria-label="Inspector">
      <PanelBar title="Inspector" icon="material-symbols:tune-rounded">
        {selected && (
          <Button
            size="small"
            color="inherit"
            onClick={onClear}
            startIcon={<Icon icon="material-symbols:aspect-ratio-rounded" width={16} />}
            sx={{ fontSize: 11.5, color: 'text.secondary' }}
          >
            Canvas
          </Button>
        )}
      </PanelBar>
      <Box key={selected?.Id ?? 'project'} sx={{ overflowY: 'auto', pb: 1 }}>
        {selected ? (
          <ClipSettings
            project={project}
            clip={selected}
            clock={clock}
            onChange={onChange}
            onClip={onClip}
            onMute={onMute}
            mediaUrl={mediaUrl}
            onLink={onLink}
            onProfile={onProfile}
            onWatch={onWatch}
          />
        ) : (
          <ProjectSettings project={project} onChange={onChange} />
        )}
      </Box>
    </Stack>
  );
}
