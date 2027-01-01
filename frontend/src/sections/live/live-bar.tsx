// Under the page of a live stream: record it, see its moments, and keep clips of them.
import type { Saved, Moment } from './live-moments';

import { useRef, useState } from 'react';

import { Box, Menu, Stack, Button, Divider, MenuItem, ButtonBase, Typography } from '@mui/material';

import { tint } from 'src/ui/theme';
import { Icon } from 'src/ui/icon';

import { call } from '../studio/studio-api';
import { Sheet } from '../studio/studio-controls';
import { Tool, mono } from '../editor/editor-controls';
import { SpeechSheet } from './live-speech';
import { covered, reasons, clockOf, sizeOf, clipName, capital } from './live-moments';
import {
  stop,
  SHOWN,
  wish,
  start,
  useLive,
  running,
  LENGTHS,
  WHOLE,
  saveAll,
  keepClip,
  saveWhole,
  dismissError,
} from './live';

const AGENTS = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['opencode', 'OpenCode'],
];
const lengthName = (minutes: number) =>
  minutes === WHOLE
    ? 'Keep the whole stream'
    : minutes < 60
      ? `Keep the last ${minutes} minutes`
      : `Keep the last ${minutes / 60} hours`;

/** Cards of each kind at first. A whole day of a stream can have hundreds. */
const MOST = 60;

export function LiveMark() {
  return (
    <Box
      component="span"
      sx={{
        px: 0.75,
        borderRadius: 0.5,
        fontSize: 10.5,
        fontWeight: 800,
        lineHeight: '18px',
        color: '#fff',
        bgcolor: '#D7263D',
        flexShrink: 0,
      }}
    >
      LIVE
    </Box>
  );
}

/** Starts a recording. The first time it asks whether the user may do that. */
export function RecordButton() {
  const { agreed, record, save, speech, lively, minutes, recording } = useLive();
  const [speaking, setSpeaking] = useState(false);
  // Safari's engine does not focus a button for a click, so the menus need these.
  const options = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [asking, ask] = useState<(() => void) | undefined>();
  const allowed = (then: () => void) => (agreed ? then() : ask(() => then));
  const check = (on: boolean) => (
    <Box component="span" aria-hidden sx={{ width: 22 }}>
      {on ? '✓' : ''}
    </Box>
  );
  const busy = running(recording);
  return (
    <>
      <Button
        size="small"
        variant="contained"
        color="primary"
        disabled={busy}
        sx={{ flexShrink: 0 }}
        onClick={() => allowed(() => void start())}
        startIcon={<Icon icon="material-symbols:fiber-manual-record" width={15} />}
      >
        {busy ? 'Recording' : 'Record'}
      </Button>
      <span ref={options} style={{ display: 'inline-flex' }}>
        <Tool
          label="Recording options"
          icon="material-symbols:expand-more-rounded"
          onClick={() => setAnchor(options.current!)}
        />
      </span>
      {anchor && (
        <Menu
          open
          anchorEl={anchor}
          onClose={() => setAnchor(undefined)}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
          transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        >
          {LENGTHS.map((n) => (
            <MenuItem
              key={n}
              dense
              role="menuitemradio"
              aria-checked={n === minutes}
              onClick={() => wish({ minutes: n })}
            >
              {check(n === minutes)}
              {lengthName(n)}
            </MenuItem>
          ))}
          <Divider />
          <MenuItem
            dense
            role="menuitemcheckbox"
            aria-checked={record}
            onClick={() => {
              if (record) wish({ record: false });
              else {
                setAnchor(undefined);
                allowed(() => wish({ record: true }));
              }
            }}
          >
            {check(record)}
            Record every live stream I open
          </MenuItem>
          <MenuItem
            dense
            role="menuitemcheckbox"
            aria-checked={save}
            onClick={() => wish({ save: !save })}
          >
            {check(save)}
            Save strong moments by itself
          </MenuItem>
          <MenuItem
            dense
            role="menuitemcheckbox"
            aria-checked={lively}
            title="Captions of what is said, a gentle zoom at the peak and even loudness"
            onClick={() => wish({ lively: !lively })}
          >
            {check(lively)}
            Make clips livelier
          </MenuItem>
          <MenuItem
            dense
            onClick={() => {
              setAnchor(undefined);
              setSpeaking(true);
            }}
          >
            {check(!!speech)}
            Know what is said…
          </MenuItem>
        </Menu>
      )}
      {speaking && <SpeechSheet close={() => setSpeaking(false)} />}
      {asking && (
        <Sheet title="Record only what you may use" close={() => ask(undefined)}>
          <Typography variant="body2" color="text.secondary">
            A stream belongs to the person who makes it. Record your own streams, or those whose
            maker allows clips. The terms of Twitch and YouTube also have rules about saving
            streams, and following them is up to you.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            The recording stays on this Mac. Recordings that end are deleted when the next one
            starts. Clips you save are kept.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Recordings are compressed, and at their size limit the oldest part goes first.
          </Typography>
          <Stack direction="row" justifyContent="flex-end" spacing={1}>
            <Button color="inherit" onClick={() => ask(undefined)}>
              Cancel
            </Button>
            <Button
              variant="contained"
              onClick={() => {
                wish({ agreed: true });
                asking();
                ask(undefined);
              }}
            >
              I may record this
            </Button>
          </Stack>
        </Sheet>
      )}
    </>
  );
}

