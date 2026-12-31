import { COMMENT_PREFIX, RESERVED_WORDS } from './config';
import {
  checkAzureId,
  checkFolderPath,
  checkName,
  checkUserName,
  looksLikeFolderPath
} from './chars';
import {
  type Access,
  type AccessRight,
  type AdminRole,
  type Budget,
  type ControlId,
  type CriticalMark,
  type Design,
  type EmergencyAccount,
  type Grant,
  type Group,
  type LockLevel,
  type MfaRule,
  type Ou,
  type OuRule,
  type OuRuleKind,
  type Person,
  type PolicyGuardrail,
  type Resource,
  type ResourceKind,
  type RightId,
  type SourceRef,
  type Target,
  emptyDesign,
  memberLine
} from './design';
import { rightDef, rightsFor } from './rights';
import { type ParseError, didYouMean } from './errors';

/** Result of parsing: a best-effort design plus every error found. */
export interface ParseResult {
  design: Design;
  errors: ParseError[];
}

interface Word {
  text: string;
  col: number; // 1-based
}

const ACCESS_WORDS: Record<string, Access> = { read: 'read', edit: 'edit', own: 'own' };
const RESERVED = new Set<string>(RESERVED_WORDS);

function splitWords(line: string): Word[] {
  const out: Word[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ text: m[0], col: m.index + 1 });
  return out;
}

function stripComment(line: string): string {
  const i = line.indexOf(COMMENT_PREFIX);
  return i === -1 ? line : line.slice(0, i);
}

function firstKeywordIndex(words: Word[], kw: string): number {
  return words.findIndex((w) => w.text.toLowerCase() === kw);
}

function joinWords(words: Word[]): string {
  return words.map((w) => w.text).join(' ');
}

interface PendingGrant {
  group: string;
  groupCol: number;
  access: Access;
  resource: string;
  resourceCol: number;
  source: SourceRef;
}
interface PendingAdmin {
  group: string;
  groupCol: number;
  role: string;
  scope?: string;
  justInTime: boolean;
  source: SourceRef;
}
interface PendingMfa {
  subject: string;
  subjectCol: number;
  except: string[];
  source: SourceRef;
}
interface PendingOuRule {
  ou: string;
  ouCol: number;
  kind: OuRuleKind;
  minutes?: number;
  source: SourceRef;
}
interface PendingAssign {
  left: string;
  leftCol: number;
  right: string;
  rightCol: number;
  source: SourceRef;
}
type PendingPw =
  | { kind: 'len'; value: number; source: SourceRef }
  | { kind: 'lock'; value: number; source: SourceRef }
  | { kind: 'hist'; value: number; source: SourceRef };
interface PendingResCtrl {
  resource: string;
  resourceCol: number;
  field: 'public' | 'secure';
  value: boolean;
  source: SourceRef;
}
interface PendingProtected {
  group: string;
  groupCol: number;
  source: SourceRef;
}
interface PendingBudget {
  resource: string;
  resourceCol: number;
  budget: Omit<Budget, 'source'>;
  source: SourceRef;
}
interface PendingLock {
  resource: string;
  resourceCol: number;
  level: LockLevel;
  source: SourceRef;
}
interface PendingTags {
  resource: string;
  resourceCol: number;
  tags: Record<string, string>;
  source: SourceRef;
}
interface PendingRight {
  id: RightId;
  subject: string;
  subjectCol: number;
  object: string;
  onGroups?: boolean;
  source: SourceRef;
}
interface PendingMemberOf {
  from: string;
  fromCol: number;
  object: string;
  objectCol: number;
  source: SourceRef;
}
interface PendingPlace {
  names: { text: string; col: number }[];
  unit: string | null; // null = "are in no unit"
  source: SourceRef;
}
interface PendingCritical {
  name: string;
  nameCol: number;
  source: SourceRef;
}

/** Whole-line tenant/forest controls. Keys are normalised (lowercase, single-spaced). */
const CONTROL_PHRASES: Record<string, { id: ControlId; azureOnly: boolean }> = {
  'block legacy sign-in': { id: 'block-legacy', azureOnly: true },
  'block legacy signin': { id: 'block-legacy', azureOnly: true },
  'block legacy authentication': { id: 'block-legacy', azureOnly: true },
  'require compliant devices': { id: 'require-compliant-devices', azureOnly: true },
  'require device compliance': { id: 'require-compliant-devices', azureOnly: true },
  'use just-in-time admin': { id: 'jit-admin', azureOnly: true },
  'use just in time admin': { id: 'jit-admin', azureOnly: true },
  'use pim': { id: 'jit-admin', azureOnly: true },
  'turn on audit logging': { id: 'audit-logging', azureOnly: false },
  'enable audit logging': { id: 'audit-logging', azureOnly: false }
};
/** The import marker: unwritten settings are unknown, so checks do not call them missing. */
const IMPORTED_PHRASE = 'this setup was imported';
const RES_CTRL_VERBS = new Set(['allows', 'blocks', 'requires']);

/**
 * The result for the latest text. The editor colours, underlines and draws the
 * same text on every key press, so this saves two of three passes. Treat the
 * result as read-only.
 */
let latest: { text: string; result: ParseResult } | undefined;
export function parseShared(text: string): ParseResult {
  if (latest?.text !== text) latest = { text, result: parse(text) };
  return latest.result;
}

