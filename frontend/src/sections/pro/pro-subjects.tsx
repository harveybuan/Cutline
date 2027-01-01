// The people and things that were found in the picture, each with its name to click.
import type { Point, Matrix } from './pro-geometry';
import type { Subject } from './pro-object-model';

import { useState, useEffect } from 'react';

import { ask, useEngine } from './engine';
import { apply } from './pro-geometry';
import { NAME, cornersOf, namePlaces } from './pro-object-model';

/** Milliseconds the playhead rests before anything is looked for. */
const REST = 150;
type Answer = Subject[] | undefined;
type Question = { clip: number; time: number; tell: (all: Answer) => void };
/** One picture is looked at after the other, and of those that wait only the newest matters. */
let busy = false;
let waiting: Question | undefined;
async function look(question: Question) {
  if (busy) {
    waiting = question;
    return;
  }
  busy = true;
  const { clip, time, tell } = question;
  await ask<{ subjects: Subject[] }>('object.subjects', { clip, seconds: time })
    .then(({ subjects }) => tell(subjects))
    .catch(() => tell(undefined));
  busy = false;
  const next = waiting;
  waiting = undefined;
  if (next) void look(next);
}
/** What the detector knows in the picture. Nothing when it cannot look. */
export function useSubjects(clip: number, time: number, wanted: boolean) {
  const [known, setKnown] = useState<{ at: string; all: Subject[] }>();
  const { state } = useEngine();
  // Another edit can show another picture at the same moment.
  const at = `${clip} ${time} ${state?.revision}`;
  useEffect(() => {
    if (!wanted) return undefined;
    const question: Question = {
      ...{ clip, time },
      tell: (all) => open && setKnown(all && { at, all }),
    };
    let open = true;
    const timer = setTimeout(() => void look(question), REST);
    return () => {
      open = false;
      clearTimeout(timer);
      if (waiting === question) waiting = undefined;
    };
  }, [clip, time, wanted, at]);
  return wanted && known?.at === at ? known.all : [];
}

/** A click on a name chooses the whole thing, as a box around it would. In page pixels. */
export function Subjects({
  all,
  matrix,
  width,
  height,
  choose,
}: {
  all: Subject[];
  /** From the clip's own pixels to the page. */
  matrix: Matrix;
  width: number;
  height: number;
  choose: (subject: Subject) => void;
}) {
  const [over, setOver] = useState<number>();
  const shapes = all.map((subject) => cornersOf(subject).map((corner) => apply(matrix, corner)));
  const tops = shapes.map(
    (corners): Point => [
      Math.min(...corners.map((c) => c[0])),
      Math.min(...corners.map((c) => c[1])) - NAME[1],
    ]
  );
  const places = namePlaces(tops, width, height);
  return (
    <g>
      {shapes.map((corners, i) => (
        <polygon
          key={i}
          fill={over === i ? '#4c9dff' : 'none'}
          fillOpacity={0.25}
          stroke="#ffd54a"
          strokeWidth={over === i ? 2 : 1}
          strokeOpacity={over === i ? 1 : 0.6}
          pointerEvents="none"
          points={corners.map((c) => c.join(',')).join(' ')}
        />
      ))}
      {all.map((subject, i) => (
        <g
          key={subject.number}
          role="button"
          tabIndex={0}
          data-subject={subject.kind}
          aria-label={`Choose the ${subject.kind}`}
          transform={`translate(${places[i][0]} ${places[i][1]})`}
          style={{ cursor: 'pointer' }}
          onPointerEnter={() => setOver(i)}
          onPointerLeave={() => setOver(undefined)}
          onFocus={() => setOver(i)}
          onBlur={() => setOver(undefined)}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            choose(subject);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            choose(subject);
          }}
        >
          <rect width={NAME[0]} height={NAME[1]} rx={4} fill="#ffd54a" />
          <text x={NAME[0] / 2} y={14} fontSize={11.5} fill="#1b1b1b" textAnchor="middle">
            {subject.kind}
          </text>
        </g>
      ))}
    </g>
  );
}