function Card({
  title,
  detail,
  label,
  why,
  icon,
  strong,
  disabled,
  onClick,
}: {
  title: string;
  detail: string;
  label: string;
  /** Why it is taken to be that kind of moment. */
  why?: string;
  icon: 'material-symbols:add-rounded' | 'material-symbols:save-outline-rounded';
  strong?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <ButtonBase
      title={[title, why, label].filter(Boolean).join('\n')}
      aria-label={label + ': ' + title}
      disabled={disabled}
      onClick={onClick}
      sx={(theme) => ({
        gap: 1,
        px: 1.25,
        py: 0.5,
        flexShrink: 0,
        borderRadius: 1,
        textAlign: 'left',
        border: '1px solid',
        borderColor: strong ? 'primary.main' : 'divider',
        bgcolor: strong ? tint(theme.vars.palette.primary.mainChannel, 0.08) : 'transparent',
        opacity: disabled ? 0.5 : 1,
        '&:hover': { bgcolor: 'action.hover' },
      })}
    >
      <Box sx={{ maxWidth: 220 }}>
        <Typography noWrap sx={{ fontSize: 12, fontWeight: 650 }}>
          {title}
        </Typography>
        <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary', fontFamily: mono }}>
          {detail}
        </Typography>
      </Box>
      <Icon icon={icon} width={17} sx={{ color: 'text.secondary' }} />
    </ButtonBase>
  );
}

/** Decibels from the top of the graph to its bottom. Speech changes by about ten. */
const RANGE = 28;
/** How loud the last minutes were, with the moments in it. */
function SoundGraph() {
  const { graph, moments, recording } = useLive();
  const { From, Levels } = graph;
  if (Levels.length < 10 || !recording) return null;
  const top = Math.max(-20, ...Levels);
  const high = (db: number) => Math.max(1.5, ((db - top + RANGE) / RANGE) * 28);
  const x = (time: number) => ((time - From) / SHOWN) * 100 + '%';
  const near = moments.filter((m) => m.Time >= From);
  const inside = (time: number) => near.some((m) => time >= m.Start && time < m.End);
  return (
    <Box
      role="img"
      aria-label="Loudness of the last three minutes"
      sx={{ position: 'relative', height: 44, mx: 2, mb: 0.75 }}
    >
      <Box component="svg" sx={{ width: 1, height: 1, display: 'block' }}>
        {Levels.map((db, i) => (
          <Box
            component="rect"
            key={i}
            x={x(From + i)}
            y={44 - high(db)}
            width={0.38 + '%'}
            height={high(db)}
            sx={{
              fill: 'currentColor',
              color: inside(From + i) ? 'primary.main' : 'text.disabled',
            }}
          />
        ))}
      </Box>
      {near.map((m) => (
        <Box
          key={m.Time}
          title={[clockOf(m.Time), ...reasons(m)].join(' · ')}
          sx={{
            position: 'absolute',
            top: 0,
            // Near the end the name goes to the left of its line.
            ...(m.Time - From > SHOWN - 30
              ? { right: `calc(100% - ${x(m.Time)})`, pr: 0.5, borderRight: '1px solid' }
              : { left: x(m.Time), pl: 0.5, borderLeft: '1px solid' }),
            fontSize: 10,
            lineHeight: '12px',
            whiteSpace: 'nowrap',
            borderColor: 'primary.main',
            color: 'primary.main',
          }}
        >
          {reasons(m)[0]}
        </Box>
      ))}
    </Box>
  );
}

