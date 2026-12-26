/** A range being marked in one YouTube video. It never carries over to another video. */
export type Draft = { id: string; from?: number; to?: number };

/** Set one end at a playhead time. The other end is dropped if the range would be empty. */
export function setMark(old: Draft, id: string, side: 'from' | 'to', time: number): Draft {
  const at = Math.round(time * 1000) / 1000;
  const { from, to } = old.id === id ? old : ({ id } as Draft);
  return side === 'from'
    ? { id, from: at, to: to !== undefined && to > at ? to : undefined }
    : { id, from: from !== undefined && from < at ? from : undefined, to: at };
}
