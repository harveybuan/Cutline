// Source bin. Drag the original to any lane, append it, or find its first use in the edit.
import type { PointerEvent } from 'react';
import type { Notice } from './editor-preview';
import type { Clip, Asset, Project } from '../studio/types';

import { useRef, useState } from 'react';
import { tint } from 'src/ui/theme';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { clamp, formatTime } from './editor-timeline';
import { Tool, mono, PanelBar } from './editor-controls';

type Props = {
  project: Project;
  selected?: Clip;
  mediaUrl: (assetId: string) => string;
  notice?: Notice;
  onImport: () => void;
  onLinkImport: () => void;
  onRemove: (assetId: string) => void;
  onRelink?: (assetId: string) => void;
  onAdd: (asset: Asset, time?: number, track?: number) => void;
  onSelect: (clip: Clip) => void;
};

type Drag = { asset: Asset; x: number; y: number; time?: number; track?: number };

// Pointer capture keeps drag reliable in desktop webviews with native file drops enabled.
function destination(e: PointerEvent, asset: Asset): Drag {
  const x = e.clientX;
  const y = e.clientY;
  const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-editor-lane]');
  if (!lane) return { asset, x, y };
  const time = clamp(
    (x - lane.getBoundingClientRect().left) / Number(lane.dataset.pixels),
    0,
    86400
  );
  return { asset, x, y, time, track: Number(lane.dataset.editorLane) };
}

