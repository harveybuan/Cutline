// The full editor's timeline. It shows what the engine says and sends commands; it never works
// out an edit itself.
import type { DragEvent, RefObject, MouseEvent } from 'react';
import type { Sequence } from './engine-types';
import type { ToolName } from './pro-timeline-bar';
import type { EditPoint, CaptionTrack } from './pro-timeline-parts';

import { useRef, useMemo, useState, useEffect, useLayoutEffect } from 'react';

import Box from '@mui/material/Box';

import './pro-timeline-actions';
import { onFiles } from './pro-files-drop';
import { useZoom } from './pro-timeline-zoom';
import { useDrag } from './pro-timeline-drag';
import { fadesOf, firstScroll } from './pro-timeline-layout';
import { TICKS, seconds } from './engine-types';
import { RulerBars, useBars } from './pro-timeline-ruler';
import { captionPoints, CaptionClips } from './pro-timeline-captions';
import { AutomationLane, AutomationPass, useAutomation, AutomationHeader } from './pro-automation';
import { pref } from './pro-prefs';
import { run, seek, query, notify, useEngine, useEffects, usePlayhead } from './engine';
import { useLabels } from './pro-labels';
import { Marks, useEditMarks } from './pro-timeline-marks';
import { useView } from './pro-timeline-view-menu';
import { pictures } from './pro-timeline-pictures';
import { onMove, heightsFor, setOwnHeight } from './pro-timeline-view';
import { ClipBlock, TransitionBlock } from './pro-timeline-clip';
import { Toolbar, ClipMenu } from './pro-timeline-bar';
import { useTool, pickTool } from './pro-key-tools';
import { LABEL, RULER, Ruler, Header, Playhead, EditPointMark } from './pro-timeline-parts';
import {
  toPx,
  rowAt,
  inView,
  rowsOf,
  toTicks,
  frameOf,
  quantize,
  sliderAt,
  dropCall,
  followScroll,
  allItems,
  rowsHeight,
  snapPoints,
} from './pro-timeline-math';

const ITEM = 'application/x-cutline-item';
const TEMPLATE = 'application/x-cutline-template';
const EFFECT = 'application/x-cutline-effect';
/** The view is redrawn when scrolling passes a step of this many pixels. */
const STEP = 256;

type Targeting = Record<string, { targeted: number[] }>;
type Editor = {
  snapping: boolean;
  linked_selection: boolean;
  targeting: Targeting;
  edit_points: EditPoint[];
  caption_selection: number[];
  show_duplicate_frame_markers?: boolean;
  show_through_edits?: boolean;
};

