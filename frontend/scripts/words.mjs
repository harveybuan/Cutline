// Lists every English text the page can show, as src/ui/words.ts looks it up: `{0}`, `{1}` stand
// for what is filled in. `node scripts/words.mjs` prints what a language still lacks.
import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const SHOWN = new Set(
  'label title placeholder aria-label alt help helperText name message text note primary secondary empty hint'.split(
    ' '
  )
);
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(`${dir}/${e.name}`)
      : /\.tsx?$/.test(e.name) && !/icons\.ts$/.test(e.name)
        ? [`${dir}/${e.name}`]
        : []
  );
/** JSX drops line breaks and the spaces around them. */
const jsx = (text) =>
  text
    .split('\n')
    .map(
      (l, i, all) =>
        (i ? l.trimStart() : l).slice(0) &&
        (i < all.length - 1 ? (i ? l.trim() : l.trimEnd()) : i ? l.trimStart() : l)
    )
    .filter(Boolean)
    .join(' ');
const literal = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
/** Has a word in it, and is not the name of a file, a colour or a language. */
const wordy = (s) =>
  /[A-Za-z]{2}/.test(s.replace(/\{\d+\}/g, '')) &&
  !/^#[0-9A-F]+$|^[\w{}]+\.([a-z]{2,4}|\{0\})$|^[a-z_]+\.[a-z_.]+$|^\{0\}[A-Z][a-z]+$/.test(s);

/** Notes for developers, and names in the user's own files. */
const hidden = (n) => {
  for (let up = n.parent; up; up = up.parent)
    if (
      ts.isVariableDeclaration(up) &&
      /^(OWN|HIDDEN_FIELDS|ALIAS|APP_DETAILS)$/.test(up.name.getText())
    )
      return true;
  return false;
};
export function texts() {
  const found = new Set();
  const add = (text) => {
    const tidy = text.replace(/\s+/g, ' ').trim();
    if (wordy(tidy)) found.add(tidy);
  };
  // Reasons in there are notes for developers.
  const sources = files(root + 'sections').concat(files(root + 'ui'));
  for (const file of sources.filter((f) => !/\/(types|languages)\.ts$/.test(f))) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const visit = (node) => {
      if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
        // Text and values side by side are one sentence. An element between them ends it.
        let run = '';
        let count = 0;
        const end = () => {
          add(run);
          run = '';
          count = 0;
        };
        for (const child of node.children) {
          if (ts.isJsxText(child)) run += jsx(child.text);
          else if (ts.isJsxExpression(child)) {
            if (!child.expression) continue;
            if (literal(child.expression)) run += child.expression.text;
            else run += `{${count++}}`;
          } else end();
        }
        end();
      }
      if (ts.isTemplateExpression(node)) {
        const text =
          node.head.text + node.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('');
        if (
          /[A-Za-z]{2,} |^[A-Z][a-z]+/.test(text.replace(/\{\d+\}/g, '')) &&
          !/[/#;=<]|\bvar\(|px|calc/.test(text)
        )
          add(text);
      }
      if (literal(node)) {
        const up = node.parent;
        const named =
          (ts.isJsxAttribute(up) || ts.isPropertyAssignment(up)) &&
          SHOWN.has(up.name.text ?? up.name.getText());
        const typed =
          ts.isImportDeclaration(up) || ts.isExportDeclaration(up) || ts.isLiteralTypeNode(up);
        const sentence =
          /^[A-Z][a-z]/.test(node.text) &&
          !/^(Cmd|Shift|Ctrl|Alt)\+/.test(node.text) &&
          !/^[A-Z]\w*([A-Z]\w*)+$/.test(node.text);
        if (!typed && !hidden(node) && (ts.isJsxAttribute(up) ? named : named || sentence))
          add(node.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}
