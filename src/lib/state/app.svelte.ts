import { parse, parseShared } from '../lang';
import { DEFAULT_EXAMPLE, type Example } from '../examples';
import { runChecks, countBySeverity } from '../checks/rules';
import type { Fix } from '../checks/types';
import { artifactsFor } from '../generate';
import { DEFAULT_MODEL, makeProfile, type ModelProfile } from '../ai/profiles';
import { SMALL_GROUP } from '../layout/layout';
import { defaultHidden, type HiddenKeys, type View } from '../layout/view';
import type { LineMark } from '../layout/lines';
import type { ColorKey } from '../lang/rights';
import type { ImportReport, ImportResult } from '../import';
import { judge, type Change } from '../ai/ai';
import { diffLines, type Hunk } from '../history/diff';
import {
  NO_HISTORY,
  backId,
  commit,
  currentVersion,
  forwardId,
  goTo,
  readHistory,
  record,
  versionOf,
  type Author,
  type History,
  type Version
} from '../history/versions';

const STORAGE_TEXT = 'csd.text';
const STORAGE_TITLE = 'csd.title';
const STORAGE_THEME = 'csd.theme';
const STORAGE_IMPORT = 'csd.import';
const STORAGE_HISTORY = 'csd.history';
const STORAGE_PANELS = 'csd.panels';
const STORAGE_AI_PROFILES = 'csd.ai.profiles';
const STORAGE_AI_ACTIVE = 'csd.ai.active';
const STORAGE_AI_KEY = 'csd.ai.key'; // legacy, migrated on restore
const STORAGE_AI_MODEL = 'csd.ai.model'; // legacy, migrated on restore

type Theme = 'light' | 'dark';

/** Kept after an import: what was there before, for undo, and the report. */
interface LastImport {
  before: { text: string; title: string };
  report: ImportReport;
}
/** The changes of one version, shown in the text. */
export interface Review {
  version: Version;
  hunks: Hunk[];
  before: Health;
  after: Health;
  /** High findings that were not there before. */
  risks: string[];
}
/** What the app finds wrong with a text. With errors there are no findings to count. */
export interface Health {
  errors: number;
  high: number;
  medium: number;
  low: number;
}
function healthOf(text: string): Health {
  const { design, errors } = parse(text);
  return { errors: errors.length, ...countBySeverity(errors.length ? [] : runChecks(design)) };
}

/** With more groups than this, an import starts with its units folded. */
const FOLD_ABOVE = 40;

/** The whole app's reactive state. The text is the only saved design state. */
class AppState {
  text = $state(DEFAULT_EXAMPLE.text);
  title = $state(DEFAULT_EXAMPLE.title);
  theme = $state<Theme>('light');

  /** The person whose reach is highlighted in the diagram (signature feature). */
  selectedPerson = $state<string | null>(null);
  /**
   * The pinned box: a control-graph node id (e.g. "group:tier0"), or "box:<id>"
   * for a box that has no graph node (such as an Entra role). Set via focusOn().
   */
  focus = $state<string | null>(null);
  /** Whose people to draw: those of small groups (the default), everyone, or nobody. */
  people = $state<'small' | 'all' | 'none'>('small');
  /** The one group whose people are drawn whatever `people` says. */
  openGroup = $state<string | null>(null);
  /** Which relationships the diagram draws. */
  view = $state<View>(DEFAULT_EXAMPLE.view);
  /** Line colours switched off in the legend, remembered per view. */
  hidden = $state<HiddenKeys>(defaultHidden());
  /** OUs folded into one box (lower-case names). */
  folded = $state<string[]>([]);
  /** A second group to compare the focused group with. */
  compareWith = $state<string | null>(null);
  /** The editor line a diagram box maps to (1-based), for box→editor selection. */
  activeLine = $state<number | null>(null);
  /** Bumped on structural changes (example load / target switch) to refit the diagram. */
  fitNonce = $state(0);
  /** The text panel on the left and the checks panel at the bottom, both fully closable. */
  sideOpen = $state(true);
  sideWidth = $state(40); // % of the window
  bottomOpen = $state(true);
  /** A request to show a line in the editor. A new object each time, so the same line works twice. */
  jump = $state.raw<{ line: number } | null>(null);
  goToLine(line: number) {
    this.sideOpen = true;
    this.jump = { line };
  }
  /**
   * The lines to colour in the editor: those behind what the mouse is on in a list,
   * or else on the map (what is under the mouse, or the pinned box).
   */
  listMarks = $state.raw<LineMark[] | null>(null);
  mapMarks = $state.raw<LineMark[]>([]);
  /** What is under the mouse on the map. Typing never changes it, so typing does not scroll the text. */
  pointed = $state<string | null>(null);
  get marks() {
    return this.listMarks ?? this.mapMarks;
  }

