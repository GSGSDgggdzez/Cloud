import { RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate
} from '@codemirror/view';
import { linter, type Diagnostic } from '@codemirror/lint';
import { parseShared, RESERVED_WORDS } from '../lang';

/**
 * Design-aware syntax highlighting. We parse the whole document, learn which
 * names are groups / resources / people / OUs, and colour each token by its
 * kind — using the four reserved colours only for those four kinds.
 */

const ACCESS = new Set(['read', 'edit', 'own']);
const RULE_SUBJECTS = new Set(['passwords']);
const KEYWORDS = new Set<string>([...RESERVED_WORDS, 'read', 'edit', 'own', 'use', 'as', 'are']);
const RES_VERBS = new Set(['allows', 'blocks', 'requires']);
const CONTROL_LINES = new Set([
  'block legacy sign-in',
  'block legacy signin',
  'block legacy authentication',
  'require compliant devices',
  'require device compliance',
  'use just-in-time admin',
  'use just in time admin',
  'use pim',
  'turn on audit logging',
  'enable audit logging',
  'this setup was imported'
]);

interface Tok {
  from: number;
  to: number;
  cls: string;
}

function wordTokens(line: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ text: m[0], start: m.index });
  return out;
}

function classifyDoc(doc: string): Tok[] {
  const { design } = parseShared(doc);
  const groups = new Set(design.groups.map((g) => g.name.toLowerCase()));
  const resources = new Set(design.resources.map((r) => r.name.toLowerCase()));
  const people = new Set(design.people.map((p) => p.name.toLowerCase()));

  const toks: Tok[] = [];
  const lines = doc.split('\n');
  let offset = 0;
  let firstStmtSeen = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineStart = offset;
    offset += line.length + 1; // +1 for the newline

    const trimmed = line.trim();
    if (trimmed === '') continue;

    // Whole-line or trailing comment.
    const cIdx = line.indexOf('//');
    const code = cIdx === -1 ? line : line.slice(0, cIdx);
    if (cIdx !== -1) {
      toks.push({ from: lineStart + cIdx, to: lineStart + line.length, cls: 'cm-t-comment' });
    }
    if (code.trim() === '') continue;

    const words = wordTokens(code);
    const isTargetLine =
      !firstStmtSeen &&
      (words[0]?.text.toLowerCase() === 'azure' || words[0]?.text.toLowerCase() === 'on-premises');
    firstStmtSeen = true;

    const isRuleLine = words.some((w) => w.text.toLowerCase() === 'must');
    const isControlLine = CONTROL_LINES.has(words.map((w) => w.text.toLowerCase()).join(' '));
    const resVerbIdx = words.findIndex((w) => RES_VERBS.has(w.text.toLowerCase()));
    let afterMust = false;

    for (let w = 0; w < words.length; w++) {
      const word = words[w]!;
      const lower = word.text.toLowerCase();
      const from = lineStart + word.start;
      const to = from + word.text.length;
      let cls = '';

      if (isTargetLine && w === 0) {
        cls = 'cm-t-target';
      } else if (isTargetLine) {
        cls = ''; // the domain, plain
      } else if (isControlLine) {
        cls = 'cm-t-rule';
      } else if (groups.has(lower)) {
        cls = 'cm-t-group';
      } else if (resources.has(lower)) {
        cls = 'cm-t-resource';
      } else if (people.has(lower)) {
        cls = 'cm-t-person';
      } else if (/^\d+$/.test(word.text)) {
        cls = 'cm-t-number';
      } else if (resVerbIdx !== -1 && w >= resVerbIdx) {
        cls = 'cm-t-rule';
      } else if (lower === 'must') {
        afterMust = true;
        cls = 'cm-t-rule';
      } else if (isRuleLine && afterMust && !RULE_SUBJECTS.has(lower)) {
        // Rule predicate words are purple; numbers already handled above.
        cls = 'cm-t-rule';
      } else if (KEYWORDS.has(lower) || ACCESS.has(lower)) {
        cls = 'cm-t-keyword';
      }

      if (cls) toks.push({ from, to, cls });
    }
  }

  toks.sort((a, b) => a.from - b.from || a.to - b.to);
  return toks;
}

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const toks = classifyDoc(view.state.doc.toString());
  for (const t of toks) {
    if (t.to > t.from) builder.add(t.from, t.to, Decoration.mark({ class: t.cls }));
  }
  return builder.finish();
}

export const highlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.decorations = buildDecorations(u.view);
    }
  },
  { decorations: (v) => v.decorations }
);

/** Underline parse errors; the message shows on hover. */
export const errorLinter = linter((view) => {
  const doc = view.state.doc;
  const { errors } = parseShared(doc.toString());
  const diagnostics: Diagnostic[] = [];
  for (const e of errors) {
    if (e.line < 1 || e.line > doc.lines) continue;
    const line = doc.line(e.line);
    const from = Math.min(line.from + Math.max(0, e.col - 1), line.to);
    // Underline to the end of the token at `from`, else to end of line.
    const rest = doc.sliceString(from, line.to);
    const match = rest.match(/^\S+/);
    const to = match ? from + match[0].length : line.to;
    diagnostics.push({
      from,
      to: Math.max(to, from + 1),
      severity: 'error',
      message: e.suggestion ? `${e.message}\n${e.suggestion}` : e.message
    });
  }
  return diagnostics;
});
