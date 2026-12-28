export type Severity = 'high' | 'medium' | 'low';

/** A safe, undoable text fix for a finding. */
export interface Fix {
  label: string;
  /** Pure transform of the whole design text. */
  apply: (text: string) => string;
}

/** One security-check result. */
export interface Finding {
  id: string; // e.g. 'MFA-1'
  severity: Severity;
  message: string; // short bold title
  reason: string; // one-sentence explanation
  line: number; // source line to jump to
  nodeId?: string; // the diagram box this is about, if any
  shortLabel?: string; // compact tag for the diagram, e.g. "no MFA"
  fix?: Fix;
}

export const SEVERITY_WORD: Record<Severity, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low'
};

export const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