/** What the sequence does not carry: the switches, targeted tracks and captions. */
function useExtras(sequence?: Sequence) {
  const [editor, setEditor] = useState<Editor>({
    snapping: true,
    linked_selection: true,
    targeting: {},
    edit_points: [],
    caption_selection: [],
  });
  const [captions, setCaptions] = useState<CaptionTrack[]>([]);
  useEffect(() => {
    let open = true;
    query<Editor>('state.inspect')
      .then((next) => open && setEditor(next))
      .catch(() => {});
    query<{ tracks: CaptionTrack[] }>('captions.list')
      .then((next) => open && setCaptions(next.tracks))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [sequence]);
  return { editor, captions };
}

const CURSORS: Partial<Record<ToolName, string>> = {
  hand: 'grab',
  razor: 'crosshair',
  zoom: 'zoom-in',
  remix: 'col-resize',
};
/** Keeps the playhead in view while the edit plays, the way the user chose. Draws nothing. */
function Follow({
  viewport,
  scale,
  room,
}: {
  viewport: RefObject<HTMLDivElement | null>;
  scale: number;
  room: number;
}) {
  const { playing } = useEngine();
  const time = usePlayhead();
  useEffect(() => {
    const el = viewport.current;
    if (!playing || !el) return;
    const mode = pref('timeline.autoScroll', 'pageScroll');
    const next = followScroll(mode, time * scale, el.scrollLeft, room);
    if (next !== undefined) el.scrollLeft = next;
  }, [time, playing, scale, room, viewport]);
  return null;
}

function Lanes({ sequence }: { sequence: Sequence }) {
  const { state, playing } = useEngine();
  const { colour } = useLabels();
  const effects = useEffects();
  const { editor, captions } = useExtras(sequence);
  const marks = useEditMarks(
    sequence,
    Boolean(editor.show_duplicate_frame_markers),
    Boolean(editor.show_through_edits)
  );
  const viewport = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const tool = useTool();
  const [size, setSize] = useState(900);
  const [scroll, setScroll] = useState(0);
  const { switches, heights: sizes } = useView();
  const [auto, setAuto] = useState<Record<number, string>>({});
  const [renderBar, setRenderBar] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [over, setOver] = useState<{ time: number; top: number; height: number }>();

  const rate = sequence.settings.frame_rate;
  const room = Math.max(100, size - LABEL - 24);
  const length = Math.max(10, sequence.duration / TICKS);
  const { scale, low, high, zoomTo, toFit } = useZoom({ viewport, room, length, rate });
  const width = Math.ceil(Math.max(room, (length * 1.25 + 5) * scale, scroll + room + STEP));
  const viewFrom = Math.max(0, scroll - STEP);
  const viewTo = scroll + room + STEP * 2;
  const from = toTicks(viewFrom, scale);
  const to = toTicks(viewTo, scale);
  const heights = useMemo(
    () =>
      heightsFor(
        sizes,
        sequence.video.map((t) => t.id),
        sequence.audio.map((t) => t.id)
      ),
    [sizes, sequence]
  );
  const aspect = sequence.settings.width / Math.max(1, sequence.settings.height);
  const rows = useMemo(
    () =>
      rowsOf(
        sequence.video,
        sequence.audio,
        captions.length,
        heights,
        new Set(Object.keys(auto).map(Number))
      ),
    [sequence, captions.length, heights, auto]
  );
  const fades = useMemo(
    () => fadesOf([...sequence.video, ...sequence.audio].flatMap((t) => t.transitions)),
    [sequence]
  );
  const points = useMemo(
    () => new Map(editor.edit_points.map((p) => [p.clip, p])),
    [editor.edit_points]
  );
  const chosenCaptions = useMemo(
    () => new Set(editor.caption_selection),
    [editor.caption_selection]
  );
  const bars = useBars(renderBar);
  const strips = useAutomation(Object.keys(auto).length > 0);
  const { draft, down, point } = useDrag({
    sequence,
    rows,
    scale,
    tool,
    snapping: editor.snapping,
    linked: editor.linked_selection,
    viewport,
    lanes,
  });
  const selected = useMemo(() => new Set(sequence.selection), [sequence]);
  const targeted = editor.targeting[String(sequence.id)]?.targeted;
  const names = useMemo(() => new Map(effects.map((e) => [e.id, e.name])), [effects]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(() => setSize(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Where picture and sound meet is where the work is. After that the user scrolls.
  const opening = useRef(rows);
  opening.current = rows;
  useLayoutEffect(() => {
    const el = viewport.current;
    const ruler = lanes.current?.offsetParent as HTMLElement | null;
    if (el && ruler) el.scrollTop = firstScroll(opening.current, el.clientHeight - ruler.offsetTop);
  }, [sequence.id]);

  // Pictures wait until the view is still.
  useEffect(() => pictures.touch(), [scale]);

  const view = useRef({ zoomTo, toFit, scale });
  view.current = { zoomTo, toFit, scale };
  useEffect(
    () =>
      onMove((wanted) => {
        const el = viewport.current;
        const now = view.current;
        if (wanted === 'zoomIn') now.zoomTo(now.scale * 1.4);
        else if (wanted === 'zoomOut') now.zoomTo(now.scale / 1.4);
        else if (wanted === 'fit') now.toFit();
        else if (el) {
          const screen = Math.max(100, el.clientWidth - LABEL);
          el.scrollLeft += wanted === 'nextScreen' ? screen : -screen;
        }
      }),
    []
  );

  const toggleAuto = (track: number) =>
    setAuto(({ [track]: open, ...rest }) => (open ? rest : { ...rest, [track]: 'volume' }));

  const context = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-clip]');
    if (!el) return;
    e.preventDefault();
    const clip = Number(el.dataset.clip);
    if (!selected.has(clip))
      void run('timeline.select', { clips: [clip], linked: editor.linked_selection });
    const rect = el.getBoundingClientRect();
    // The menu key has no pointer position.
    setMenu({ x: e.clientX || rect.left, y: e.clientY || rect.bottom });
  };

  // The keyboard reaches clips, transitions and markers with Tab; Enter or Space picks one.
  const pick = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target as HTMLElement;
    const { clip, transition, marker } = el.dataset;
    if (clip)
      void run('timeline.select', {
        clips: [Number(clip)],
        linked: editor.linked_selection,
        toggle: e.shiftKey,
      });
    else if (transition) void run('timeline.select', { transitions: [Number(transition)] });
    else if (marker) {
      const found = sequence.markers.find((m) => m.id === Number(marker));
      if (found) void seek(seconds(found.start));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const dragOver = (e: DragEvent) => {
    const types = e.dataTransfer.types;
    if (![ITEM, EFFECT, TEMPLATE].some((type) => types.includes(type))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const p = point(e.nativeEvent);
    const row = rowAt(rows, p.y);
    setOver(row && { time: quantize(p.time, frameOf(rate)), top: row.top, height: row.height });
  };
  const drop = (e: DragEvent) => {
    setOver(undefined);
    const item = e.dataTransfer.getData(ITEM);
    const effect = e.dataTransfer.getData(EFFECT);
    const template = e.dataTransfer.getData(TEMPLATE);
    if (!item && !effect && !template) return;
    e.preventDefault();
    const p = point(e.nativeEvent);
    const row = rowAt(rows, p.y);
    const time = Math.round(quantize(p.time, frameOf(rate)));
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-clip]')?.dataset.clip;
    const clip = id ? allItems(sequence).find((i) => i.clip === Number(id)) : undefined;
    try {
      const data = JSON.parse(item || template || effect);
      const call = dropCall(
        item
          ? { type: 'item', item: data.item, files: data.files, part: data.part }
          : template
            ? { type: 'template', id: data.id }
            : { type: 'effect', id: data.id, kind: data.kind, clip },
        row,
        time,
        p.cmd
      );
      if (call) void run(call.command, call.input);
      else notify(item || template ? 'Drop it on a track.' : 'Drop it on a clip.', true);
    } catch {
      notify('That cannot be placed here.', true);
    }
  };

  // Files from the Finder land where they are dropped, one after another.
  const landing = (at?: { x: number; y: number }) => {
    const el = viewport.current;
    const box = el?.getBoundingClientRect();
    if (!at || !box || !pref('timeline.dropImportToTimeline', true)) return undefined;
    const inside =
      at.x > box.left + LABEL && at.x < box.right && at.y > box.top && at.y < box.bottom;
    // A window or a menu may lie over it.
    if (!inside || !el!.contains(document.elementFromPoint(at.x, at.y))) return undefined;
    const p = point(new MouseEvent('drop', { clientX: at.x, clientY: at.y }));
    const row = rowAt(rows, p.y);
    return row && { row, time: Math.round(quantize(p.time, frameOf(rate))) };
  };
  const files = useRef({ landing });
  files.current = { landing };
  useEffect(
    () =>
      onFiles(
        (at) => {
          const found = files.current.landing(at);
          setOver(found && { time: found.time, top: found.row.top, height: found.row.height });
        },
        ({ x, y, paths }) => {
          const found = files.current.landing({ x, y });
          if (!found) return false;
          void run<{ items: number[] }>('file.import', { paths }).then((made) => {
            if (!made?.items.length) return;
            const drop = { type: 'item' as const, item: made.items[0], files: made.items };
            const call = dropCall(drop, found.row, found.time, false);
            if (call) void run(call.command, call.input);
          });
          return true;
        }
      ),
    []
  );

  const height = rowsHeight(rows);
  return (
    <>
      <Toolbar
        state={state!}
        sequence={sequence}
        tool={tool}
        pick={pickTool}
        snapping={editor.snapping}
        linked={editor.linked_selection}
        zoom={sliderAt(scale, low, high)}
        onZoom={zoomTo}
        onFit={toFit}
        workArea={!!bars.work}
        renderBar={renderBar}
        onRenderBar={() => setRenderBar(!renderBar)}
      />
      <AutomationPass />
      <Follow viewport={viewport} scale={scale} room={room} />
      <Box
        ref={viewport}
        aria-label="Timeline"
        role="region"
        onScroll={(e) => {
          pictures.touch();
          setScroll(Math.floor(e.currentTarget.scrollLeft / STEP) * STEP);
        }}
        onPointerDown={down}
        onContextMenu={context}
        onKeyDown={pick}
        onDragOver={dragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
        }}
        onDrop={drop}
        sx={{ flex: 1, minHeight: 0, overflow: 'auto', userSelect: 'none', position: 'relative' }}
      >
        <Box sx={{ position: 'relative', minHeight: '100%' }} style={{ width: LABEL + width }}>
          <Box
            sx={{
              display: 'flex',
              position: 'sticky',
              top: 0,
              zIndex: 6,
              bgcolor: 'background.paper',
              borderBottom: '1px solid',
              borderColor: 'divider',
            }}
          >
            <Box
              sx={{ position: 'sticky', left: 0, zIndex: 7, bgcolor: 'background.paper' }}
              style={{ width: LABEL, height: RULER }}
            />
            <Ruler
              sequence={sequence}
              scale={scale}
              width={width}
              from={from}
              to={to}
              marker={draft?.marker}
            >
              <RulerBars sequence={sequence} scale={scale} {...bars} />
            </Ruler>
          </Box>
          <Box sx={{ position: 'relative' }} style={{ height }}>
            {/* Marks time zero on the first row for the pointer. */}
            <Box
              ref={lanes}
              sx={{ position: 'absolute', top: 0, width: 0, height: 0 }}
              style={{ left: LABEL }}
            />
            {rows.map((row) => {
              const caption = row.kind === 'caption' ? captions[row.index] : undefined;
              const track = row.track;
              return (
                <Box
                  key={
                    row.kind + (row.of ?? '') + (track?.id ?? caption?.id ?? row.strip?.id ?? '')
                  }
                  sx={{ display: 'flex', position: 'absolute', left: 0 }}
                  style={{ top: row.top, height: row.height }}
                >
                  {row.strip ? (
                    <AutomationHeader
                      track={row.strip}
                      height={row.height}
                      strips={strips}
                      lane={auto[row.strip.id]}
                      onLane={(lane) => setAuto((was) => ({ ...was, [row.strip!.id]: lane }))}
                      onClose={() => toggleAuto(row.strip!.id)}
                    />
                  ) : (
                    <Header
                      row={row}
                      caption={caption}
                      targeted={!!track && (targeted?.includes(track.id) ?? true)}
                      automation={!!track && track.id in auto}
                      onAutomation={toggleAuto}
                      onHeight={(id, height) =>
                        setOwnHeight(id, row.kind as 'video' | 'audio', height)
                      }
                    />
                  )}
                  <Box
                    data-lane
                    sx={{
                      position: 'relative',
                      borderBottom: row.kind === 'new' ? 0 : '1px solid',
                      borderColor: 'divider',
                      cursor: CURSORS[tool] ?? 'default',
                      opacity: track && (!track.enabled || track.muted) ? 0.5 : 1,
                    }}
                    style={{ width, height: row.height }}
                  >
                    {row.strip && (
                      <AutomationLane
                        track={row.strip}
                        strips={strips}
                        lane={auto[row.strip.id]}
                        height={row.height}
                        scale={scale}
                        from={from}
                        to={to}
                        frame={frameOf(rate)}
                      />
                    )}
                    {track &&
                      inView(track.items, from, to).map((clip) => (
                        <ClipBlock
                          key={clip.clip}
                          clip={clip}
                          kind={row.kind as 'video' | 'audio'}
                          scale={scale}
                          selected={selected.has(clip.clip)}
                          locked={track.locked}
                          viewFrom={viewFrom}
                          viewTo={viewTo}
                          height={row.height}
                          frame={frameOf(rate)}
                          editable={tool === 'select'}
                          linked={editor.linked_selection}
                          fades={fades.get(clip.clip)}
                          colour={clip.customLabelColor ?? colour(clip.label)}
                          show={switches}
                          aspect={aspect}
                        />
                      ))}
                    {track && (
                      <Marks
                        marks={marks}
                        track={track.id}
                        clips={inView(track.items, from, to)}
                        scale={scale}
                      />
                    )}
                    {track?.transitions
                      .filter((t) => t.start < to && t.start + t.duration > from)
                      .map((t) => (
                        <TransitionBlock
                          key={t.id}
                          transition={t}
                          name={names.get(t.effect) ?? t.effect}
                          scale={scale}
                          selected={sequence.transitionSelection.includes(t.id)}
                        />
                      ))}
                    {sequence.gapSelection && sequence.gapSelection.track === track?.id && (
                      <Box
                        aria-label="Selected gap"
                        sx={{
                          position: 'absolute',
                          top: 2,
                          bottom: 2,
                          bgcolor: 'action.selected',
                          border: '1px dashed',
                          borderColor: 'text.primary',
                          pointerEvents: 'none',
                        }}
                        style={{
                          left: toPx(sequence.gapSelection.start, scale),
                          width: toPx(
                            sequence.gapSelection.end - sequence.gapSelection.start,
                            scale
                          ),
                        }}
                      />
                    )}
                    {track &&
                      points.size > 0 &&
                      inView(track.items, from, to).map((clip) => {
                        const point = points.get(clip.clip);
                        return (
                          point && (
                            <EditPointMark
                              key={clip.clip}
                              clip={clip}
                              point={point}
                              scale={scale}
                            />
                          )
                        );
                      })}
                    {caption && (
                      <CaptionClips
                        track={caption}
                        scale={scale}
                        from={from}
                        to={to}
                        tool={tool}
                        frame={frameOf(rate)}
                        selected={chosenCaptions}
                        snapPoints={() =>
                          editor.snapping
                            ? captionPoints(captions, snapPoints(sequence, 0, new Set()))
                            : []
                        }
                      />
                    )}
                  </Box>
                </Box>
              );
            })}
            <Box
              sx={{ position: 'absolute', top: 0, left: LABEL, zIndex: 3, pointerEvents: 'none' }}
            >
              {draft?.ghosts.map((g, n) => (
                <Box
                  key={n}
                  sx={{
                    position: 'absolute',
                    border: '1px solid',
                    borderColor: 'text.primary',
                    borderRadius: 0.5,
                    bgcolor: 'action.selected',
                    fontSize: 11,
                    whiteSpace: 'nowrap',
                    textShadow: '0 1px 2px var(--mui-palette-background-paper)',
                  }}
                  style={{
                    top: g.top + 2,
                    height: g.height - 4,
                    left: toPx(g.start, scale),
                    width: toPx(g.duration, scale),
                  }}
                >
                  {g.note}
                </Box>
              ))}
              {draft?.box && (
                <Box
                  sx={{
                    position: 'absolute',
                    border: '1px dashed',
                    borderColor: 'primary.main',
                    bgcolor: 'action.hover',
                  }}
                  style={draft.box}
                />
              )}
              {over && (
                <Box
                  sx={{ position: 'absolute', width: 2, bgcolor: 'warning.main' }}
                  style={{ left: toPx(over.time, scale), top: over.top, height: over.height }}
                />
              )}
              {draft?.snap !== undefined && (
                <Box
                  sx={{ position: 'absolute', top: 0, width: '1px', bgcolor: 'warning.main' }}
                  style={{ left: toPx(draft.snap, scale), height }}
                />
              )}
            </Box>
          </Box>
          <Playhead scale={scale} playing={playing} viewport={viewport} />
        </Box>
      </Box>
      <ClipMenu at={menu} sequence={sequence} onClose={() => setMenu(undefined)} />
    </>
  );
}

export function ProTimeline() {
  const { state, sequence } = useEngine();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: 1, minHeight: 0, minWidth: 0 }}>
      {state && sequence ? (
        <Lanes key={sequence.id} sequence={sequence} />
      ) : (
        <Box sx={{ m: 'auto', fontSize: 13, color: 'text.secondary' }}>No sequence is open.</Box>
      )}
    </Box>
  );
}
