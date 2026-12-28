import { parse } from '../lang';
import { DEFAULT_EXAMPLE, type Example } from '../examples';
import { runChecks, countBySeverity } from '../checks/rules';
import type { Fix } from '../checks/types';
import { artifactsFor } from '../generate';

const STORAGE_TEXT = 'csd.text';
const STORAGE_TITLE = 'csd.title';
const STORAGE_THEME = 'csd.theme';

type Theme = 'light' | 'dark';

/** The whole app's reactive state. The text is the only saved design state. */
class AppState {
  text = $state(DEFAULT_EXAMPLE.text);
  title = $state(DEFAULT_EXAMPLE.title);
  theme = $state<Theme>('light');

  /** The person whose reach is highlighted in the diagram (signature feature). */
  selectedPerson = $state<string | null>(null);
  /** The editor line a diagram box maps to (1-based), for box→editor selection. */
  activeLine = $state<number | null>(null);
  /** Bumped on structural changes (example load / target switch) to refit the diagram. */
  fitNonce = $state(0);

  private restored = false;

  constructor() {
    // Restore before any autosave effect can run, so a reload keeps the design.
    this.restore();
  }

  /** Re-parsed whenever the text changes. */
  parsed = $derived(parse(this.text));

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
  get artifacts() {
    if (this.hasErrors) return null;
    return artifactsFor(this.design, this.title);
  }

  /** Apply a finding's fix to the text (undoable via the editor's own history). */
  applyFix(fix: Fix) {
    this.text = fix.apply(this.text);
  }

  setText(t: string) {
    this.text = t;
  }

  loadExample(ex: Example) {
    this.text = ex.text;
    this.title = ex.title;
    this.selectedPerson = null;
    this.fitNonce++;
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
    const theme = localStorage.getItem(STORAGE_THEME);
    if (theme === 'light' || theme === 'dark') this.theme = theme;
    this.restored = true;
  }

  /** Persist current state. Call from an effect. No-op until restore has run. */
  persist() {
    if (!this.restored || typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_TEXT, this.text);
    localStorage.setItem(STORAGE_TITLE, this.title);
    localStorage.setItem(STORAGE_THEME, this.theme);
  }
}

export const app = new AppState();