export function parse(text: string): ParseResult {
  const errors: ParseError[] = [];
  const rawLines = text.split(/\r?\n/);

  // --- Pre-scan: the target is set only by the first statement line. ---
  let target: Target = 'azure';
  let domain: string | undefined;
  let targetLineIndex = -1;
  for (let i = 0; i < rawLines.length; i++) {
    const stripped = stripComment(rawLines[i]!).trim();
    if (stripped === '') continue;
    const first = splitWords(stripped)[0]!.text.toLowerCase();
    if (first === 'azure' || first === 'on-premises') {
      targetLineIndex = i;
      const words = splitWords(stripped);
      target = first === 'azure' ? 'azure' : 'onprem';
      const raw = rawLines[i]!;
      if (words.length > 2) {
        errors.push({
          line: i + 1,
          col: words[2]!.col,
          message: 'The first line sets the target and one domain, nothing more.',
          suggestion: 'For example: Azure contoso.com'
        });
      } else if (words.length === 2) {
        const d = words[1]!.text;
        if (!/^[A-Za-z0-9.-]+$/.test(d) || !d.includes('.')) {
          errors.push({
            line: i + 1,
            col: words[1]!.col,
            message: `"${d}" does not look like a domain.`,
            suggestion: 'For example: Azure contoso.com'
          });
        } else {
          domain = d;
        }
      }
      void raw;
    }
    break; // only the first statement line can be a target line
  }

  const groups = new Map<string, Group>();
  const memberKeys = new Map<string, Set<string>>(); // who is already listed, so big groups stay fast
  const persons = new Map<string, Person>();
  const personOrder: string[] = [];
  const ous = new Map<string, Ou>();
  const resources = new Map<string, Resource>();

  const pendingGrants: PendingGrant[] = [];
  const pendingAdmins: PendingAdmin[] = [];
  const pendingMfa: PendingMfa[] = [];
  const pendingOuRules: PendingOuRule[] = [];
  const pendingAssigns: PendingAssign[] = [];
  const pendingPw: PendingPw[] = [];
  const pendingResCtrl: PendingResCtrl[] = [];
  const pendingProtected: PendingProtected[] = [];
  const pendingBudgets: PendingBudget[] = [];
  const pendingLocks: PendingLock[] = [];
  const pendingTags: PendingTags[] = [];
  const pendingRights: PendingRight[] = [];
  const pendingMemberOf: PendingMemberOf[] = [];
  const pendingCritical: PendingCritical[] = [];
  const pendingPlaces: PendingPlace[] = [];
  let imported: SourceRef | undefined;

  // Output accumulators for the resolved design.
  const grantsOut: Grant[] = [];
  const adminOut: AdminRole[] = [];
  const mfaOut: MfaRule[] = [];
  const ouRulesOut: OuRule[] = [];
  const controls: Partial<Record<ControlId, SourceRef>> = {};
  const emergencyAccounts: EmergencyAccount[] = [];
  const policiesOut: PolicyGuardrail[] = [];
  const rightsOut: AccessRight[] = [];
  const criticalOut: CriticalMark[] = [];

  const srcOf = (line: number, col: number): SourceRef => ({ line, col, raw: rawLines[line - 1]! });

  /** Remember another line about an item, so the editor can show every line behind a box. */
  const alsoAt = (item: { source: SourceRef; also?: SourceRef[] }, src: SourceRef) => {
    if (src.line !== item.source.line) (item.also ??= []).push(src);
  };

  /** Validate a name extracted from the text (reserved words + character rules). */
  function validName(name: string, line: number, col: number, label: string): boolean {
    if (name.trim() === '') {
      errors.push({ line, col, message: `This line is missing ${label}.` });
      return false;
    }
    for (const w of name.split(' ')) {
      if (RESERVED.has(w.toLowerCase())) {
        errors.push({
          line,
          col,
          message: `A ${label} cannot contain the word "${w}".`,
          suggestion: 'The words can, act, must, in, is, on, at and except are reserved.'
        });
        return false;
      }
    }
    const r = checkName(name);
    if (!r.ok) {
      errors.push({ line, col, message: `The ${label} "${name}" ${r.reason}.` });
      return false;
    }
    return true;
  }

  function validUser(name: string, line: number, col: number): boolean {
    const r = checkUserName(name);
    if (!r.ok) {
      errors.push({ line, col, message: `The name "${name}" ${r.reason}.` });
      return false;
    }
    return true;
  }

  function registerPerson(token: string, line: number, col: number): string | undefined {
    if (!validUser(token, line, col)) return undefined;
    const key = token.toLowerCase();
    let p = persons.get(key);
    if (!p) {
      p = { name: token, source: srcOf(line, col) };
      persons.set(key, p);
      personOrder.push(key);
    }
    return p.name;
  }

  function registerOu(name: string, line: number, col: number): string | undefined {
    if (!validName(name, line, col, 'OU name')) return undefined;
    const key = name.toLowerCase();
    let o = ous.get(key);
    if (!o) {
      o = { name, holdsPeople: false, source: srcOf(line, col) };
      ous.set(key, o);
    }
    return o.name;
  }

  // --- Pass 1: classify every line, register groups/people/OUs, stash the rest. ---
  for (let i = 0; i < rawLines.length; i++) {
    if (i === targetLineIndex) continue;
    const line = i + 1;
    const stripped = stripComment(rawLines[i]!);
    if (stripped.trim() === '') continue;
    const words = splitWords(stripped);
    const first = words[0]!;
    const firstLower = first.text.toLowerCase();

    if (firstLower === 'azure' || firstLower === 'on-premises') {
      errors.push({
        line,
        col: first.col,
        message: 'The target can only be set on the first line.',
        suggestion: 'Move "' + first.text + '" to the top, or remove it.'
      });
      continue;
    }

    // Membership: "Group: a, b" or "Group in OU: a, b"
    const colonAt = stripped.indexOf(':');
    if (colonAt !== -1) {
      const leftRaw = stripped.slice(0, colonAt);
      const rightRaw = stripped.slice(colonAt + 1);
      const leftWords = splitWords(leftRaw);
      if (leftWords.length === 0) {
        errors.push({ line, col: 1, message: 'This line is missing a group name before the colon.' });
        continue;
      }
      // "Group in OU"
      let groupName: string;
      let ouName: string | undefined;
      const inIdx = firstKeywordIndex(leftWords, 'in');
      if (inIdx !== -1) {
        groupName = joinWords(leftWords.slice(0, inIdx));
        ouName = joinWords(leftWords.slice(inIdx + 1));
      } else {
        groupName = joinWords(leftWords);
      }
      const gCol = leftWords[0]!.col;
      if (!validName(groupName, line, gCol, 'group name')) continue;
      let resolvedOu: string | undefined;
      if (ouName !== undefined) {
        // On-premises this is an organisational unit; on Azure it is an
        // administrative unit. Either way we register it as a unit.
        resolvedOu = registerOu(ouName, line, leftWords[inIdx + 1]?.col ?? gCol);
      }
      const key = groupName.toLowerCase();
      let g = groups.get(key);
      if (!g) {
        g = { name: groupName, members: [], source: srcOf(line, gCol) };
        groups.set(key, g);
      } else {
        alsoAt(g, srcOf(line, gCol));
      }
      if (resolvedOu && !g.ou) {
        g.ou = resolvedOu;
        g.ouLine = line;
      }

      // members: comma-separated person tokens
      let offset = colonAt + 1;
      for (const chunk of rightRaw.split(',')) {
        const token = chunk.trim();
        const startCol = offset + (chunk.length - chunk.trimStart().length) + 1;
        offset += chunk.length + 1; // +1 for the comma
        if (token === '') continue;
        if (token.includes(' ')) {
          errors.push({
            line,
            col: startCol,
            message: `A person's name cannot contain a space ("${token}").`,
            suggestion: 'Separate people with commas: sara, tom'
          });
          continue;
        }
        const canonical = registerPerson(token, line, startCol);
        if (!canonical) continue;
        let known = memberKeys.get(key);
        if (!known) memberKeys.set(key, (known = new Set()));
        if (known.has(canonical.toLowerCase())) continue;
        known.add(canonical.toLowerCase());
        g.members.push(canonical);
        if (line !== g.source.line) (g.memberAt ??= Object.create(null) as Record<string, number>)[canonical.toLowerCase()] = line;
      }
      continue;
    }

    // Whole-line tenant/forest control, e.g. "Block legacy sign-in".
    const norm = joinWords(words).toLowerCase();
    const ctrl = CONTROL_PHRASES[norm];
    if (ctrl) {
      if (ctrl.azureOnly && target !== 'azure') {
        errors.push({
          line,
          col: first.col,
          message: `"${joinWords(words)}" is an Entra ID (Azure) control; it has no on-premises equivalent here.`
        });
        continue;
      }
      if (!controls[ctrl.id]) controls[ctrl.id] = srcOf(line, first.col);
      continue;
    }

    if (norm === IMPORTED_PHRASE) {
      imported ??= srcOf(line, first.col);
      continue;
    }

    // Where people are: "sara is in Staff", "sara, tom are in Staff", "sara, tom are in no unit".
    const inAt = words.findIndex(
      (w, k) => k >= 1 && /^(is|are)$/i.test(w.text) && words[k + 1]?.text.toLowerCase() === 'in'
    );
    if (inAt !== -1) {
      const unit = joinWords(words.slice(inAt + 2));
      if (unit === '') {
        errors.push({ line, col: words[inAt]!.col, message: 'Write which unit after "in".', suggestion: 'For example: sara, tom are in Staff' });
        continue;
      }
      const names: PendingPlace['names'] = [];
      let offset = 0;
      for (const chunk of stripped.slice(0, words[inAt]!.col - 1).split(',')) {
        const col = offset + (chunk.length - chunk.trimStart().length) + 1;
        offset += chunk.length + 1;
        if (chunk.trim() !== '') names.push({ text: joinWords(splitWords(chunk)), col });
      }
      pendingPlaces.push({ names, unit: unit.toLowerCase() === 'no unit' ? null : unit, source: srcOf(line, first.col) });
      continue;
    }

    // Resource setting: "<storage> blocks public access" / "<storage> requires secure transfer".
    const verbIdx = words.findIndex((w) => RES_CTRL_VERBS.has(w.text.toLowerCase()));
    if (verbIdx >= 1) {
      const resource = joinWords(words.slice(0, verbIdx));
      const verb = words[verbIdx]!.text.toLowerCase();
      const predLower = joinWords(words.slice(verbIdx + 1)).toLowerCase();
      let field: 'public' | 'secure' | undefined;
      let value = false;
      if ((verb === 'allows' || verb === 'blocks') && predLower === 'public access') {
        field = 'public';
        value = verb === 'allows';
      } else if (verb === 'requires' && (predLower === 'secure transfer' || predLower === 'https')) {
        field = 'secure';
        value = true;
      }
      if (field === undefined) {
        errors.push({
          line,
          col: words[verbIdx]!.col,
          message: 'I do not recognise that resource setting.',
          suggestion: 'Try: finance-files blocks public access, or finance-files requires secure transfer'
        });
        continue;
      }
      pendingResCtrl.push({ resource, resourceCol: first.col, field, value, source: srcOf(line, first.col) });
      continue;
    }

    // Azure Policy guardrail: "only allow resources in West Europe" / "only allow VM sizes Standard_B2s".
    if (firstLower === 'only' && words[1]?.text.toLowerCase() === 'allow') {
      if (target !== 'azure') {
        errors.push({ line, col: first.col, message: 'Azure Policy guardrails are Azure only.' });
        continue;
      }
      const rest = words.slice(2);
      const rl = rest.map((w) => w.text.toLowerCase());
      const splitList = (ws: Word[]) =>
        joinWords(ws)
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s !== '');
      if (rl[0] === 'vm' && rl[1] === 'sizes') {
        const sizes = splitList(rest.slice(2));
        if (!sizes.length) {
          errors.push({ line, col: first.col, message: 'List at least one VM size.', suggestion: 'For example: only allow VM sizes Standard_B2s, Standard_D2s_v5' });
          continue;
        }
        policiesOut.push({ kind: 'allowed-vm-sizes', sizes, source: srcOf(line, first.col) });
      } else if (rl.slice(0, 3).join(' ') === 'virtual machine sizes') {
        const sizes = splitList(rest.slice(3));
        if (!sizes.length) {
          errors.push({ line, col: first.col, message: 'List at least one VM size.' });
          continue;
        }
        policiesOut.push({ kind: 'allowed-vm-sizes', sizes, source: srcOf(line, first.col) });
      } else {
        let locWords = rest;
        if (rl[0] === 'resources' && rl[1] === 'in') locWords = rest.slice(2);
        else if (rl[0] === 'resources') locWords = rest.slice(1);
        const locations = splitList(locWords);
        if (!locations.length) {
          errors.push({ line, col: first.col, message: 'Name at least one region.', suggestion: 'For example: only allow resources in West Europe, North Europe' });
          continue;
        }
        policiesOut.push({ kind: 'allowed-locations', locations, source: srcOf(line, first.col) });
      }
      continue;
    }

    // Azure Policy guardrail: "require an owner tag" / "require a tag named owner".
    if (firstLower === 'require') {
      if (target !== 'azure') {
        errors.push({ line, col: first.col, message: 'Azure Policy guardrails are Azure only.' });
        continue;
      }
      let t = words.slice(1);
      let tl = t.map((w) => w.text.toLowerCase());
      if (tl[0] === 'a' || tl[0] === 'an') {
        t = t.slice(1);
        tl = tl.slice(1);
      }
      let tag: string | undefined;
      if (tl.length >= 2 && tl[tl.length - 1] === 'tag') {
        tag = joinWords(t.slice(0, -1));
      } else if (tl[0] === 'tag') {
        let r = t.slice(1);
        if (r[0]?.text.toLowerCase() === 'named') r = r.slice(1);
        tag = joinWords(r);
      }
      if (tag === undefined || tag.trim() === '') {
        errors.push({
          line,
          col: first.col,
          message: 'Write which tag to require.',
          suggestion: 'For example: require an owner tag'
        });
        continue;
      }
      if (!/^[A-Za-z0-9._-]+$/.test(tag)) {
        errors.push({ line, col: first.col, message: `"${tag}" is not a valid tag name; use one word of letters, digits, dot, hyphen or underscore.` });
        continue;
      }
      policiesOut.push({ kind: 'require-tag', tag, source: srcOf(line, first.col) });
      continue;
    }

    // Lock a resource: "lock prod-rg" / "lock prod-rg from deletion" / "lock prod-rg read-only".
    if (firstLower === 'lock') {
      let rest = words.slice(1);
      let level: LockLevel = 'delete';
      const tail = rest.map((w) => w.text.toLowerCase());
      const endsWith = (...kw: string[]) =>
        tail.length >= kw.length && tail.slice(-kw.length).join(' ') === kw.join(' ');
      if (endsWith('read-only') || endsWith('readonly')) {
        level = 'readonly';
        rest = rest.slice(0, -1);
      } else if (endsWith('read', 'only') || endsWith('from', 'changes')) {
        level = 'readonly';
        rest = rest.slice(0, -2);
      } else if (endsWith('from', 'all', 'changes')) {
        level = 'readonly';
        rest = rest.slice(0, -3);
      } else if (endsWith('from', 'deletion') || endsWith('from', 'deletes')) {
        rest = rest.slice(0, -2);
      } else if (endsWith('from', 'being', 'deleted')) {
        rest = rest.slice(0, -3);
      }
      const resource = joinWords(rest);
      if (resource.trim() === '') {
        errors.push({
          line,
          col: first.col,
          message: 'Write "lock" followed by a resource.',
          suggestion: 'For example: lock prod-rg from deletion'
        });
        continue;
      }
      pendingLocks.push({ resource, resourceCol: rest[0]!.col, level, source: srcOf(line, first.col) });
      continue;
    }

    // Tag a resource: "tag prod-rg owner=Engineering, cost-center=CC1234" (an optional "with").
    if (firstLower === 'tag') {
      let rest = words.slice(1);
      const eqIdx = rest.findIndex((w) => w.text.includes('='));
      if (eqIdx < 1) {
        errors.push({
          line,
          col: first.col,
          message: 'Write "tag <resource> name=value, ...".',
          suggestion: 'For example: tag prod-rg owner=Engineering, cost-center=CC1234'
        });
        continue;
      }
      let resWords = rest.slice(0, eqIdx);
      if (resWords[resWords.length - 1]!.text.toLowerCase() === 'with') resWords = resWords.slice(0, -1);
      const resource = joinWords(resWords);
      if (resource.trim() === '') {
        errors.push({ line, col: first.col, message: 'This line is missing a resource to tag.' });
        continue;
      }
      const pairText = joinWords(rest.slice(eqIdx));
      const tags: Record<string, string> = {};
      let bad = false;
      for (const pair of pairText.split(',')) {
        const t = pair.trim();
        if (t === '') continue;
        const eq = t.indexOf('=');
        const key = t.slice(0, eq).trim();
        const value = t.slice(eq + 1).trim();
        if (eq === -1 || key === '' || value === '' || !/^[A-Za-z0-9._-]+$/.test(key) || !/^[A-Za-z0-9._-]+$/.test(value)) {
          errors.push({
            line,
            col: rest[eqIdx]!.col,
            message: `"${t}" is not a valid tag; use name=value with letters, digits, dot, hyphen or underscore.`,
            suggestion: 'For example: owner=Engineering'
          });
          bad = true;
          break;
        }
        tags[key] = value;
      }
      if (bad) continue;
      pendingTags.push({ resource, resourceCol: resWords[0]!.col, tags, source: srcOf(line, first.col) });
      continue;
    }

    // Budget: "<resource> has a monthly budget of $5000[, alert [email] at 80%]".
    const hasIdx = firstKeywordIndex(words, 'has');
    if (hasIdx >= 1) {
      const resource = joinWords(words.slice(0, hasIdx));
      const pred = joinWords(words.slice(hasIdx + 1));
      const m = pred.match(
        /^an?\s+(?:(monthly|quarterly|yearly|annual|annually)\s+)?budget\s+of\s+\$?([\d,]+(?:\.\d+)?)(?:\s*,\s*alert(?:\s+(\S+@\S+))?\s+at\s+(\d+)\s*%)?$/i
      );
      if (!m) {
        errors.push({
          line,
          col: words[hasIdx]!.col,
          message: 'I do not recognise that budget.',
          suggestion: 'Try: prod-rg has a monthly budget of $5000, alert finance@contoso.com at 80%'
        });
        continue;
      }
      const periodWord = (m[1] ?? 'monthly').toLowerCase();
      const period: Budget['period'] =
        periodWord === 'quarterly'
          ? 'quarterly'
          : periodWord === 'yearly' || periodWord === 'annual' || periodWord === 'annually'
            ? 'annually'
            : 'monthly';
      const amount = Number(m[2]!.replace(/,/g, ''));
      const alertEmail = m[3];
      const alertThreshold = m[4] !== undefined ? Number(m[4]) : 80;
      if (!(amount > 0)) {
        errors.push({ line, col: words[hasIdx]!.col, message: 'A budget amount must be greater than zero.' });
        continue;
      }
      if (alertThreshold < 1 || alertThreshold > 1000) {
        errors.push({ line, col: words[hasIdx]!.col, message: 'A budget alert threshold must be a percentage between 1 and 1000.' });
        continue;
      }
      pendingBudgets.push({
        resource,
        resourceCol: first.col,
        budget: { amount, period, alertThreshold, ...(alertEmail !== undefined ? { alertEmail } : {}) },
        source: srcOf(line, first.col)
      });
      continue;
    }

    // Keyword dispatch
    const canIdx = firstKeywordIndex(words, 'can');
    const actIdx = firstKeywordIndex(words, 'act');
    const mustIdx = firstKeywordIndex(words, 'must');
    const isIdx = firstKeywordIndex(words, 'is');

    if (canIdx !== -1) {
      const subject = joinWords(words.slice(0, canIdx));
      if (subject.trim() === '') {
        errors.push({ line, col: first.col, message: 'This line is missing who the right is for before "can".' });
        continue;
      }
      const predicate = joinWords(words.slice(canIdx)); // e.g. "can add members to Sales"

      // Wrong combination: password rights are reset on a unit's people, never on a group.
      const ofGroup = predicate.match(/^can reset passwords of\s+(.+)$/i);
      if (ofGroup) {
        errors.push({
          line,
          col: first.col,
          message: 'Passwords are reset on the people in a unit, not on a group.',
          suggestion: `Try: ${subject} can reset passwords in <the unit those people are in>`
        });
        continue;
      }

      // Catalogue rights. "own" is left to the grant path below so that
      // "can own <resource>" still means a resource grant.
      let matchedRight = false;
      for (const def of rightsFor(target)) {
        if (def.id === 'owns' || def.id === 'az-owns') continue;
        const m = def.match(predicate);
        if (m) {
          pendingRights.push({
            id: def.id,
            subject,
            subjectCol: first.col,
            object: m.object,
            ...(m.onGroups ? { onGroups: true } : {}),
            source: srcOf(line, first.col)
          });
          matchedRight = true;
          break;
        }
      }
      if (matchedRight) continue;

      // Resource grant: "can read / edit / own <resource>".
      const accWord = words[canIdx + 1];
      if (!accWord || !(accWord.text.toLowerCase() in ACCESS_WORDS)) {
        errors.push({
          line,
          col: accWord ? accWord.col : first.col,
          message: 'After "can" write read, edit or own — or a right such as "can own", "can manage" or "can reset passwords in".',
          suggestion: 'For example: ' + subject + ' can read finance-files'
        });
        continue;
      }
      const access = ACCESS_WORDS[accWord.text.toLowerCase()]!;
      const resWords = words.slice(canIdx + 2);
      const resource = joinWords(resWords);
      if (resource.trim() === '') {
        errors.push({ line, col: accWord.col, message: 'This line is missing what the group can reach.' });
        continue;
      }
      pendingGrants.push({
        group: subject,
        groupCol: first.col,
        access,
        resource,
        resourceCol: resWords[0]!.col,
        source: srcOf(line, first.col)
      });
      continue;
    }

    if (actIdx !== -1) {
      const group = joinWords(words.slice(0, actIdx));
      const asWord = words[actIdx + 1];
      if (!asWord || asWord.text.toLowerCase() !== 'as') {
        errors.push({
          line,
          col: asWord ? asWord.col : first.col,
          message: 'Write "act as" followed by a role.',
          suggestion: 'For example: Admins act as User Administrator'
        });
        continue;
      }
      let rest = words.slice(actIdx + 2);
      // Strip a trailing "just in time" / "just-in-time" (PIM eligibility).
      let justInTime = false;
      const rl = rest.map((w) => w.text.toLowerCase());
      if (rest.length >= 1 && rl[rl.length - 1] === 'just-in-time') {
        justInTime = true;
        rest = rest.slice(0, -1);
      } else if (rest.length >= 3 && rl.slice(-3).join(' ') === 'just in time') {
        justInTime = true;
        rest = rest.slice(0, -3);
      }
      const onIdx = firstKeywordIndex(rest, 'on');
      let role: string;
      let scope: string | undefined;
      if (onIdx !== -1) {
        role = joinWords(rest.slice(0, onIdx));
        scope = joinWords(rest.slice(onIdx + 1));
      } else {
        role = joinWords(rest);
      }
      if (role.trim() === '') {
        errors.push({ line, col: asWord.col, message: 'This line is missing a role after "as".' });
        continue;
      }
      pendingAdmins.push({ group, groupCol: first.col, role, scope, justInTime, source: srcOf(line, first.col) });
      continue;
    }

    if (mustIdx !== -1) {
      const subject = joinWords(words.slice(0, mustIdx));
      const subjectCol = first.col;
      const pred = words.slice(mustIdx + 1);
      const predLower = joinWords(pred).toLowerCase();
      if (subject.trim() === '') {
        errors.push({ line, col: first.col, message: 'This line is missing what the rule is about before "must".' });
        continue;
      }

      // MFA: "<subject> must use MFA [except a, b]"
      if (pred[0]?.text.toLowerCase() === 'use' && pred[1]?.text.toLowerCase() === 'mfa') {
        let except: string[] = [];
        if (pred[2]) {
          if (pred[2].text.toLowerCase() === 'except') {
            const exceptRaw = joinWords(pred.slice(3));
            except = exceptRaw
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s !== '');
            for (const acc of except) {
              if (acc.includes(' ')) {
                errors.push({
                  line,
                  col: pred[3]?.col ?? subjectCol,
                  message: `An account name cannot contain a space ("${acc}").`
                });
              }
            }
          } else {
            errors.push({
              line,
              col: pred[2].col,
              message: 'After "must use MFA" the only extra allowed is "except".',
              suggestion: 'For example: Admins must use MFA except break-glass'
            });
            continue;
          }
        }
        pendingMfa.push({ subject, subjectCol, except, source: srcOf(line, subjectCol) });
        continue;
      }

      // Password rules: subject is "Passwords"
      if (subject.toLowerCase() === 'passwords') {
        let m: RegExpMatchArray | null;
        if ((m = predLower.match(/^have (\d+) characters?$/))) {
          pendingPw.push({ kind: 'len', value: Number(m[1]), source: srcOf(line, subjectCol) });
        } else if ((m = predLower.match(/^lock after (\d+) tries$/))) {
          pendingPw.push({ kind: 'lock', value: Number(m[1]), source: srcOf(line, subjectCol) });
        } else if ((m = predLower.match(/^differ from the last (\d+)$/))) {
          pendingPw.push({ kind: 'hist', value: Number(m[1]), source: srcOf(line, subjectCol) });
        } else {
          errors.push({
            line,
            col: pred[0]?.col ?? subjectCol,
            message: 'That is not a password rule I know.',
            suggestion:
              'Try: Passwords must have 14 characters / lock after 10 tries / differ from the last 24'
          });
        }
        continue;
      }

      // Protected Users group (on-premises credential hardening).
      if (predLower === 'be protected users' || predLower === 'be a protected user' || predLower === 'use protected users') {
        pendingProtected.push({ group: subject, groupCol: subjectCol, source: srcOf(line, subjectCol) });
        continue;
      }

      // OU rules
      let m: RegExpMatchArray | null;
      let kind: OuRuleKind | undefined;
      let minutes: number | undefined;
      if ((m = predLower.match(/^lock screen after (\d+) minutes?$/))) {
        kind = 'lock-screen';
        minutes = Number(m[1]);
      } else if (predLower === 'block usb') {
        kind = 'block-usb';
      } else if (predLower === 'turn off llmnr') {
        kind = 'disable-llmnr';
      } else if (predLower === 'log powershell') {
        kind = 'log-powershell';
      } else if (predLower === 'require smb signing' || predLower === 'sign smb') {
        kind = 'require-smb-signing';
      } else if (predLower === 'use laps') {
        kind = 'use-laps';
      } else if (predLower === 'restrict ntlm' || predLower === 'block ntlm' || predLower === 'disable ntlm') {
        kind = 'restrict-ntlm';
      } else if (predLower === 'disable smbv1' || predLower === 'block smbv1' || predLower === 'remove smbv1') {
        kind = 'disable-smb1';
      }
      if (kind === undefined) {
        errors.push({
          line,
          col: pred[0]?.col ?? subjectCol,
          message: 'That is not a rule I know.',
          suggestion:
            'Try: <OU> must lock screen after 10 minutes / block USB / turn off LLMNR / log PowerShell / require SMB signing / use LAPS / restrict NTLM / disable SMBv1'
        });
        continue;
      }
      pendingOuRules.push({ ou: subject, ouCol: subjectCol, kind, ...(minutes !== undefined ? { minutes } : {}), source: srcOf(line, subjectCol) });
      continue;
    }

    if (isIdx !== -1) {
      const left = joinWords(words.slice(0, isIdx));
      const rightWords = words.slice(isIdx + 1);
      const right = joinWords(rightWords);

      // "X is a member of Y" — group nesting (handled before the general "is").
      const rl = rightWords.map((w) => w.text.toLowerCase());
      let moStart = -1;
      if (rl[0] === 'a' && rl[1] === 'member' && rl[2] === 'of') moStart = 3;
      else if (rl[0] === 'member' && rl[1] === 'of') moStart = 2;
      if (left.trim() !== '' && moStart !== -1) {
        const object = joinWords(rightWords.slice(moStart));
        if (object.trim() === '') {
          errors.push({
            line,
            col: first.col,
            message: 'Write which group after "is a member of".',
            suggestion: 'For example: Helpdesk is a member of IT'
          });
          continue;
        }
        pendingMemberOf.push({
          from: left,
          fromCol: first.col,
          object,
          objectCol: rightWords[moStart]?.col ?? first.col,
          source: srcOf(line, first.col)
        });
        continue;
      }

      // "X is critical" — mark a high-value target.
      if (left.trim() !== '' && rl.length === 1 && rl[0] === 'critical') {
        pendingCritical.push({ name: left, nameCol: first.col, source: srcOf(line, first.col) });
        continue;
      }

      if (left.trim() === '' || right.trim() === '') {
        errors.push({
          line,
          col: first.col,
          message: 'Write "<name> is ..." with something on both sides.',
          suggestion: 'For example: finance-files is storage'
        });
        continue;
      }
      pendingAssigns.push({
        left,
        leftCol: first.col,
        right,
        rightCol: rightWords[0]!.col,
        source: srcOf(line, first.col)
      });
      continue;
    }

    // No pattern matched.
    errors.push({
      line,
      col: first.col,
      message: 'I do not recognise this line.',
      suggestion:
        'Lines look like: "Finance: sara, tom", "Finance can read finance-files", "Admins act as User Administrator" or "Admins must use MFA".'
    });
  }

  // --- Pass 2-: people (or groups) placed in a unit by name. First, so the people exist for the rest. ---
  const placed = new Set<string>(); // people whose unit is written, so never worked out from their groups
  for (const pl of pendingPlaces) {
    const unit = pl.unit === null ? null : registerOu(pl.unit, pl.source.line, pl.source.col);
    if (unit === undefined) continue;
    for (const n of pl.names) {
      const key = n.text.toLowerCase();
      const grp = persons.has(key) ? undefined : groups.get(key);
      if (grp) {
        if (unit !== null && !grp.ou) {
          grp.ou = unit;
          grp.ouLine = pl.source.line;
        }
        alsoAt(grp, pl.source);
        continue;
      }
      if (n.text.includes(' ')) {
        errors.push({
          line: pl.source.line,
          col: n.col,
          message: `There is no group called ${n.text}, and a person's name cannot contain a space.`,
          suggestion: 'Separate people with commas: sara, tom are in Staff'
        });
        continue;
      }
      if (registerPerson(n.text, pl.source.line, n.col) === undefined) continue;
      const person = persons.get(key)!;
      if (placed.has(key) && person.ou !== (unit ?? undefined)) {
        errors.push({ line: pl.source.line, col: n.col, message: `${person.name} is already in ${person.ou ?? 'no unit'}.` });
        continue;
      }
      placed.add(key);
      person.placed = pl.source;
      person.ouLine = pl.source.line;
      alsoAt(person, pl.source);
      if (unit !== null) {
        person.ou = unit;
        ous.get(unit.toLowerCase())!.holdsPeople = true;
      }
    }
  }

  // --- Pass 2a: resolve "is" lines (emergency account, person full name, or resource). ---
  for (const a of pendingAssigns) {
    // "<name> is an emergency account" — an Entra break-glass account.
    if (/^an?\s+emergency(\s+access)?\s+account$/.test(a.right.trim().toLowerCase())) {
      if (target !== 'azure') {
        errors.push({
          line: a.source.line,
          col: a.rightCol,
          message: 'Emergency access (break-glass) accounts are an Entra ID (Azure) concept.'
        });
        continue;
      }
      if (validUser(a.left, a.source.line, a.leftCol)) {
        if (!emergencyAccounts.some((e) => e.name.toLowerCase() === a.left.toLowerCase())) {
          emergencyAccounts.push({ name: a.left, source: a.source });
        }
      }
      continue;
    }
    const key = a.left.toLowerCase();
    const person = persons.get(key);
    if (person) {
      // Left side is a person → the right side is their full name.
      if (validName(a.right, a.source.line, a.rightCol, 'full name')) {
        person.fullName = a.right;
        alsoAt(person, a.source);
      }
      continue;
    }
    // Otherwise it is a resource declaration; the right side must be a kind.
    const [kindPart, idPart] = splitAtKeyword(a.right, 'at');
    const kind = resourceKindFromText(kindPart);
    if (kind === undefined) {
      errors.push({
        line: a.source.line,
        col: a.rightCol,
        message: `"${a.left}" is not a known person, so this must declare a resource — but "${a.right}" is not a resource kind.`,
        suggestion: `Try: ${a.left} is storage, ${a.left} is a resource group, or ${a.left} is a subscription`
      });
      continue;
    }
    if (target !== 'azure') {
      errors.push({
        line: a.source.line,
        col: a.rightCol,
        message: 'Azure resources (storage, resource groups, subscriptions) are Azure only.',
        suggestion: 'On-premises, grant access to a folder path like \\\\fs01\\finance.'
      });
      continue;
    }
    if (!validName(a.left, a.source.line, a.leftCol, 'resource name')) continue;
    let azureId: string | undefined;
    if (idPart !== undefined) {
      const r = checkAzureId(idPart.trim());
      if (!r.ok) {
        errors.push({ line: a.source.line, col: a.rightCol, message: `The Azure ID ${r.reason}.` });
      } else {
        azureId = idPart.trim();
      }
    }
    const rKey = a.left.toLowerCase();
    if (!resources.has(rKey)) {
      resources.set(rKey, {
        name: a.left,
        kind,
        ...(azureId !== undefined ? { azureId } : {}),
        source: a.source
      });
    } else {
      alsoAt(resources.get(rKey)!, a.source);
    }
  }

  const groupNames = () => [...groups.values()].map((g) => g.name);
  const resourceNames = () => [...resources.values()].map((r) => r.name);

  const personNames = () => personOrder.map((k) => persons.get(k)!.name);

  // --- Pass 2b: grants (register folder resources on the fly). ---
  for (const g of pendingGrants) {
    if (!validName(g.group, g.source.line, g.groupCol, 'group name')) continue;
    const subjGroup = groups.get(g.group.toLowerCase());
    const subjPerson = persons.get(g.group.toLowerCase());
    if (!subjGroup && !subjPerson) {
      errors.push({
        line: g.source.line,
        col: g.groupCol,
        message: `There is no group called ${g.group}.`,
        suggestion: didYouMean(g.group, [...groupNames(), ...personNames()])
      });
      continue;
    }
    const subjName = subjGroup?.name ?? subjPerson!.name;

    // "can own <group>" is group ownership (Owns / AZOwns), not a resource grant.
    if (g.access === 'own' && !looksLikeFolderPath(g.resource)) {
      const ownedGroup = groups.get(g.resource.toLowerCase());
      if (ownedGroup) {
        if (target === 'azure' && subjGroup) {
          const example = ownedGroup.name;
          const who = subjGroup.members[0];
          errors.push({
            line: g.source.line,
            col: g.resourceCol,
            message: `On Azure only a person or an app can own a group, but ${subjName} is a group.`,
            suggestion: who
              ? `Name a person, e.g. ${who} can own ${example}.`
              : `Name a person, e.g. alice can own ${example}.`
          });
          continue;
        }
        rightsOut.push({
          id: target === 'azure' ? 'az-owns' : 'owns',
          from: subjName,
          to: ownedGroup.name,
          toKind: 'group',
          source: g.source
        });
        continue;
      }
      // not a group → fall through and try to resolve it as a resource
    }

    if (looksLikeFolderPath(g.resource)) {
      if (target !== 'onprem') {
        errors.push({
          line: g.source.line,
          col: g.resourceCol,
          message: 'Folder paths are on-premises only.'
        });
        continue;
      }
      const fr = checkFolderPath(g.resource);
      if (!fr.ok) {
        errors.push({ line: g.source.line, col: g.resourceCol, message: `The folder path ${fr.reason}.` });
        continue;
      }
      const rKey = g.resource.toLowerCase();
      if (!resources.has(rKey)) {
        resources.set(rKey, { name: g.resource, kind: 'folder', source: srcOf(g.source.line, g.resourceCol) });
      }
    } else {
      if (target !== 'azure') {
        errors.push({
          line: g.source.line,
          col: g.resourceCol,
          message: 'On-premises, grant access to a folder path like \\\\fs01\\finance.'
        });
        continue;
      }
      const res = resources.get(g.resource.toLowerCase());
      if (!res) {
        errors.push({
          line: g.source.line,
          col: g.resourceCol,
          message: `There is no resource called ${g.resource}.`,
          suggestion:
            didYouMean(g.resource, resourceNames()) ??
            `Declare it first, e.g. "${g.resource} is storage".`
        });
        continue;
      }
    }
    grantsOut.push({
      group: subjName,
      resource: resources.get(g.resource.toLowerCase())?.name ?? g.resource,
      access: g.access,
      source: g.source
    });
  }

  // --- Pass 2c: admin roles. ---
  for (const a of pendingAdmins) {
    if (!validName(a.group, a.source.line, a.groupCol, 'group name')) continue;
    const grp = groups.get(a.group.toLowerCase());
    const per = persons.get(a.group.toLowerCase());
    if (!grp && !per) {
      errors.push({
        line: a.source.line,
        col: a.groupCol,
        message: `There is no group called ${a.group}.`,
        suggestion: didYouMean(a.group, [...groupNames(), ...personNames()])
      });
      continue;
    }
    const subjName = grp?.name ?? per!.name;
    if (!validName(a.role, a.source.line, a.groupCol, 'role name')) continue;
    if (a.scope !== undefined) {
      if (target !== 'azure') {
        errors.push({
          line: a.source.line,
          col: a.groupCol,
          message: 'Scoping a role with "on" is Azure only.'
        });
        continue;
      }
      // A scope is either an Azure ID or a plain name.
      if (a.scope.startsWith('/subscriptions/')) {
        const r = checkAzureId(a.scope);
        if (!r.ok) {
          errors.push({ line: a.source.line, col: a.groupCol, message: `The scope ${r.reason}.` });
          continue;
        }
      } else if (!validName(a.scope, a.source.line, a.groupCol, 'scope')) {
        continue;
      }
    }
    adminOut.push({
      group: subjName,
      role: a.role,
      ...(a.scope !== undefined ? { scope: a.scope } : {}),
      ...(a.justInTime ? { justInTime: true } : {}),
      source: a.source
    });
  }

  // --- Pass 2k: catalogue access rights, group membership, and criticality. ---
  const resolveSubject = (name: string): string | undefined =>
    groups.get(name.toLowerCase())?.name ?? persons.get(name.toLowerCase())?.name;
  const allSubjectNames = () => [...groupNames(), ...personNames()];

  for (const mo of pendingMemberOf) {
    const from = resolveSubject(mo.from);
    if (!from) {
      errors.push({
        line: mo.source.line,
        col: mo.fromCol,
        message: `There is no group or person called ${mo.from}.`,
        suggestion: didYouMean(mo.from, allSubjectNames())
      });
      continue;
    }
    const grp = groups.get(mo.object.toLowerCase());
    if (!grp) {
      errors.push({
        line: mo.source.line,
        col: mo.objectCol,
        message: `You can be a member of a group, but there is no group called ${mo.object}.`,
        suggestion: didYouMean(mo.object, groupNames())
      });
      continue;
    }
    if (grp.name.toLowerCase() === from.toLowerCase()) {
      errors.push({ line: mo.source.line, col: mo.fromCol, message: `${from} cannot be a member of itself.` });
      continue;
    }
    // Azure: a group cannot be nested inside a group that holds an Entra admin role.
    if (target === 'azure' && groups.get(mo.from.toLowerCase())) {
      const role = adminOut.find((r) => r.group.toLowerCase() === grp.name.toLowerCase() && r.scope === undefined);
      if (role) {
        errors.push({
          line: mo.source.line,
          col: mo.fromCol,
          message: `Azure does not allow a group inside ${grp.name}, because ${grp.name} holds the ${role.role} role, and a role-assignable group may contain only people.`,
          suggestion: `Put the people of ${from} directly in ${grp.name} instead.`
        });
        continue;
      }
    }
    rightsOut.push({
      id: target === 'azure' ? 'az-member-of' : 'member-of',
      from,
      to: grp.name,
      toKind: 'group',
      source: mo.source
    });
  }

  for (const pr of pendingRights) {
    const from = resolveSubject(pr.subject);
    if (!from) {
      errors.push({
        line: pr.source.line,
        col: pr.subjectCol,
        message: `There is no group or person called ${pr.subject}.`,
        suggestion: didYouMean(pr.subject, allSubjectNames())
      });
      continue;
    }
    const def = rightDef(pr.id);
    if (pr.onGroups) {
      const unit = registerOu(pr.object, pr.source.line, pr.subjectCol);
      if (!unit) continue;
      rightsOut.push({ id: pr.id, from, to: unit, toKind: 'unit', onGroups: true, source: pr.source });
    } else if (def.toKind === 'group') {
      const grp = groups.get(pr.object.toLowerCase());
      if (!grp) {
        errors.push({
          line: pr.source.line,
          col: pr.subjectCol,
          message: `There is no group called ${pr.object}.`,
          suggestion: didYouMean(pr.object, groupNames())
        });
        continue;
      }
      rightsOut.push({ id: pr.id, from, to: grp.name, toKind: 'group', source: pr.source });
    } else if (def.toKind === 'unit') {
      const unit = registerOu(pr.object, pr.source.line, pr.subjectCol);
      if (!unit) continue;
      rightsOut.push({ id: pr.id, from, to: unit, toKind: 'unit', source: pr.source });
    } else {
      rightsOut.push({ id: pr.id, from, to: 'the domain', toKind: 'domain', source: pr.source });
    }
  }

  for (const c of pendingCritical) {
    if (!criticalOut.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) {
      criticalOut.push({ name: c.name, source: c.source });
    }
  }

  // --- Pass 2d: MFA rules (Azure only). ---
  for (const m of pendingMfa) {
    if (target !== 'azure') {
      errors.push({
        line: m.source.line,
        col: m.subjectCol,
        message: 'MFA rules are Azure only.'
      });
      continue;
    }
    const isEveryone = m.subject.toLowerCase() === 'everyone';
    if (!isEveryone) {
      const grp = groups.get(m.subject.toLowerCase());
      if (!grp) {
        errors.push({
          line: m.source.line,
          col: m.subjectCol,
          message: `There is no group called ${m.subject}.`,
          suggestion: didYouMean(m.subject, [...groupNames(), 'Everyone'])
        });
        continue;
      }
    }
    for (const acc of m.except) validUser(acc, m.source.line, m.subjectCol);
    mfaOut.push({
      subject: isEveryone ? 'Everyone' : groups.get(m.subject.toLowerCase())!.name,
      except: m.except,
      source: m.source
    });
  }

  // --- Pass 2e: OU rules (on-premises only). ---
  for (const r of pendingOuRules) {
    if (target !== 'onprem') {
      errors.push({
        line: r.source.line,
        col: r.ouCol,
        message: 'Workstation and screen-lock rules are on-premises only.'
      });
      continue;
    }
    const ouName = registerOu(r.ou, r.source.line, r.ouCol);
    if (!ouName) continue;
    ouRulesOut.push({
      ou: ouName,
      kind: r.kind,
      ...(r.minutes !== undefined ? { minutes: r.minutes } : {}),
      source: r.source
    });
  }

  // --- Pass 2f: password rules (on-premises only). ---
  const passwordRules: Design['passwordRules'] = {};
  for (const p of pendingPw) {
    if (target !== 'onprem') {
      errors.push({ line: p.source.line, col: 1, message: 'Password rules are on-premises only.' });
      continue;
    }
    if (p.kind === 'len') {
      passwordRules.minLength = p.value;
      passwordRules.minLengthSource = p.source;
    } else if (p.kind === 'lock') {
      passwordRules.lockoutThreshold = p.value;
      passwordRules.lockoutSource = p.source;
    } else {
      passwordRules.history = p.value;
      passwordRules.historySource = p.source;
    }
  }

  // --- Pass 2h: resource settings (storage public access / secure transfer). ---
  for (const rc of pendingResCtrl) {
    const res = resources.get(rc.resource.toLowerCase());
    if (!res) {
      errors.push({
        line: rc.source.line,
        col: rc.resourceCol,
        message: `There is no resource called ${rc.resource}.`,
        suggestion:
          didYouMean(rc.resource, resourceNames()) ?? `Declare it first, e.g. "${rc.resource} is storage".`
      });
      continue;
    }
    if (res.kind !== 'storage') {
      errors.push({
        line: rc.source.line,
        col: rc.resourceCol,
        message: `Public access and secure transfer are storage-account settings; ${res.name} is a ${res.kind}.`
      });
      continue;
    }
    if (rc.field === 'public') res.publicAccess = rc.value;
    else res.secureTransfer = rc.value;
    alsoAt(res, rc.source);
  }

  // --- Pass 2j: budgets, locks and tags (Azure governance). ---
  const findResource = (name: string, src: SourceRef, col: number): Resource | undefined => {
    const res = resources.get(name.toLowerCase());
    if (!res) {
      errors.push({
        line: src.line,
        col,
        message: `There is no resource called ${name}.`,
        suggestion: didYouMean(name, resourceNames()) ?? `Declare it first, e.g. "${name} is a resource group".`
      });
    }
    return res;
  };

  for (const b of pendingBudgets) {
    if (target !== 'azure') {
      errors.push({ line: b.source.line, col: b.resourceCol, message: 'Cost budgets are an Azure concept.' });
      continue;
    }
    const res = findResource(b.resource, b.source, b.resourceCol);
    if (!res) continue;
    if (res.kind !== 'resource-group' && res.kind !== 'subscription') {
      errors.push({
        line: b.source.line,
        col: b.resourceCol,
        message: `A cost budget applies to a resource group or subscription; ${res.name} is a ${res.kind}.`,
        suggestion: 'Put the storage account in a resource group and budget that.'
      });
      continue;
    }
    res.budget = { ...b.budget, source: b.source };
    alsoAt(res, b.source);
  }

  for (const lk of pendingLocks) {
    if (target !== 'azure') {
      errors.push({ line: lk.source.line, col: lk.resourceCol, message: 'Resource locks are an Azure concept.' });
      continue;
    }
    const res = findResource(lk.resource, lk.source, lk.resourceCol);
    if (!res) continue;
    if (res.kind === 'folder') {
      errors.push({ line: lk.source.line, col: lk.resourceCol, message: 'A folder cannot take an Azure lock.' });
      continue;
    }
    res.lock = lk.level;
    res.lockSource = lk.source;
    alsoAt(res, lk.source);
  }

  for (const tg of pendingTags) {
    if (target !== 'azure') {
      errors.push({ line: tg.source.line, col: tg.resourceCol, message: 'Resource tags are an Azure concept.' });
      continue;
    }
    const res = findResource(tg.resource, tg.source, tg.resourceCol);
    if (!res) continue;
    if (res.kind === 'folder') {
      errors.push({ line: tg.source.line, col: tg.resourceCol, message: 'A folder cannot take Azure tags.' });
      continue;
    }
    res.tags = { ...(res.tags ?? {}), ...tg.tags };
    res.tagsSource = tg.source;
    alsoAt(res, tg.source);
  }

  // --- Pass 2i: Protected Users group flags (on-premises). ---
  for (const pp of pendingProtected) {
    if (!validName(pp.group, pp.source.line, pp.groupCol, 'group name')) continue;
    const grp = groups.get(pp.group.toLowerCase());
    if (!grp) {
      errors.push({
        line: pp.source.line,
        col: pp.groupCol,
        message: `There is no group called ${pp.group}.`,
        suggestion: didYouMean(pp.group, groupNames())
      });
      continue;
    }
    if (target !== 'onprem') {
      errors.push({
        line: pp.source.line,
        col: pp.groupCol,
        message: 'Protected Users is an on-premises Active Directory group.'
      });
      continue;
    }
    grp.protectedUsers = true;
    alsoAt(grp, pp.source);
  }

  // --- Pass 2g: place people in OUs and mark which OUs hold people. ---
  for (const g of [...groups.values()].sort((a, b) => a.source.line - b.source.line)) {
    if (!g.ou) continue;
    const ou = ous.get(g.ou.toLowerCase());
    for (const memberName of g.members) {
      if (placed.has(memberName.toLowerCase())) continue;
      if (ou) ou.holdsPeople = true;
      const p = persons.get(memberName.toLowerCase());
      if (p && p.ou === undefined) {
        p.ou = g.ou;
        p.ouLine = memberLine(g, memberName);
      }
    }
  }

  const design: Design = {
    ...emptyDesign(target),
    ...(domain !== undefined ? { domain } : {}),
    ...(imported ? { imported } : {}),
    ...(targetLineIndex >= 0 ? { targetLine: targetLineIndex + 1 } : {}),
    people: personOrder.map((k) => persons.get(k)!),
    groups: [...groups.values()],
    ous: [...ous.values()],
    resources: [...resources.values()],
    grants: grantsOut,
    adminRoles: adminOut,
    mfaRules: mfaOut,
    ouRules: ouRulesOut,
    passwordRules,
    controls,
    emergencyAccounts,
    policies: policiesOut,
    rights: rightsOut,
    critical: criticalOut
  };

  errors.sort((a, b) => a.line - b.line || a.col - b.col);
  return { design, errors };
}

// --- helpers (module scope) ---

function splitAtKeyword(text: string, kw: string): [string, string | undefined] {
  const words = text.split(/\s+/);
  const idx = words.findIndex((w) => w.toLowerCase() === kw);
  if (idx === -1) return [text, undefined];
  return [words.slice(0, idx).join(' '), words.slice(idx + 1).join(' ')];
}

function resourceKindFromText(text: string): ResourceKind | undefined {
  const t = text.trim().toLowerCase();
  if (t === 'storage') return 'storage';
  if (t === 'a resource group' || t === 'resource group') return 'resource-group';
  if (t === 'a subscription' || t === 'subscription') return 'subscription';
  return undefined;
}
