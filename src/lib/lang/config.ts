/**
 * All tunable limits live here, in one file, as the spec requires.
 * Character limits are security limits (names end up inside a script).
 */
export const LIMITS = {
  /** Names (groups, resources, OUs, full names, roles): letters/digits/space/dot/hyphen/underscore. */
  NAME_MAX: 64,
  /** User names (people / account names): the same, minus spaces. */
  USERNAME_MAX: 20
} as const;

/** Thresholds used by the security checks (step 3). Kept here so checks stay data-driven. */
export const CHECK_LIMITS = {
  /** AD-1: minimum acceptable password length. */
  MIN_PASSWORD_LENGTH: 14,
  /** AD-1: password history must differ from at least this many previous passwords. */
  MIN_PASSWORD_HISTORY: 24,
  /** ROLE-2: this many Global Administrators (or more) is a finding. */
  GLOBAL_ADMIN_MAX: 5,
  /** BG-2: Microsoft recommends at least two cloud-only emergency access accounts. */
  EMERGENCY_ACCOUNTS_MIN: 2,
  /** GA-1: a single principal that can seize this many other nodes (or more) has over-broad control. */
  CONTROL_FANOUT_MAX: 6
} as const;

/** Reserved words: they cannot appear inside a group, resource or OU name. */
export const RESERVED_WORDS = ['can', 'act', 'must', 'in', 'is', 'on', 'at', 'except'] as const;

/** Marks the start of a comment. */
export const COMMENT_PREFIX = '//';