export function MediaBin({
  project,
  selected,
  mediaUrl,
  notice,
  onImport,
  onLinkImport,
  onRemove,
  onRelink,
  onAdd,
  onSelect,
}: Props) {
  const origin = useRef({ x: 0, y: 0 });
  const [drag, setDrag] = useState<Drag>();
  const [filter, setFilter] = useState('All');
  const assets = project.Assets.filter(
    (a) => filter === 'All' || Boolean(a.Width) === (filter === 'Video')
  );
  return (
    <Stack component="aside" aria-label="Media library">
      <PanelBar icon="material-symbols:video-library-outline-rounded" title="Media">
        <Tool
          label="Add from a link"
          icon="material-symbols:link-rounded"
          onClick={onLinkImport}
          size={18}
        />
        <Tool
          label="Import media"
          icon="material-symbols:add-rounded"
          onClick={onImport}
          size={22}
        />
      </PanelBar>

      {!project.Assets.length ? (
        <Stack sx={{ m: 2, mt: 0.25, gap: 1.75 }}>
          <ButtonBase
            onClick={onImport}
            sx={(theme) => ({
              flexDirection: 'column',
              gap: 1,
              border: '1px dashed',
              borderColor: 'text.disabled',
              p: 2.5,
              borderRadius: 1.5,
              bgcolor: tint(theme.vars.palette.common.onBackgroundChannel, 0.015),
              '&:hover': {
                borderColor: 'primary.main',
                bgcolor: tint(theme.vars.palette.primary.mainChannel, 0.04),
              },
            })}
          >
            <Box
              sx={(theme) => ({
                display: 'grid',
                placeItems: 'center',
                width: 42,
                height: 42,
                borderRadius: 1.5,
                bgcolor: tint(theme.vars.palette.primary.mainChannel, 0.1),
                color: 'primary.main',
                mb: 0.5,
              })}
            >
              <Icon icon="material-symbols:upload-file-outline-rounded" width={25} />
            </Box>
            <Typography variant="subtitle2" sx={{ fontSize: 13 }}>
              Import media
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Choose files or drop them here
            </Typography>
          </ButtonBase>
          <Typography variant="caption" color="text.secondary" sx={{ px: 0.5, lineHeight: 1.6 }}>
            Imported video and audio will appear here and on your timeline.
          </Typography>
        </Stack>
      ) : (
        <>
          <Stack direction="row" spacing={0.5} sx={{ px: 2, pb: 1.5 }}>
            {['All', 'Video', 'Audio'].map((tab) => (
              <Button
                key={tab}
                size="small"
                variant={filter === tab ? 'soft' : 'text'}
                color={filter === tab ? 'primary' : 'inherit'}
                onClick={() => setFilter(tab)}
                sx={{
                  minWidth: 44,
                  fontSize: 12,
                  height: 26,
                  color: filter === tab ? 'primary.main' : 'text.secondary',
                }}
              >
                {tab}
              </Button>
            ))}
          </Stack>
          <Stack sx={{ minHeight: 0, overflowY: 'auto', px: 1, gap: 0.375 }}>
            {assets.map((asset) => {
              const url = mediaUrl(asset.Id);
              const tube = !url && !!asset.YouTube;
              const usable = !!url || tube;
              const waiting = !url && !!notice?.(asset.Id);
              const active = selected?.AssetId === asset.Id;
              const existing = project.Clips.find(
                (c) => c.AssetId === asset.Id && c.Part !== 'audio'
              );
              const choose = () => {
                if (waiting) return;
                if (!usable) onRelink?.(asset.Id);
                else if (existing) onSelect(existing);
                else onAdd(asset);
              };
              return (
                <Stack
                  key={asset.Id}
                  direction="row"
                  alignItems="center"
                  sx={(theme) => ({
                    borderRadius: 1.25,
                    pr: 0.25,
                    bgcolor: active
                      ? tint(theme.vars.palette.primary.mainChannel, 0.1)
                      : 'transparent',
                    '&:hover': { bgcolor: 'action.hover' },
                  })}
                >
                  <ButtonBase
                    title={usable ? asset.Name + ' · Drag to a track' : 'Reconnect ' + asset.Name}
                    onPointerDown={(e) => {
                      if (e.button === 0) {
                        origin.current = { x: e.clientX, y: e.clientY };
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }
                    }}
                    onPointerMove={(e) => {
                      if (
                        usable &&
                        e.currentTarget.hasPointerCapture(e.pointerId) &&
                        (drag ||
                          Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) >
                            4)
                      ) {
                        setDrag(destination(e, asset));
                      }
                    }}
                    onPointerCancel={() => setDrag(undefined)}
                    onPointerUp={(e) => {
                      if (drag) {
                        const drop = destination(e, asset);
                        if (drop.time !== undefined) onAdd(asset, drop.time, drop.track);
                        setDrag(undefined);
                      } else if (e.button === 0) choose();
                    }}
                    onClick={(e) => {
                      if (e.detail === 0) choose();
                    }}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      p: 1,
                      gap: 1,
                      justifyContent: 'flex-start',
                      textAlign: 'left',
                      borderRadius: 1,
                      touchAction: 'none',
                      cursor: usable ? 'grab' : 'pointer',
                    }}
                  >
                    <Box
                      sx={{
                        position: 'relative',
                        width: 60,
                        height: 40,
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                        bgcolor: 'background.default',
                        borderRadius: 0.75,
                        overflow: 'hidden',
                        pointerEvents: 'none',
                      }}
                    >
                      {url && asset.Still ? (
                        <img
                          src={url}
                          alt=""
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : tube ? (
                        <img
                          src={'https://i.ytimg.com/vi/' + asset.YouTube + '/mqdefault.jpg'}
                          alt=""
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : url && asset.Width ? (
                        <video
                          muted
                          playsInline
                          preload="metadata"
                          src={url + '#t=0.01'}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <Icon
                          icon={
                            url
                              ? 'material-symbols:graphic-eq-rounded'
                              : tube
                                ? 'material-symbols:smart-display-rounded'
                                : 'material-symbols:link-off-rounded'
                          }
                          sx={{ color: usable ? 'primary.main' : 'warning.main' }}
                        />
                      )}
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography translate="no" variant="subtitle2" noWrap sx={{ fontSize: 12 }}>
                        {asset.Name}
                      </Typography>
                      <Typography
                        variant="caption"
                        color={usable ? 'text.secondary' : 'warning.main'}
                        sx={{ fontSize: 10.5, fontFamily: mono }}
                      >
                        {usable
                          ? (asset.Still ? 'Picture' : formatTime(asset.Duration, 0)) +
                            (tube ? ' · YouTube' : '')
                          : waiting
                            ? 'Checking…'
                            : 'Reconnect'}
                      </Typography>
                    </Box>
                  </ButtonBase>
                  {url ? (
                    <Tool
                      label={'Append ' + asset.Name}
                      icon="material-symbols:add-rounded"
                      onClick={() => onAdd(asset)}
                    />
                  ) : waiting ? null : (
                    <Tool
                      label={tube ? 'Link original' : 'Reconnect original'}
                      icon="material-symbols:link-rounded"
                      onClick={() => onRelink?.(asset.Id)}
                    />
                  )}
                  <Tool
                    label={'Remove ' + asset.Name + ' from this project'}
                    icon="material-symbols:delete-outline-rounded"
                    onClick={() => onRemove(asset.Id)}
                    size={17}
                  />
                </Stack>
              );
            })}
            {!assets.length && (
              <Typography variant="caption" color="text.secondary" sx={{ p: 1 }}>
                No {filter.toLowerCase()} files
              </Typography>
            )}
          </Stack>
          <Button
            onClick={onImport}
            color="inherit"
            variant="outlined"
            size="small"
            sx={{ mx: 2, my: 1.5, fontSize: 12, flexShrink: 0 }}
            startIcon={<Icon icon="material-symbols:upload-rounded" width={17} />}
          >
            Import media
          </Button>
        </>
      )}
      {drag && (
        <Box
          sx={{
            position: 'fixed',
            pointerEvents: 'none',
            zIndex: 1200,
            left: drag.x + 10,
            top: drag.y + 10,
            px: 1.5,
            py: 0.75,
            fontSize: 12,
            fontWeight: 650,
            borderRadius: 1,
            boxShadow: 8,
            color: 'primary.contrastText',
            bgcolor: 'primary.main',
          }}
        >
          {drag.track === undefined
            ? drag.asset.Name
            : 'Track ' + (drag.track + 1) + ' · ' + formatTime(drag.time ?? 0)}
        </Box>
      )}
    </Stack>
  );
}
