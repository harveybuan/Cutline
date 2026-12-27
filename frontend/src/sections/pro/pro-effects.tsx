// Every effect and transition, and the saved presets. Double-click or Enter applies one to the
// selection; dragging one carries it to the timeline.
import type { EffectInfo } from './engine-types';
import type { DragEvent, KeyboardEvent } from 'react';

import { useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import InputBase from '@mui/material/InputBase';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { chosen } from './pro-values';
import { Tool } from '../editor/editor-controls';
import { Hint, panel, small, TextBox } from './pro-params';
import { run, query, notify, pickSave, pickFiles, useEngine, useEffects } from './engine';

type Node = { name: string; folders: Map<string, Node>; items: EffectInfo[] };
type Preset = { name: string; builtin: boolean; description: string; effects: string[] };

const named = (effect: EffectInfo) => (effect.id === 'lumetri' ? 'Colour' : effect.name);

function tree(effects: EffectInfo[]) {
  const root: Node = { name: '', folders: new Map(), items: [] };
  for (const effect of effects) {
    let node = root;
    for (const part of effect.path.split('/')) {
      let next = node.folders.get(part);
      if (!next) node.folders.set(part, (next = { name: part, folders: new Map(), items: [] }));
      node = next;
    }
    node.items.push(effect);
  }
  return root;
}

function Item({
  name,
  title,
  depth,
  onApply,
  onDrag,
}: {
  name: string;
  title?: string;
  depth: number;
  onApply: () => void;
  onDrag?: (e: DragEvent) => void;
}) {
  return (
    <ButtonBase
      draggable={!!onDrag}
      onDragStart={onDrag}
      title={title ?? 'Double-click or press Enter to apply'}
      onDoubleClick={onApply}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        onApply();
      }}
      sx={{
        width: 1,
        justifyContent: 'flex-start',
        py: 0.4,
        pl: depth * 1.5 + 2,
        fontSize: 12,
        '&:hover, &:focus-visible': { bgcolor: 'action.hover' },
      }}
    >
      {name}
    </ButtonBase>
  );
}

function Folder({
  node,
  depth,
  all,
  apply,
}: {
  node: Node;
  depth: number;
  /** Searching opens everything. */
  all: boolean;
  apply: (effect: EffectInfo) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ButtonBase
        aria-expanded={all || open}
        onClick={() => setOpen(!open)}
        sx={{ width: 1, justifyContent: 'flex-start', gap: 0.5, py: 0.5, pl: depth * 1.5 + 1.5 }}
      >
        <Icon
          icon={
            all || open
              ? 'material-symbols:keyboard-arrow-down-rounded'
              : 'material-symbols:chevron-right-rounded'
          }
          width={16}
          sx={{ color: 'text.secondary' }}
        />
        <Typography variant="caption" sx={{ fontWeight: 650 }}>
          {node.name}
        </Typography>
      </ButtonBase>
      {(all || open) && (
        <>
          {[...node.folders.values()].map((folder) => (
            <Folder key={folder.name} node={folder} depth={depth + 1} all={all} apply={apply} />
          ))}
          {node.items.map((effect) => (
            <Item
              key={effect.id}
              name={named(effect)}
              depth={depth + 1}
              onApply={() => apply(effect)}
              onDrag={(e) => {
                e.dataTransfer.setData(
                  'application/x-cutline-effect',
                  JSON.stringify({ id: effect.id, kind: effect.kind })
                );
                e.dataTransfer.effectAllowed = 'copy';
              }}
            />
          ))}
        </>
      )}
    </>
  );
}