/** The recording that runs or has just ended. It stays while the user looks at other pages. */
export function LivePanel() {
  const { recording: r, moments, quotes, senses, saving, error } = useLive();
  const [agents, setAgents] = useState<HTMLElement>();
  const [more, setMore] = useState<HTMLElement>();
  const others = useRef<HTMLSpanElement>(null);
  const [shown, show] = useState(MOST);
  if (!r && !error) return null;
  const on = running(r);
  const usable = !!r && r.To > r.From;
  const last = (seconds: number) => {
    if (!r) return;
    const from = Math.max(r.From, r.To - seconds);
    void keepClip(from, r.To, clipName({ Start: from }));
  };
  const open: Moment[] = r ? moments.filter((m) => !covered(m, r.Clips)) : [];
  const add = (clip: Saved) =>
    window.dispatchEvent(new CustomEvent('cutline-live-add', { detail: clip.Path }));
  const length = (c: { Start: number; End: number }) => Math.round(c.End - c.Start) + ' s';
  return (
    <Stack
      role="group"
      aria-label="Live recording"
      sx={{ flexShrink: 0, borderTop: '1px solid', borderColor: 'divider' }}
    >
      {error && (
        <Stack direction="row" alignItems="center" sx={{ pl: 2, pr: 1, py: 0.5 }}>
          <Typography role="alert" sx={{ flex: 1, fontSize: 12, color: 'warning.main' }}>
            {error}
          </Typography>
          <Tool label="Close" icon="material-symbols:close-rounded" onClick={dismissError} />
        </Stack>
      )}
      {r && (
        <Stack direction="row" alignItems="center" spacing={0.5} sx={{ pl: 2, pr: 1.25, py: 0.5 }}>
          <Box
            aria-hidden
            sx={{
              width: 9,
              height: 9,
              flexShrink: 0,
              borderRadius: '50%',
              bgcolor: on ? '#D7263D' : 'text.disabled',
            }}
          />
          <Typography
            noWrap
            title={r.Title}
            sx={{ flex: 1, minWidth: 0, pl: 0.5, fontSize: 12.5, fontWeight: 600 }}
          >
            {on
              ? r.Away
                ? 'Waiting for the stream · '
                : usable
                  ? ''
                  : 'Starting · '
              : r.Ended + ' · '}
            <span translate="no">{r.Site === 'twitch' ? r.Id : r.Title}</span>
          </Typography>
          <Typography
            noWrap
            title={`Recordings are compressed. Past ${sizeOf(r.Limit)} the oldest part goes first.`}
            sx={{ px: 0.5, fontFamily: mono, fontSize: 11.5, flexShrink: 0 }}
          >
            {clockOf(r.To)} · {sizeOf(r.Bytes)}
            {saving > 0 && ' · saving'}
          </Typography>
          <Button size="small" color="inherit" disabled={!usable} onClick={() => last(30)}>
            Save last 30 s
          </Button>
          {on && (
            <Button
              size="small"
              color="inherit"
              aria-haspopup="menu"
              title="An agent in the terminal looks at the stream and keeps the best moments"
              onClick={(e) => setAgents(e.currentTarget)}
            >
              Agent
            </Button>
          )}
          {on && (
            <Button size="small" color="inherit" onClick={() => void stop()}>
              Stop
            </Button>
          )}
          <span ref={others} style={{ display: 'inline-flex' }}>
            <Tool
              label="More"
              icon="material-symbols:more-horiz"
              onClick={() => setMore(others.current!)}
            />
          </span>
        </Stack>
      )}
      <SoundGraph />
      {r && (open.length > 0 || r.Clips.length > 0) && (
        <Stack direction="row" spacing={1} sx={{ px: 2, pb: 1, overflowX: 'auto' }}>
          {[...r.Clips]
            .reverse()
            .slice(0, shown)
            .map((c) => (
              <Card
                key={c.Path}
                strong
                title={c.Name}
                detail={`${clockOf(c.Start)} · ${length(c)}`}
                label="Add this clip to the edit"
                icon="material-symbols:add-rounded"
                onClick={() => add(c)}
              />
            ))}
          {[...open]
            .reverse()
            .slice(0, shown)
            .map((m) => (
              <Card
                key={m.Time}
                title={[clockOf(m.Time), quotes[m.Time] && `“${quotes[m.Time]}”`]
                  .filter(Boolean)
                  .join(' ')}
                detail={
                  [senses[m.Time] && capital(senses[m.Time]!.Kind), ...reasons(m)]
                    .filter(Boolean)
                    .join(' · ') || length(m)
                }
                why={senses[m.Time]?.Why}
                label="Save this moment as a clip"
                icon="material-symbols:save-outline-rounded"
                disabled={m.Start < r.From}
                onClick={() => void keepClip(m.Start, m.End, clipName(m, senses[m.Time]?.Kind))}
              />
            ))}
          {Math.max(open.length, r.Clips.length) > shown && (
            <Button
              size="small"
              color="inherit"
              sx={{ flexShrink: 0 }}
              onClick={() => show(shown + MOST)}
            >
              Show older
            </Button>
          )}
        </Stack>
      )}
      {agents && (
        <Menu open anchorEl={agents} onClose={() => setAgents(undefined)}>
          {AGENTS.map(([agent, name]) => (
            <MenuItem
              key={agent}
              dense
              onClick={() => {
                setAgents(undefined);
                window.dispatchEvent(new CustomEvent('cutline-watch', { detail: agent }));
              }}
            >
              Watch with {name}
            </MenuItem>
          ))}
        </Menu>
      )}
      {more && (
        <Menu
          open
          anchorEl={more}
          onClose={() => setMore(undefined)}
          onClick={() => setMore(undefined)}
        >
          <MenuItem dense disabled={!usable} onClick={() => last(60)}>
            Save last minute
          </MenuItem>
          <MenuItem dense disabled={!open.length} onClick={() => void saveAll()}>
            Save every moment as a clip
          </MenuItem>
          <MenuItem dense disabled={!usable} onClick={() => void saveWhole()}>
            Save the whole recording
          </MenuItem>
          <MenuItem dense onClick={() => void call('live_reveal').catch(() => {})}>
            Show clips in Finder
          </MenuItem>
        </Menu>
      )}
    </Stack>
  );
}

/** Says anywhere in the app that a recording is running, and leads back to it. */
export function LiveButton({ onOpen }: { onOpen: () => void }) {
  const { recording } = useLive();
  if (!recording || !running(recording)) return null;
  return (
    <Button
      size="small"
      color="inherit"
      title="Go to the live recording"
      onClick={onOpen}
      sx={{ flexShrink: 0, fontFamily: mono, fontSize: 12 }}
      startIcon={
        <Icon icon="material-symbols:fiber-manual-record" width={13} sx={{ color: '#D7263D' }} />
      }
    >
      {clockOf(recording.To)}
    </Button>
  );
}
