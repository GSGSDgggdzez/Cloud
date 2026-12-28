import { LIMITS } from './config';

/**
 * Allowed-character rules. These are a security boundary: every name here can
 * end up inside a generated PowerShell script, so anything outside the allowed
 * set is rejected rather than cleaned up. In particular this rejects quotes,
 * $( ), backticks, semicolons, curly braces and curly/smart quotes.
 */

// Letters, digits, space, dot, hyphen, underscore.
const NAME_CHARS = /^[A-Za-z0-9 ._-]+$/;
// The same, without spaces.
const USERNAME_CHARS = /^[A-Za-z0-9._-]+$/;
// Azure IDs: must start with /subscriptions/ and use only letters, digits and / . _ - ( ).
const AZURE_ID = /^\/subscriptions\/[A-Za-z0-9/._()-]+$/;
// A single path part (between backslashes).
const PATH_PART = /^[A-Za-z0-9 ._-]+$/;

export type CharResult = { ok: true } | { ok: false; reason: string };

/** A name: groups, resources, OUs, full names, role names. */
export function checkName(value: string): CharResult {
  if (value.length === 0) return { ok: false, reason: 'is empty' };
  if (value.length > LIMITS.NAME_MAX)
    return { ok: false, reason: `is longer than ${LIMITS.NAME_MAX} characters` };
  if (!NAME_CHARS.test(value))
    return {
      ok: false,
      reason: 'uses a character that is not allowed (only letters, digits, space, dot, hyphen and underscore)'
    };
  return { ok: true };
}

/** A user name / account name: a person token. */
export function checkUserName(value: string): CharResult {
  if (value.length === 0) return { ok: false, reason: 'is empty' };
  if (value.length > LIMITS.USERNAME_MAX)
    return { ok: false, reason: `is longer than ${LIMITS.USERNAME_MAX} characters` };
  if (!USERNAME_CHARS.test(value))
    return {
      ok: false,
      reason: 'uses a character that is not allowed (only letters, digits, dot, hyphen and underscore, no spaces)'
    };
  return { ok: true };
}

/** An Azure resource ID (used after "at"). */
export function checkAzureId(value: string): CharResult {
  if (!AZURE_ID.test(value))
    return {
      ok: false,
      reason: 'must start with /subscriptions/ and use only letters, digits and / . _ - ( )'
    };
  return { ok: true };
}

/** True when a token looks like a UNC folder path (\\server\share\...). */
export function looksLikeFolderPath(value: string): boolean {
  return value.startsWith('\\\\');
}

/** A UNC folder path: \\server\share with optional subfolders. */
export function checkFolderPath(value: string): CharResult {
  if (!value.startsWith('\\\\'))
    return { ok: false, reason: 'must start with \\\\server\\share' };
  // Strip leading "\\", then split on backslashes.
  const parts = value.slice(2).split('\\');
  if (parts.length < 2)
    return { ok: false, reason: 'must be \\\\server\\share with at least a server and a share' };
  for (const part of parts) {
    if (part.length === 0)
      return { ok: false, reason: 'has an empty section between backslashes' };
    if (part.length > LIMITS.NAME_MAX)
      return { ok: false, reason: `has a section longer than ${LIMITS.NAME_MAX} characters` };
    if (!PATH_PART.test(part))
      return {
        ok: false,
        reason: 'has a section with a character that is not allowed (only letters, digits, space, dot, hyphen and underscore)'
      };
  }
  return { ok: true };
}