export function EffectsPanel() {
  const effects = useEffects();
  const { state, sequence } = useEngine();
  const [search, setSearch] = useState('');
  const [presets, setPresets] = useState<Preset[]>([]);
  const [renaming, setRenaming] = useState<string>();
  const load = useCallback(() => {
    query<{ presets: Preset[] }>('presets.list')
      .then((reply) => setPresets(reply.presets))
      .catch(() => {});
  }, []);
  useEffect(load, [load, state?.path]);

  const clips = chosen(sequence);
  const video = clips.filter((c) => c.video).map((c) => c.clip);
  const audio = clips.filter((c) => !c.video).map((c) => c.clip);
  const apply = (effect: EffectInfo) => {
    if (effect.kind === 'VideoTransition')
      return void run('sequence.applyVideoTransition', { effect: effect.id });
    if (effect.kind === 'AudioTransition')
      return void run('sequence.applyAudioTransition', { effect: effect.id });
    const targets = effect.kind === 'Video' ? video : audio;
    if (!targets.length)
      return notify(`Select a ${effect.kind === 'Video' ? 'video' : 'sound'} clip first.`, true);
    return void run('effects.apply', { clips: targets, effect: effect.id });
  };
  const needle = search.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  const root = tree(
    effects.filter((e) => e.path && (!needle || matches(named(e)) || matches(e.path)))
  );
  const found = presets.filter((p) => !needle || matches(p.name));
  const first = video[0] ?? audio[0];
  const importPresets = async () => {
    const [path] = await pickFiles(['json']);
    if (!path) return;
    if (await run('presets.import', { path })) load();
  };
  const exportPresets = async () => {
    const path = await pickSave('presets.json', ['json']);
    if (path && (await run('presets.export', { path }))) notify('Saved the presets file.');
  };
  const rename = async (from: string, to: string) => {
    setRenaming(undefined);
    if (!to.trim() || to.trim() === from) return;
    await run('presets.rename', { name: from, to: to.trim() });
    load();
  };
  return (
    <Stack sx={{ height: 1, minHeight: 0 }}>
      <Box sx={{ px: 2, pt: 1.5, pb: 1 }}>
        <InputBase
          fullWidth
          value={search}
          placeholder="Search effects"
          inputProps={{ 'aria-label': 'Search effects' }}
          onChange={(e) => setSearch(e.target.value)}
          startAdornment={
            <Icon icon="material-symbols:search-rounded" width={16} sx={{ mr: 0.75 }} />
          }
          sx={{ ...small, px: 1, borderRadius: 1, border: '1px solid', borderColor: 'divider' }}
        />
      </Box>
      <Box sx={panel}>
        {[...root.folders.values()].map((node) => (
          <Folder key={node.name} node={node} depth={0} all={!!needle} apply={apply} />
        ))}
        {!!needle && !root.folders.size && !found.length && <Hint>Nothing matches.</Hint>}
        <Typography
          component="h3"
          variant="subtitle2"
          sx={{ px: 2, pt: 1.5, pb: 0.5, fontSize: 12.5 }}
        >
          Presets
        </Typography>
        {found.map((preset) => (
          <Stack
            key={preset.name}
            direction="row"
            alignItems="center"
            sx={{ pr: preset.builtin ? 0 : 1 }}
          >
            {renaming === preset.name ? (
              <Box sx={{ flex: 1, pl: 2, pr: 1 }}>
                <TextBox
                  label={'New name of preset ' + preset.name}
                  value={preset.name}
                  onCommit={(name) => void rename(preset.name, name)}
                />
              </Box>
            ) : (
              <Item
                name={preset.name}
                title={preset.description || preset.effects.join(', ')}
                depth={0}
                onApply={() => {
                  if (first === undefined) notify('Select a clip first.', true);
                  else
                    void run('presets.apply', {
                      preset: preset.name,
                      clips: video.length ? video : audio,
                    });
                }}
              />
            )}
            {!preset.builtin && (
              <>
                <Tool
                  label={'Rename preset ' + preset.name}
                  icon="material-symbols:edit-outline-rounded"
                  active={renaming === preset.name}
                  onClick={() => setRenaming(renaming === preset.name ? undefined : preset.name)}
                />
                <Tool
                  label={'Delete preset ' + preset.name}
                  icon="material-symbols:delete-outline-rounded"
                  onClick={() => void run('presets.delete', { name: preset.name }).then(load)}
                />
              </>
            )}
          </Stack>
        ))}
        <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ px: 2, pt: 1 }}>
          <Button size="small" variant="outlined" onClick={() => void importPresets()}>
            Import presets
          </Button>
          <Button
            size="small"
            variant="outlined"
            disabled={!presets.some((p) => !p.builtin)}
            onClick={() => void exportPresets()}
          >
            Export presets
          </Button>
        </Stack>
        <Box sx={{ px: 2, pt: 1, pb: 2 }}>
          {first === undefined ? (
            <Typography variant="caption" color="text.secondary">
              Select a clip to save its effects as a preset.
            </Typography>
          ) : (
            <TextBox
              label="Name of a new preset"
              placeholder="Save the clip's effects as…"
              value=""
              onCommit={(name) => {
                if (name.trim())
                  void run('presets.save', { clip: first, name: name.trim() }).then(load);
              }}
            />
          )}
        </Box>
      </Box>
    </Stack>
  );
}