  /** The import dialog: closed, choosing a file, or reading the last report. */
  importDialog = $state<'import' | 'report' | null>(null);
  lastImport = $state.raw<LastImport | null>(null);
  /** False when the browser refused to store the design (too big). */
  saved = $state(true);

  /** Bring-your-own-AI model profiles. Keys are kept only in this browser. */
  aiProfiles = $state<ModelProfile[]>([]);
  aiActiveId = $state<string | null>(null);
  get aiActive(): ModelProfile | null {
    return this.aiProfiles.find((p) => p.id === this.aiActiveId) ?? null;
  }
  /** The AI panel under the editor: closed, asking, or managing profiles. */
  aiPanel = $state<'prompt' | 'manage' | null>(null);
  get aiConnected() {
    return this.aiActive !== null;
  }

  addProfile(p: ModelProfile) {
    this.aiProfiles = [...this.aiProfiles, p]; // never active by itself: the design goes to the active one
  }
  updateProfile(p: ModelProfile) {
    this.aiProfiles = this.aiProfiles.map((x) => (x.id === p.id ? p : x));
  }
  deleteProfile(id: string) {
    this.aiProfiles = this.aiProfiles.filter((x) => x.id !== id);
    if (this.aiActiveId === id) this.aiActiveId = null;
  }
  setActiveProfile(id: string) {
    if (this.aiProfiles.some((p) => p.id === id)) this.aiActiveId = id;
  }

  toggleColor(view: View, key: ColorKey) {
    const now = this.hidden[view];
    this.hidden[view] = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
  }
  /** Is there anyone left for the button to show? */
  get peopleHidden() {
    if (this.people === 'small') return this.design.groups.some((g) => g.members.length > SMALL_GROUP);
    return this.people === 'none';
  }
  /** Show more people, or hide them all. From nobody, small groups come back first. */
  togglePeople() {
    const small = this.design.groups.some((g) => g.members.length > 0 && g.members.length <= SMALL_GROUP);
    if (!this.peopleHidden) this.people = 'none';
    else this.people = this.people === 'none' && small ? 'small' : 'all';
    if (this.people === 'none') return;
    // People without their membership lines say nothing, so those come too.
    for (const view of ['paths', 'all'] as View[]) this.hidden[view] = this.hidden[view].filter((k) => k !== 'eMember');
  }
  toggleFold(ou: string) {
    const name = ou.toLowerCase();
    this.folded = this.folded.includes(name) ? this.folded.filter((f) => f !== name) : [...this.folded, name];
  }
  /** Open the OU around a group or person, so its box can be shown. */
  private unfoldAround(id: string) {
    const name = id.slice(id.indexOf(':') + 1);
    const list = id.startsWith('group:') ? this.design.groups : id.startsWith('person:') ? this.design.people : [];
    const ou = list.find((x) => x.name.toLowerCase() === name)?.ou?.toLowerCase();
    if (ou && this.folded.includes(ou)) this.folded = this.folded.filter((f) => f !== ou);
  }

