// What a title made from a template leaves open to change.
import { Pick, Entry, Group, Colour, perform, useQuery } from './pro-fields';
import { Slide, Check, Figure } from './pro-graphics-controls';

type Control = { id: string; name: string; min: number | null; max: number | null } & (
  | { kind: 'text'; value: string }
  | { kind: 'color'; value: string }
  | { kind: 'checkbox'; value: boolean }
  | { kind: 'slider'; value: number }
  | { kind: 'font'; value: { family: string; style: string } }
  | { kind: 'position'; value: [number, number] }
);

export function TemplateSettings({ clip }: { clip: number }) {
  const data = useQuery<{ name?: string; template: string | null; controls: Control[] }>(
    'graphics.template.controls',
    { clip }
  );
  const fonts = useQuery<{ family: string; styles: string[] }[]>('fonts.list') ?? [];
  if (!data?.template || !data.controls.length) return null;
  const set = (control: string, value: unknown, begin?: boolean) =>
    void perform('graphics.template.set', {
      clip,
      control,
      value,
      ...(begin !== undefined && { merge: true, begin }),
    });
  const one = (c: Control) => {
    if (c.kind === 'text')
      return <Entry multiline label={c.name} value={c.value} onCommit={(v) => set(c.id, v)} />;
    if (c.kind === 'color')
      return <Colour label={c.name} value={c.value} onCommit={(v) => set(c.id, v)} />;
    if (c.kind === 'checkbox')
      return <Check label={c.name} checked={c.value} onChange={(v) => set(c.id, v)} />;
    if (c.kind === 'slider')
      return (
        <Slide
          label={c.name}
          min={c.min ?? 0}
          max={c.max ?? 100}
          value={c.value}
          onChange={(v, begin) => set(c.id, v, begin)}
        />
      );
    if (c.kind === 'position') {
      const [x, y] = c.value;
      return (
        <>
          <Figure label={`${c.name} across`} value={x} onCommit={(v) => set(c.id, [v, y])} />
          <Figure label={`${c.name} down`} value={y} onCommit={(v) => set(c.id, [x, v])} />
        </>
      );
    }
    const { family, style } = c.value;
    const styles = fonts.find((f) => f.family === family)?.styles ?? [];
    return (
      <>
        <Pick
          label={c.name}
          value={family}
          choices={[...new Set([family, ...fonts.map((f) => f.family)])]}
          onChange={(next) => {
            const found = fonts.find((f) => f.family === next)?.styles ?? [];
            set(c.id, { family: next, style: found.includes(style) ? style : (found[0] ?? style) });
          }}
        />
        <Pick
          label={`${c.name} style`}
          value={style}
          choices={[...new Set([style, ...styles])]}
          onChange={(next) => set(c.id, { family, style: next })}
        />
      </>
    );
  };
  return (
    <Group title={`Template: ${data.name ?? ''}`}>
      {data.controls.map((c) => (
        <div key={`${clip}:${c.id}`}>{one(c)}</div>
      ))}
    </Group>
  );
}
