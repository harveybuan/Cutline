// The order and the states of the export queue. No engine calls, so Node can test it.

export type Status = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
export type Job = {
  key: number;
  name: string;
  /** Where the file goes. */
  path: string;
  /** The project it belongs to, and the sequence of it. */
  project: string;
  sequence: number;
  /** The engine's input, without the path. */
  settings: Record<string, unknown>;
  /** The file the user agreed to replace, as it was then. */
  agreed: string | null;
  status: Status;
  /** 0 to 1. */
  progress: number;
  error?: string;
  /** What was written. */
  file?: string;
};

export const LEFT = 'You left the project before this export began. Open it and add it again.';
export const GONE = 'The editing engine stopped. Try this export again.';

const over = (job: Job) =>
  job.status === 'done' || job.status === 'failed' || job.status === 'cancelled';

export const patch = (list: Job[], key: number, change: Partial<Job>) =>
  list.map((job) => (job.key === key ? { ...job, ...change } : job));

/** The next to run: any that waits while the queue runs, else one that was asked for by itself. */
export const nextJob = (list: Job[], on: boolean, solo: ReadonlySet<number>) =>
  list.find((job) => job.status === 'waiting' && (on || solo.has(job.key)));

export const remove = (list: Job[], key: number) =>
  list.filter((job) => job.key !== key || job.status === 'running');

export const clearFinished = (list: Job[]) => list.filter((job) => !over(job));

/** Move a waiting export one place among those that wait. */
export function move(list: Job[], key: number, by: -1 | 1): Job[] {
  const places = list.flatMap((job, i) => (job.status === 'waiting' ? [i] : []));
  const at = places.findIndex((i) => list[i].key === key);
  const other = places[at + by];
  if (at < 0 || other === undefined) return list;
  const next = [...list];
  [next[places[at]], next[other]] = [next[other], next[places[at]]];
  return next;
}

/** A failed or cancelled export waits again, at the end. */
export function retry(list: Job[], key: number): Job[] {
  const job = list.find((j) => j.key === key);
  if (!job || (job.status !== 'failed' && job.status !== 'cancelled')) return list;
  return [
    ...list.filter((j) => j !== job),
    { ...job, status: 'waiting', progress: 0, error: undefined, file: undefined },
  ];
}

/** Nothing that waits can run any more, or nothing of another project. */
export const endWaiting = (list: Job[], why: string, but?: string): Job[] =>
  list.map((job) =>
    job.status === 'waiting' && job.project !== but ? { ...job, status: 'failed', error: why } : job
  );

/** A name is taken when it differs only in capitals, as the Mac's disk sees it. */
export function freeName(name: string, extension: string, taken: Iterable<string>) {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const safe =
    name
      .replace(/[/\\:\p{Cc}]/gu, '-')
      .replace(/^[.\s]+/, '')
      .trim() || 'Video';
  let file = `${safe}.${extension}`;
  for (let n = 2; used.has(file.toLowerCase()); n += 1) file = `${safe} ${n}.${extension}`;
  return file;
}

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
export const fileOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Whether an export that has not finished will write this path. */
export const waitsFor = (list: Job[], path: string) =>
  list.some((job) => !over(job) && job.path.toLowerCase() === path.toLowerCase());

export function statusText(job: Job) {
  if (job.status === 'waiting') return 'Waiting';
  if (job.status === 'running') return `Exporting, ${Math.round(job.progress * 100)}%`;
  if (job.status === 'done') return `Finished: ${job.file}`;
  if (job.status === 'cancelled') return 'Cancelled';
  return job.error ?? 'Failed';
}

/** Several exports into one folder, under names no file and no queued export has. */
export function inFolder<T extends { name: string }>(
  folder: string,
  list: T[],
  extension: string,
  files: string[],
  queued: { path: string }[]
): (T & { path: string })[] {
  const taken = [
    ...files,
    ...queued.filter((j) => folderOf(j.path) === folder).map((j) => fileOf(j.path)),
  ];
  return list.map((entry) => {
    const file = freeName(entry.name, extension, taken);
    taken.push(file);
    return { ...entry, path: `${folder}/${file}` };
  });
}