  /** Pin a box, opening whichever group is needed to show the people involved. */
  focusOn(id: string) {
    this.focus = id;
    this.listMarks = null; // its row in the details panel is gone
    this.unfoldAround(id);
    this.compareWith = null;
    this.selectedPerson = null;
    if (id.startsWith('group:')) {
      this.openGroup = id.slice('group:'.length);
    } else if (id.startsWith('person:')) {
      const name = id.slice('person:'.length);
      this.selectedPerson = this.design.people.find((p) => p.name.toLowerCase() === name)?.name ?? null;
      const theirs = this.design.groups.filter((g) => g.members.some((m) => m.toLowerCase() === name));
      if (!theirs.some((g) => g.name.toLowerCase() === this.openGroup)) {
        this.openGroup = theirs[0]?.name.toLowerCase() ?? null;
      }
    }
  }
  /** Unpin, and fold the opened group back up. */
  clearFocus() {
    this.focus = null;
    this.listMarks = null;
    this.compareWith = null;
    this.selectedPerson = null;
    this.openGroup = null;
  }

  private restored = false;

  constructor() {
    // Restore before any autosave effect can run, so a reload keeps the design.
    this.restore();
  }

  /** Re-parsed whenever the text changes. */
  parsed = $derived(parseShared(this.text));

  get design() {
    return this.parsed.design;
  }
  get errors() {
    return this.parsed.errors;
  }
  get target() {
    return this.parsed.design.target;
  }
  get hasErrors() {
    return this.parsed.errors.length > 0;
  }

  /** Security findings — paused while the text has parse errors. */
  findings = $derived(this.parsed.errors.length > 0 ? [] : runChecks(this.parsed.design));
  get findingCounts() {
    return countBySeverity(this.findings);
  }

  /**
   * The setup script + explaining document for the current design, or null if
   * the text has errors (nothing to generate) or the target isn't ready yet
   * (on-premises arrives in step 5).
   */
  artifacts = $derived(this.hasErrors ? null : artifactsFor(this.design, this.title));

  /** Apply a finding's fix to the text (undoable via the editor's own history). */
  applyFix(fix: Fix) {
    this.setText(fix.apply(this.text));
  }

  /** Versions of the design, so every AI change can be taken back and put back. */
  history = $state.raw<History>(NO_HISTORY);
  /** The change that is coloured in the text, until it is kept or undone. */
  review = $state.raw<Review | null>(null);
  /** A request to bring the next change into view. */
  nextChange = $state.raw<object | null>(null);
  /** A request to take back every change under review. */
  undoReview = $state.raw<object | null>(null);

  /** Typed in since the current version. */
  get edited() {
    const now = currentVersion(this.history);
    return now !== null && now.text !== this.text;
  }
  get canGoBack() {
    return this.edited || backId(this.history) !== null;
  }
  get canGoForward() {
    return forwardId(this.history) !== null;
  }
  back() {
    const kept = commit(this.history, this.now());
    const id = backId(kept);
    if (id !== null) this.showVersion(goTo(kept, id));
  }
  forward() {
    const id = forwardId(this.history);
    if (id === null) return;
    this.showVersion(goTo(commit(this.history, this.now()), id));
    this.startReview();
  }
  goToVersion(id: number) {
    const kept = commit(this.history, this.now());
    if (!versionOf(kept, id)) return; // the oldest one, dropped just now
    this.showVersion(goTo(kept, id));
    this.startReview();
  }
  /** Put the AI's change in the text and colour it. What was there before is a version too. */
  applyAi(change: Change, request: string) {
    this.setHistory(commit(this.history, this.now()));
    this.text = change.text;
    this.listMarks = null;
    this.addVersion('ai', request, change.note);
    this.startReview();
  }
  private now() {
    return { text: this.text, title: this.title, at: Date.now() };
  }
  private showVersion(h: History) {
    const v = currentVersion(h)!;
    this.review = null;
    this.setHistory(h);
    if (v.title !== this.title) {
      this.clearFocus();
      this.folded = [];
      this.fitNonce++;
    }
    this.text = v.text;
    this.title = v.title;
    this.listMarks = null;
  }
  private startReview() {
    const version = currentVersion(this.history);
    const from = versionOf(this.history, version?.from ?? null);
    this.review = null;
    if (!version || !from || version.by === 'load') return;
    this.review = {
      version,
      hunks: diffLines(from.text, version.text),
      before: healthOf(from.text),
      after: healthOf(version.text),
      risks: judge(from.text, version.text).risks.map((f) => f.message)
    };
  }
  private addVersion(by: Author, note: string, said?: string) {
    this.review = null;
    this.setHistory(record(this.history, { by, note, ...(said ? { said } : {}), ...this.now() }));
  }
  private setHistory(h: History) {
    if (h === this.history) return;
    this.history = h;
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(h));
    } catch {
      localStorage.removeItem(STORAGE_HISTORY); // no room: versions still work until the page is reloaded
    }
  }
  /** Ctrl-Z can land exactly on the version before or after this one. Then that is where we are. */
  private followUndo() {
    const now = currentVersion(this.history);
    if (!now || now.text === this.text) return;
    const there = [now.from, now.next].find((id) => versionOf(this.history, id)?.text === this.text);
    if (there == null) return;
    this.review = null;
    this.setHistory(goTo(this.history, there));
  }

  setText(t: string) {
    this.text = t;
    this.followUndo();
    this.listMarks = null; // the list changes with the text, and the row under the mouse may be gone
  }

  loadExample(ex: Example) {
    this.setHistory(commit(this.history, this.now()));
    this.text = ex.text;
    this.title = ex.title;
    this.view = ex.view;
    this.addVersion('load', `Example: ${ex.title}`);
    this.clearFocus();
    this.folded = [];
    this.rememberImport(null);
    this.fitNonce++;
  }

  /** Replace the design with an imported one, keeping the old one for undo. */
  applyImport(result: ImportResult) {
    const before = { text: this.text, title: this.title };
    this.setHistory(commit(this.history, this.now()));
    this.text = result.text;
    this.title = result.title;
    this.addVersion('load', 'Import');
    this.clearFocus();
    this.folded = this.startFolded();
    this.rememberImport({ before, report: result.report });
    this.fitNonce++;
  }
  /** A big import starts as one box per unit, so there is something to see. */
  private startFolded(): string[] {
    const { imported, groups, ous } = this.design;
    return imported && groups.length > FOLD_ABOVE ? ous.map((o) => o.name.toLowerCase()) : [];
  }
  /** Go back to the design from before the import. */
  undoImport() {
    if (!this.lastImport) return;
    this.setHistory(commit(this.history, this.now()));
    this.text = this.lastImport.before.text;
    this.title = this.lastImport.before.title;
    this.addVersion('load', 'Import undone');
    this.clearFocus();
    this.folded = this.startFolded(); // what was there before may be an import too
    this.rememberImport(null);
    this.fitNonce++;
  }
  private rememberImport(value: LastImport | null) {
    this.lastImport = value;
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(STORAGE_IMPORT);
    if (!value) return;
    try {
      localStorage.setItem(STORAGE_IMPORT, JSON.stringify(value));
    } catch {
      /* no room: undo still works until the page is reloaded */
    }
  }

  /** Switch target by rewriting the first line; never deletes the rest of the text. */
  setTarget(t: 'azure' | 'onprem') {
    if (this.target === t) return;
    const keyword = t === 'azure' ? 'Azure' : 'On-premises';
    const domain = this.design.domain;
    const header = domain ? `${keyword} ${domain}` : keyword;

    const lines = this.text.split(/\r?\n/);
    const firstStmt = lines.findIndex((l) => l.replace(/\/\/.*$/, '').trim() !== '');
    if (firstStmt === -1) {
      this.text = header + '\n';
      return;
    }
    const firstWord = lines[firstStmt]!.replace(/\/\/.*$/, '').trim().split(/\s+/)[0]?.toLowerCase();
    if (firstWord === 'azure' || firstWord === 'on-premises') {
      lines[firstStmt] = header;
    } else {
      lines.splice(firstStmt, 0, header);
    }
    this.text = lines.join('\n');
    this.fitNonce++;
  }

  toggleTheme() {
    this.theme = this.theme === 'light' ? 'dark' : 'light';
  }

  /** Load persisted state from localStorage (browser only). Runs in the constructor. */
  restore() {
    if (typeof localStorage === 'undefined') {
      this.restored = true;
      return;
    }
    const t = localStorage.getItem(STORAGE_TEXT);
    if (t !== null) this.text = t;
    const title = localStorage.getItem(STORAGE_TITLE);
    if (title !== null) this.title = title;
    this.history = readHistory(localStorage.getItem(STORAGE_HISTORY));
    const theme = localStorage.getItem(STORAGE_THEME);
    if (theme === 'light' || theme === 'dark') this.theme = theme;
    try {
      const last = JSON.parse(localStorage.getItem(STORAGE_IMPORT) ?? 'null') as LastImport | null;
      if (typeof last?.before?.text === 'string' && Array.isArray(last.report?.unsupported)) this.lastImport = last;
    } catch {
      /* ignore a damaged entry */
    }
    this.folded = this.startFolded();
    try {
      const p = JSON.parse(localStorage.getItem(STORAGE_PANELS) ?? 'null') as Record<string, unknown> | null;
      if (typeof p?.side === 'boolean') this.sideOpen = p.side;
      if (typeof p?.bottom === 'boolean') this.bottomOpen = p.bottom;
      if (typeof p?.width === 'number' && p.width >= 20 && p.width <= 75) this.sideWidth = p.width;
    } catch {
      /* ignore a damaged entry */
    }
    const rawProfiles = localStorage.getItem(STORAGE_AI_PROFILES);
    if (rawProfiles) {
      try {
        const arr = JSON.parse(rawProfiles) as unknown;
        if (Array.isArray(arr)) this.aiProfiles = arr as ModelProfile[];
      } catch {
        /* ignore malformed profiles */
      }
    }
    const active = localStorage.getItem(STORAGE_AI_ACTIVE);
    if (active && this.aiProfiles.some((p) => p.id === active)) this.aiActiveId = active;
    // Migrate the old single Anthropic key/model into a profile.
    if (this.aiProfiles.length === 0) {
      const legacyKey = localStorage.getItem(STORAGE_AI_KEY);
      if (legacyKey) {
        const legacyModel = localStorage.getItem(STORAGE_AI_MODEL) || DEFAULT_MODEL;
        const p = makeProfile({ name: 'Anthropic', format: 'anthropic', model: legacyModel, key: legacyKey });
        this.aiProfiles = [p];
        this.aiActiveId = p.id;
        localStorage.removeItem(STORAGE_AI_KEY);
        localStorage.removeItem(STORAGE_AI_MODEL);
      }
    }
    this.restored = true;
  }

  /** Persist current state. Call from an effect. No-op until restore has run. */
  persist() {
    if (!this.restored || typeof localStorage === 'undefined') return;
    // Small things first, so a design that is too big does not stop them from being saved.
    localStorage.setItem(STORAGE_THEME, this.theme);
    localStorage.setItem(
      STORAGE_PANELS,
      JSON.stringify({ side: this.sideOpen, width: this.sideWidth, bottom: this.bottomOpen })
    );
    localStorage.setItem(STORAGE_AI_PROFILES, JSON.stringify(this.aiProfiles));
    if (this.aiActiveId) localStorage.setItem(STORAGE_AI_ACTIVE, this.aiActiveId);
    else localStorage.removeItem(STORAGE_AI_ACTIVE);
    const { text, title } = this;
    const save = () => {
      localStorage.setItem(STORAGE_TEXT, text);
      localStorage.setItem(STORAGE_TITLE, title);
    };
    try {
      try {
        save();
      } catch {
        localStorage.removeItem(STORAGE_HISTORY); // the design itself matters more than its old versions
        save();
      }
      this.saved = true;
    } catch {
      this.saved = false; // the browser's storage is full
    }
  }
}

export const app = new AppState();
