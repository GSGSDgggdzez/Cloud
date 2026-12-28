import { f as escape_html, i as ensure_array_like, l as attr, n as attr_style, o as stringify, r as derived, s as html, t as attr_class, u as clsx } from "../../chunks/server.js";
import dagre from "@dagrejs/dagre";
import "../../chunks/index-server.js";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";
import "@codemirror/commands";
import { linter } from "@codemirror/lint";
// src/lib/lang/config.ts
/**
* All tunable limits live here, in one file, as the spec requires.
* Character limits are security limits (names end up inside a script).
*/
var LIMITS = {
	/** Names (groups, resources, OUs, full names, roles): letters/digits/space/dot/hyphen/underscore. */
	NAME_MAX: 64,
	/** User names (people / account names): the same, minus spaces. */
	USERNAME_MAX: 20
};
/** Thresholds used by the security checks (step 3). Kept here so checks stay data-driven. */
var CHECK_LIMITS = {
	/** AD-1: minimum acceptable password length. */
	MIN_PASSWORD_LENGTH: 14,
	/** AD-1: password history must differ from at least this many previous passwords. */
	MIN_PASSWORD_HISTORY: 24,
	/** ROLE-2: this many Global Administrators (or more) is a finding. */
	GLOBAL_ADMIN_MAX: 5,
	/** BG-2: Microsoft recommends at least two cloud-only emergency access accounts. */
	EMERGENCY_ACCOUNTS_MIN: 2
};
/** Reserved words: they cannot appear inside a group, resource or OU name. */
var RESERVED_WORDS = [
	"can",
	"act",
	"must",
	"in",
	"is",
	"on",
	"at",
	"except"
];
// src/lib/lang/chars.ts
/**
* Allowed-character rules. These are a security boundary: every name here can
* end up inside a generated PowerShell script, so anything outside the allowed
* set is rejected rather than cleaned up. In particular this rejects quotes,
* $( ), backticks, semicolons, curly braces and curly/smart quotes.
*/
var NAME_CHARS = /^[A-Za-z0-9 ._-]+$/;
var USERNAME_CHARS = /^[A-Za-z0-9._-]+$/;
var AZURE_ID = /^\/subscriptions\/[A-Za-z0-9/._()-]+$/;
var PATH_PART = /^[A-Za-z0-9 ._-]+$/;
/** A name: groups, resources, OUs, full names, role names. */
function checkName(value) {
	if (value.length === 0) return {
		ok: false,
		reason: "is empty"
	};
	if (value.length > LIMITS.NAME_MAX) return {
		ok: false,
		reason: `is longer than ${LIMITS.NAME_MAX} characters`
	};
	if (!NAME_CHARS.test(value)) return {
		ok: false,
		reason: "uses a character that is not allowed (only letters, digits, space, dot, hyphen and underscore)"
	};
	return { ok: true };
}
/** A user name / account name: a person token. */
function checkUserName(value) {
	if (value.length === 0) return {
		ok: false,
		reason: "is empty"
	};
	if (value.length > LIMITS.USERNAME_MAX) return {
		ok: false,
		reason: `is longer than ${LIMITS.USERNAME_MAX} characters`
	};
	if (!USERNAME_CHARS.test(value)) return {
		ok: false,
		reason: "uses a character that is not allowed (only letters, digits, dot, hyphen and underscore, no spaces)"
	};
	return { ok: true };
}
/** An Azure resource ID (used after "at"). */
function checkAzureId(value) {
	if (!AZURE_ID.test(value)) return {
		ok: false,
		reason: "must start with /subscriptions/ and use only letters, digits and / . _ - ( )"
	};
	return { ok: true };
}
/** True when a token looks like a UNC folder path (\\server\share\...). */
function looksLikeFolderPath(value) {
	return value.startsWith("\\\\");
}
/** A UNC folder path: \\server\share with optional subfolders. */
function checkFolderPath(value) {
	if (!value.startsWith("\\\\")) return {
		ok: false,
		reason: "must start with \\\\server\\share"
	};
	const parts = value.slice(2).split("\\");
	if (parts.length < 2) return {
		ok: false,
		reason: "must be \\\\server\\share with at least a server and a share"
	};
	for (const part of parts) {
		if (part.length === 0) return {
			ok: false,
			reason: "has an empty section between backslashes"
		};
		if (part.length > LIMITS.NAME_MAX) return {
			ok: false,
			reason: `has a section longer than ${LIMITS.NAME_MAX} characters`
		};
		if (!PATH_PART.test(part)) return {
			ok: false,
			reason: "has a section with a character that is not allowed (only letters, digits, space, dot, hyphen and underscore)"
		};
	}
	return { ok: true };
}
// src/lib/lang/design.ts
/** An empty design for the given target. */
function emptyDesign(target) {
	return {
		target,
		people: [],
		groups: [],
		ous: [],
		resources: [],
		grants: [],
		adminRoles: [],
		mfaRules: [],
		ouRules: [],
		passwordRules: {},
		controls: {},
		emergencyAccounts: [],
		policies: []
	};
}
// src/lib/lang/errors.ts
/** Levenshtein edit distance, used to suggest a near-miss name. */
function editDistance(a, b) {
	const al = a.length;
	const bl = b.length;
	if (al === 0) return bl;
	if (bl === 0) return al;
	let prev = new Array(bl + 1);
	let curr = new Array(bl + 1);
	for (let j = 0; j <= bl; j++) prev[j] = j;
	for (let i = 1; i <= al; i++) {
		curr[0] = i;
		for (let j = 1; j <= bl; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
		}
		[prev, curr] = [curr, prev];
	}
	return prev[bl];
}
/**
* Of the known names, the closest one to `value` — but only if it is close
* enough to be a plausible typo. Case-insensitive.
*/
function closestName(value, known) {
	const lower = value.toLowerCase();
	let best;
	let bestDist = 1e400;
	for (const name of known) {
		if (name.toLowerCase() === lower) return name;
		const dist = editDistance(lower, name.toLowerCase());
		if (dist < bestDist) {
			bestDist = dist;
			best = name;
		}
	}
	const threshold = Math.max(1, Math.floor(value.length / 3) + 1);
	return best !== void 0 && bestDist <= threshold ? best : void 0;
}
/** "There is no group called Finace. Did you mean Finance?"-style suggestion. */
function didYouMean(value, known) {
	const near = closestName(value, known);
	return near ? `Did you mean ${near}?` : void 0;
}
// src/lib/lang/parser.ts
var ACCESS_WORDS = {
	read: "read",
	edit: "edit",
	own: "own"
};
var RESERVED = new Set(RESERVED_WORDS);
function splitWords(line) {
	const out = [];
	const re = /\S+/g;
	let m;
	while (m = re.exec(line)) out.push({
		text: m[0],
		col: m.index + 1
	});
	return out;
}
function stripComment(line) {
	const i = line.indexOf("//");
	return i === -1 ? line : line.slice(0, i);
}
function firstKeywordIndex(words, kw) {
	return words.findIndex((w) => w.text.toLowerCase() === kw);
}
function joinWords(words) {
	return words.map((w) => w.text).join(" ");
}
/** Whole-line tenant/forest controls. Keys are normalised (lowercase, single-spaced). */
var CONTROL_PHRASES = {
	"block legacy sign-in": {
		id: "block-legacy",
		azureOnly: true
	},
	"block legacy signin": {
		id: "block-legacy",
		azureOnly: true
	},
	"block legacy authentication": {
		id: "block-legacy",
		azureOnly: true
	},
	"require compliant devices": {
		id: "require-compliant-devices",
		azureOnly: true
	},
	"require device compliance": {
		id: "require-compliant-devices",
		azureOnly: true
	},
	"use just-in-time admin": {
		id: "jit-admin",
		azureOnly: true
	},
	"use just in time admin": {
		id: "jit-admin",
		azureOnly: true
	},
	"use pim": {
		id: "jit-admin",
		azureOnly: true
	},
	"turn on audit logging": {
		id: "audit-logging",
		azureOnly: false
	},
	"enable audit logging": {
		id: "audit-logging",
		azureOnly: false
	}
};
var RES_CTRL_VERBS = /* @__PURE__ */ new Set([
	"allows",
	"blocks",
	"requires"
]);
function parse(text) {
	const errors = [];
	const rawLines = text.split(/\r?\n/);
	let target = "azure";
	let domain;
	let targetLineIndex = -1;
	for (let i = 0; i < rawLines.length; i++) {
		const stripped = stripComment(rawLines[i]).trim();
		if (stripped === "") continue;
		const first = splitWords(stripped)[0].text.toLowerCase();
		if (first === "azure" || first === "on-premises") {
			targetLineIndex = i;
			const words = splitWords(stripped);
			target = first === "azure" ? "azure" : "onprem";
			rawLines[i];
			if (words.length > 2) errors.push({
				line: i + 1,
				col: words[2].col,
				message: "The first line sets the target and one domain, nothing more.",
				suggestion: "For example: Azure contoso.com"
			});
			else if (words.length === 2) {
				const d = words[1].text;
				if (!/^[A-Za-z0-9.-]+$/.test(d) || !d.includes(".")) errors.push({
					line: i + 1,
					col: words[1].col,
					message: `"${d}" does not look like a domain.`,
					suggestion: "For example: Azure contoso.com"
				});
				else domain = d;
			}
		}
		break;
	}
	const groups = /* @__PURE__ */ new Map();
	const persons = /* @__PURE__ */ new Map();
	const personOrder = [];
	const ous = /* @__PURE__ */ new Map();
	const resources = /* @__PURE__ */ new Map();
	const pendingGrants = [];
	const pendingAdmins = [];
	const pendingMfa = [];
	const pendingOuRules = [];
	const pendingAssigns = [];
	const pendingPw = [];
	const pendingResCtrl = [];
	const pendingProtected = [];
	const pendingBudgets = [];
	const pendingLocks = [];
	const pendingTags = [];
	const grantsOut = [];
	const adminOut = [];
	const mfaOut = [];
	const ouRulesOut = [];
	const controls = {};
	const emergencyAccounts = [];
	const policiesOut = [];
	const srcOf = (line, col) => ({
		line,
		col,
		raw: rawLines[line - 1]
	});
	/** Validate a name extracted from the text (reserved words + character rules). */
	function validName(name, line, col, label) {
		if (name.trim() === "") {
			errors.push({
				line,
				col,
				message: `This line is missing ${label}.`
			});
			return false;
		}
		for (const w of name.split(" ")) if (RESERVED.has(w.toLowerCase())) {
			errors.push({
				line,
				col,
				message: `A ${label} cannot contain the word "${w}".`,
				suggestion: "The words can, act, must, in, is, on, at and except are reserved."
			});
			return false;
		}
		const r = checkName(name);
		if (!r.ok) {
			errors.push({
				line,
				col,
				message: `The ${label} "${name}" ${r.reason}.`
			});
			return false;
		}
		return true;
	}
	function validUser(name, line, col) {
		const r = checkUserName(name);
		if (!r.ok) {
			errors.push({
				line,
				col,
				message: `The name "${name}" ${r.reason}.`
			});
			return false;
		}
		return true;
	}
	function registerPerson(token, line, col) {
		if (!validUser(token, line, col)) return void 0;
		const key = token.toLowerCase();
		let p = persons.get(key);
		if (!p) {
			p = {
				name: token,
				source: srcOf(line, col)
			};
			persons.set(key, p);
			personOrder.push(key);
		}
		return p.name;
	}
	function registerOu(name, line, col) {
		if (!validName(name, line, col, "OU name")) return void 0;
		const key = name.toLowerCase();
		let o = ous.get(key);
		if (!o) {
			o = {
				name,
				holdsPeople: false,
				source: srcOf(line, col)
			};
			ous.set(key, o);
		}
		return o.name;
	}
	for (let i = 0; i < rawLines.length; i++) {
		if (i === targetLineIndex) continue;
		const line = i + 1;
		const stripped = stripComment(rawLines[i]);
		if (stripped.trim() === "") continue;
		const words = splitWords(stripped);
		const first = words[0];
		const firstLower = first.text.toLowerCase();
		if (firstLower === "azure" || firstLower === "on-premises") {
			errors.push({
				line,
				col: first.col,
				message: "The target can only be set on the first line.",
				suggestion: "Move \"" + first.text + "\" to the top, or remove it."
			});
			continue;
		}
		const colonAt = stripped.indexOf(":");
		if (colonAt !== -1) {
			const leftRaw = stripped.slice(0, colonAt);
			const rightRaw = stripped.slice(colonAt + 1);
			const leftWords = splitWords(leftRaw);
			if (leftWords.length === 0) {
				errors.push({
					line,
					col: 1,
					message: "This line is missing a group name before the colon."
				});
				continue;
			}
			let groupName;
			let ouName;
			const inIdx = firstKeywordIndex(leftWords, "in");
			if (inIdx !== -1) {
				groupName = joinWords(leftWords.slice(0, inIdx));
				ouName = joinWords(leftWords.slice(inIdx + 1));
			} else groupName = joinWords(leftWords);
			const gCol = leftWords[0].col;
			if (!validName(groupName, line, gCol, "group name")) continue;
			let resolvedOu;
			if (ouName !== void 0) {
				if (target !== "onprem") errors.push({
					line,
					col: leftWords[inIdx].col,
					message: "Putting a group in an OU is on-premises only.",
					suggestion: target === "azure" ? "Remove \"in " + ouName + "\" for Azure." : void 0
				});
				else resolvedOu = registerOu(ouName, line, leftWords[inIdx + 1]?.col ?? gCol);
			}
			const key = groupName.toLowerCase();
			let g = groups.get(key);
			if (!g) {
				g = {
					name: groupName,
					members: [],
					source: srcOf(line, gCol)
				};
				groups.set(key, g);
			}
			if (resolvedOu && !g.ou) g.ou = resolvedOu;
			let offset = colonAt + 1;
			for (const chunk of rightRaw.split(",")) {
				const token = chunk.trim();
				const startCol = offset + (chunk.length - chunk.trimStart().length) + 1;
				offset += chunk.length + 1;
				if (token === "") continue;
				if (token.includes(" ")) {
					errors.push({
						line,
						col: startCol,
						message: `A person's name cannot contain a space ("${token}").`,
						suggestion: "Separate people with commas: sara, tom"
					});
					continue;
				}
				const canonical = registerPerson(token, line, startCol);
				if (canonical && !g.members.some((m) => m.toLowerCase() === canonical.toLowerCase())) g.members.push(canonical);
			}
			continue;
		}
		const ctrl = CONTROL_PHRASES[joinWords(words).toLowerCase()];
		if (ctrl) {
			if (ctrl.azureOnly && target !== "azure") {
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
		const verbIdx = words.findIndex((w) => RES_CTRL_VERBS.has(w.text.toLowerCase()));
		if (verbIdx >= 1) {
			const resource = joinWords(words.slice(0, verbIdx));
			const verb = words[verbIdx].text.toLowerCase();
			const predLower = joinWords(words.slice(verbIdx + 1)).toLowerCase();
			let field;
			let value = false;
			if ((verb === "allows" || verb === "blocks") && predLower === "public access") {
				field = "public";
				value = verb === "allows";
			} else if (verb === "requires" && (predLower === "secure transfer" || predLower === "https")) {
				field = "secure";
				value = true;
			}
			if (field === void 0) {
				errors.push({
					line,
					col: words[verbIdx].col,
					message: "I do not recognise that resource setting.",
					suggestion: "Try: finance-files blocks public access, or finance-files requires secure transfer"
				});
				continue;
			}
			pendingResCtrl.push({
				resource,
				resourceCol: first.col,
				field,
				value,
				source: srcOf(line, first.col)
			});
			continue;
		}
		if (firstLower === "only" && words[1]?.text.toLowerCase() === "allow") {
			if (target !== "azure") {
				errors.push({
					line,
					col: first.col,
					message: "Azure Policy guardrails are Azure only."
				});
				continue;
			}
			const rest = words.slice(2);
			const rl = rest.map((w) => w.text.toLowerCase());
			const splitList = (ws) => joinWords(ws).split(",").map((s) => s.trim()).filter((s) => s !== "");
			if (rl[0] === "vm" && rl[1] === "sizes") {
				const sizes = splitList(rest.slice(2));
				if (!sizes.length) {
					errors.push({
						line,
						col: first.col,
						message: "List at least one VM size.",
						suggestion: "For example: only allow VM sizes Standard_B2s, Standard_D2s_v5"
					});
					continue;
				}
				policiesOut.push({
					kind: "allowed-vm-sizes",
					sizes,
					source: srcOf(line, first.col)
				});
			} else if (rl.slice(0, 3).join(" ") === "virtual machine sizes") {
				const sizes = splitList(rest.slice(3));
				if (!sizes.length) {
					errors.push({
						line,
						col: first.col,
						message: "List at least one VM size."
					});
					continue;
				}
				policiesOut.push({
					kind: "allowed-vm-sizes",
					sizes,
					source: srcOf(line, first.col)
				});
			} else {
				let locWords = rest;
				if (rl[0] === "resources" && rl[1] === "in") locWords = rest.slice(2);
				else if (rl[0] === "resources") locWords = rest.slice(1);
				const locations = splitList(locWords);
				if (!locations.length) {
					errors.push({
						line,
						col: first.col,
						message: "Name at least one region.",
						suggestion: "For example: only allow resources in West Europe, North Europe"
					});
					continue;
				}
				policiesOut.push({
					kind: "allowed-locations",
					locations,
					source: srcOf(line, first.col)
				});
			}
			continue;
		}
		if (firstLower === "require") {
			if (target !== "azure") {
				errors.push({
					line,
					col: first.col,
					message: "Azure Policy guardrails are Azure only."
				});
				continue;
			}
			let t = words.slice(1);
			let tl = t.map((w) => w.text.toLowerCase());
			if (tl[0] === "a" || tl[0] === "an") {
				t = t.slice(1);
				tl = tl.slice(1);
			}
			let tag;
			if (tl.length >= 2 && tl[tl.length - 1] === "tag") tag = joinWords(t.slice(0, -1));
			else if (tl[0] === "tag") {
				let r = t.slice(1);
				if (r[0]?.text.toLowerCase() === "named") r = r.slice(1);
				tag = joinWords(r);
			}
			if (tag === void 0 || tag.trim() === "") {
				errors.push({
					line,
					col: first.col,
					message: "Write which tag to require.",
					suggestion: "For example: require an owner tag"
				});
				continue;
			}
			if (!/^[A-Za-z0-9._-]+$/.test(tag)) {
				errors.push({
					line,
					col: first.col,
					message: `"${tag}" is not a valid tag name; use one word of letters, digits, dot, hyphen or underscore.`
				});
				continue;
			}
			policiesOut.push({
				kind: "require-tag",
				tag,
				source: srcOf(line, first.col)
			});
			continue;
		}
		if (firstLower === "lock") {
			let rest = words.slice(1);
			let level = "delete";
			const tail = rest.map((w) => w.text.toLowerCase());
			const endsWith = (...kw) => tail.length >= kw.length && tail.slice(-kw.length).join(" ") === kw.join(" ");
			if (endsWith("read-only") || endsWith("readonly")) {
				level = "readonly";
				rest = rest.slice(0, -1);
			} else if (endsWith("read", "only") || endsWith("from", "changes")) {
				level = "readonly";
				rest = rest.slice(0, -2);
			} else if (endsWith("from", "all", "changes")) {
				level = "readonly";
				rest = rest.slice(0, -3);
			} else if (endsWith("from", "deletion") || endsWith("from", "deletes")) rest = rest.slice(0, -2);
			else if (endsWith("from", "being", "deleted")) rest = rest.slice(0, -3);
			const resource = joinWords(rest);
			if (resource.trim() === "") {
				errors.push({
					line,
					col: first.col,
					message: "Write \"lock\" followed by a resource.",
					suggestion: "For example: lock prod-rg from deletion"
				});
				continue;
			}
			pendingLocks.push({
				resource,
				resourceCol: rest[0].col,
				level,
				source: srcOf(line, first.col)
			});
			continue;
		}
		if (firstLower === "tag") {
			let rest = words.slice(1);
			const eqIdx = rest.findIndex((w) => w.text.includes("="));
			if (eqIdx < 1) {
				errors.push({
					line,
					col: first.col,
					message: "Write \"tag <resource> name=value, ...\".",
					suggestion: "For example: tag prod-rg owner=Engineering, cost-center=CC1234"
				});
				continue;
			}
			let resWords = rest.slice(0, eqIdx);
			if (resWords[resWords.length - 1].text.toLowerCase() === "with") resWords = resWords.slice(0, -1);
			const resource = joinWords(resWords);
			if (resource.trim() === "") {
				errors.push({
					line,
					col: first.col,
					message: "This line is missing a resource to tag."
				});
				continue;
			}
			const pairText = joinWords(rest.slice(eqIdx));
			const tags = {};
			let bad = false;
			for (const pair of pairText.split(",")) {
				const t = pair.trim();
				if (t === "") continue;
				const eq = t.indexOf("=");
				const key = t.slice(0, eq).trim();
				const value = t.slice(eq + 1).trim();
				if (eq === -1 || key === "" || value === "" || !/^[A-Za-z0-9._-]+$/.test(key) || !/^[A-Za-z0-9._-]+$/.test(value)) {
					errors.push({
						line,
						col: rest[eqIdx].col,
						message: `"${t}" is not a valid tag; use name=value with letters, digits, dot, hyphen or underscore.`,
						suggestion: "For example: owner=Engineering"
					});
					bad = true;
					break;
				}
				tags[key] = value;
			}
			if (bad) continue;
			pendingTags.push({
				resource,
				resourceCol: resWords[0].col,
				tags,
				source: srcOf(line, first.col)
			});
			continue;
		}
		const hasIdx = firstKeywordIndex(words, "has");
		if (hasIdx >= 1) {
			const resource = joinWords(words.slice(0, hasIdx));
			const m = joinWords(words.slice(hasIdx + 1)).match(/^an?\s+(?:(monthly|quarterly|yearly|annual|annually)\s+)?budget\s+of\s+\$?([\d,]+(?:\.\d+)?)(?:\s*,\s*alert(?:\s+(\S+@\S+))?\s+at\s+(\d+)\s*%)?$/i);
			if (!m) {
				errors.push({
					line,
					col: words[hasIdx].col,
					message: "I do not recognise that budget.",
					suggestion: "Try: prod-rg has a monthly budget of $5000, alert finance@contoso.com at 80%"
				});
				continue;
			}
			const periodWord = (m[1] ?? "monthly").toLowerCase();
			const period = periodWord === "quarterly" ? "quarterly" : periodWord === "yearly" || periodWord === "annual" || periodWord === "annually" ? "annually" : "monthly";
			const amount = Number(m[2].replace(/,/g, ""));
			const alertEmail = m[3];
			const alertThreshold = m[4] !== void 0 ? Number(m[4]) : 80;
			if (!(amount > 0)) {
				errors.push({
					line,
					col: words[hasIdx].col,
					message: "A budget amount must be greater than zero."
				});
				continue;
			}
			if (alertThreshold < 1 || alertThreshold > 1e3) {
				errors.push({
					line,
					col: words[hasIdx].col,
					message: "A budget alert threshold must be a percentage between 1 and 1000."
				});
				continue;
			}
			pendingBudgets.push({
				resource,
				resourceCol: first.col,
				budget: {
					amount,
					period,
					alertThreshold,
					...alertEmail !== void 0 ? { alertEmail } : {}
				},
				source: srcOf(line, first.col)
			});
			continue;
		}
		const canIdx = firstKeywordIndex(words, "can");
		const actIdx = firstKeywordIndex(words, "act");
		const mustIdx = firstKeywordIndex(words, "must");
		const isIdx = firstKeywordIndex(words, "is");
		if (canIdx !== -1) {
			const group = joinWords(words.slice(0, canIdx));
			const accWord = words[canIdx + 1];
			if (!accWord || !(accWord.text.toLowerCase() in ACCESS_WORDS)) {
				errors.push({
					line,
					col: accWord ? accWord.col : first.col,
					message: "After \"can\" write read, edit or own.",
					suggestion: "For example: " + (group || "Finance") + " can read finance-files"
				});
				continue;
			}
			const access = ACCESS_WORDS[accWord.text.toLowerCase()];
			const resWords = words.slice(canIdx + 2);
			const resource = joinWords(resWords);
			if (resource.trim() === "") {
				errors.push({
					line,
					col: accWord.col,
					message: "This line is missing what the group can reach."
				});
				continue;
			}
			pendingGrants.push({
				group,
				groupCol: first.col,
				access,
				resource,
				resourceCol: resWords[0].col,
				source: srcOf(line, first.col)
			});
			continue;
		}
		if (actIdx !== -1) {
			const group = joinWords(words.slice(0, actIdx));
			const asWord = words[actIdx + 1];
			if (!asWord || asWord.text.toLowerCase() !== "as") {
				errors.push({
					line,
					col: asWord ? asWord.col : first.col,
					message: "Write \"act as\" followed by a role.",
					suggestion: "For example: Admins act as User Administrator"
				});
				continue;
			}
			let rest = words.slice(actIdx + 2);
			let justInTime = false;
			const rl = rest.map((w) => w.text.toLowerCase());
			if (rest.length >= 1 && rl[rl.length - 1] === "just-in-time") {
				justInTime = true;
				rest = rest.slice(0, -1);
			} else if (rest.length >= 3 && rl.slice(-3).join(" ") === "just in time") {
				justInTime = true;
				rest = rest.slice(0, -3);
			}
			const onIdx = firstKeywordIndex(rest, "on");
			let role;
			let scope;
			if (onIdx !== -1) {
				role = joinWords(rest.slice(0, onIdx));
				scope = joinWords(rest.slice(onIdx + 1));
			} else role = joinWords(rest);
			if (role.trim() === "") {
				errors.push({
					line,
					col: asWord.col,
					message: "This line is missing a role after \"as\"."
				});
				continue;
			}
			pendingAdmins.push({
				group,
				groupCol: first.col,
				role,
				scope,
				justInTime,
				source: srcOf(line, first.col)
			});
			continue;
		}
		if (mustIdx !== -1) {
			const subject = joinWords(words.slice(0, mustIdx));
			const subjectCol = first.col;
			const pred = words.slice(mustIdx + 1);
			const predLower = joinWords(pred).toLowerCase();
			if (subject.trim() === "") {
				errors.push({
					line,
					col: first.col,
					message: "This line is missing what the rule is about before \"must\"."
				});
				continue;
			}
			if (pred[0]?.text.toLowerCase() === "use" && pred[1]?.text.toLowerCase() === "mfa") {
				let except = [];
				if (pred[2]) {
					if (pred[2].text.toLowerCase() === "except") {
						except = joinWords(pred.slice(3)).split(",").map((s) => s.trim()).filter((s) => s !== "");
						for (const acc of except) if (acc.includes(" ")) errors.push({
							line,
							col: pred[3]?.col ?? subjectCol,
							message: `An account name cannot contain a space ("${acc}").`
						});
					} else {
						errors.push({
							line,
							col: pred[2].col,
							message: "After \"must use MFA\" the only extra allowed is \"except\".",
							suggestion: "For example: Admins must use MFA except break-glass"
						});
						continue;
					}
				}
				pendingMfa.push({
					subject,
					subjectCol,
					except,
					source: srcOf(line, subjectCol)
				});
				continue;
			}
			if (subject.toLowerCase() === "passwords") {
				let m;
				if (m = predLower.match(/^have (\d+) characters?$/)) pendingPw.push({
					kind: "len",
					value: Number(m[1]),
					source: srcOf(line, subjectCol)
				});
				else if (m = predLower.match(/^lock after (\d+) tries$/)) pendingPw.push({
					kind: "lock",
					value: Number(m[1]),
					source: srcOf(line, subjectCol)
				});
				else if (m = predLower.match(/^differ from the last (\d+)$/)) pendingPw.push({
					kind: "hist",
					value: Number(m[1]),
					source: srcOf(line, subjectCol)
				});
				else errors.push({
					line,
					col: pred[0]?.col ?? subjectCol,
					message: "That is not a password rule I know.",
					suggestion: "Try: Passwords must have 14 characters / lock after 10 tries / differ from the last 24"
				});
				continue;
			}
			if (predLower === "be protected users" || predLower === "be a protected user" || predLower === "use protected users") {
				pendingProtected.push({
					group: subject,
					groupCol: subjectCol,
					source: srcOf(line, subjectCol)
				});
				continue;
			}
			let m;
			let kind;
			let minutes;
			if (m = predLower.match(/^lock screen after (\d+) minutes?$/)) {
				kind = "lock-screen";
				minutes = Number(m[1]);
			} else if (predLower === "block usb") kind = "block-usb";
			else if (predLower === "turn off llmnr") kind = "disable-llmnr";
			else if (predLower === "log powershell") kind = "log-powershell";
			else if (predLower === "require smb signing" || predLower === "sign smb") kind = "require-smb-signing";
			else if (predLower === "use laps") kind = "use-laps";
			else if (predLower === "restrict ntlm" || predLower === "block ntlm" || predLower === "disable ntlm") kind = "restrict-ntlm";
			else if (predLower === "disable smbv1" || predLower === "block smbv1" || predLower === "remove smbv1") kind = "disable-smb1";
			if (kind === void 0) {
				errors.push({
					line,
					col: pred[0]?.col ?? subjectCol,
					message: "That is not a rule I know.",
					suggestion: "Try: <OU> must lock screen after 10 minutes / block USB / turn off LLMNR / log PowerShell / require SMB signing / use LAPS / restrict NTLM / disable SMBv1"
				});
				continue;
			}
			pendingOuRules.push({
				ou: subject,
				ouCol: subjectCol,
				kind,
				...minutes !== void 0 ? { minutes } : {},
				source: srcOf(line, subjectCol)
			});
			continue;
		}
		if (isIdx !== -1) {
			const left = joinWords(words.slice(0, isIdx));
			const rightWords = words.slice(isIdx + 1);
			const right = joinWords(rightWords);
			if (left.trim() === "" || right.trim() === "") {
				errors.push({
					line,
					col: first.col,
					message: "Write \"<name> is ...\" with something on both sides.",
					suggestion: "For example: finance-files is storage"
				});
				continue;
			}
			pendingAssigns.push({
				left,
				leftCol: first.col,
				right,
				rightCol: rightWords[0].col,
				source: srcOf(line, first.col)
			});
			continue;
		}
		errors.push({
			line,
			col: first.col,
			message: "I do not recognise this line.",
			suggestion: "Lines look like: \"Finance: sara, tom\", \"Finance can read finance-files\", \"Admins act as User Administrator\" or \"Admins must use MFA\"."
		});
	}
	for (const a of pendingAssigns) {
		if (/^an?\s+emergency(\s+access)?\s+account$/.test(a.right.trim().toLowerCase())) {
			if (target !== "azure") {
				errors.push({
					line: a.source.line,
					col: a.rightCol,
					message: "Emergency access (break-glass) accounts are an Entra ID (Azure) concept."
				});
				continue;
			}
			if (validUser(a.left, a.source.line, a.leftCol)) {
				if (!emergencyAccounts.some((e) => e.name.toLowerCase() === a.left.toLowerCase())) emergencyAccounts.push({
					name: a.left,
					source: a.source
				});
			}
			continue;
		}
		const key = a.left.toLowerCase();
		const person = persons.get(key);
		if (person) {
			if (validName(a.right, a.source.line, a.rightCol, "full name")) person.fullName = a.right;
			continue;
		}
		const [kindPart, idPart] = splitAtKeyword(a.right, "at");
		const kind = resourceKindFromText(kindPart);
		if (kind === void 0) {
			errors.push({
				line: a.source.line,
				col: a.rightCol,
				message: `"${a.left}" is not a known person, so this must declare a resource — but "${a.right}" is not a resource kind.`,
				suggestion: `Try: ${a.left} is storage, ${a.left} is a resource group, or ${a.left} is a subscription`
			});
			continue;
		}
		if (target !== "azure") {
			errors.push({
				line: a.source.line,
				col: a.rightCol,
				message: "Azure resources (storage, resource groups, subscriptions) are Azure only.",
				suggestion: "On-premises, grant access to a folder path like \\\\fs01\\finance."
			});
			continue;
		}
		if (!validName(a.left, a.source.line, a.leftCol, "resource name")) continue;
		let azureId;
		if (idPart !== void 0) {
			const r = checkAzureId(idPart.trim());
			if (!r.ok) errors.push({
				line: a.source.line,
				col: a.rightCol,
				message: `The Azure ID ${r.reason}.`
			});
			else azureId = idPart.trim();
		}
		const rKey = a.left.toLowerCase();
		if (!resources.has(rKey)) resources.set(rKey, {
			name: a.left,
			kind,
			...azureId !== void 0 ? { azureId } : {},
			source: a.source
		});
	}
	const groupNames = () => [...groups.values()].map((g) => g.name);
	const resourceNames = () => [...resources.values()].map((r) => r.name);
	for (const g of pendingGrants) {
		if (!validName(g.group, g.source.line, g.groupCol, "group name")) continue;
		const grp = groups.get(g.group.toLowerCase());
		if (!grp) {
			errors.push({
				line: g.source.line,
				col: g.groupCol,
				message: `There is no group called ${g.group}.`,
				suggestion: didYouMean(g.group, groupNames())
			});
			continue;
		}
		if (looksLikeFolderPath(g.resource)) {
			if (target !== "onprem") {
				errors.push({
					line: g.source.line,
					col: g.resourceCol,
					message: "Folder paths are on-premises only."
				});
				continue;
			}
			const fr = checkFolderPath(g.resource);
			if (!fr.ok) {
				errors.push({
					line: g.source.line,
					col: g.resourceCol,
					message: `The folder path ${fr.reason}.`
				});
				continue;
			}
			const rKey = g.resource.toLowerCase();
			if (!resources.has(rKey)) resources.set(rKey, {
				name: g.resource,
				kind: "folder",
				source: srcOf(g.source.line, g.resourceCol)
			});
		} else {
			if (target !== "azure") {
				errors.push({
					line: g.source.line,
					col: g.resourceCol,
					message: "On-premises, grant access to a folder path like \\\\fs01\\finance."
				});
				continue;
			}
			if (!resources.get(g.resource.toLowerCase())) {
				errors.push({
					line: g.source.line,
					col: g.resourceCol,
					message: `There is no resource called ${g.resource}.`,
					suggestion: didYouMean(g.resource, resourceNames()) ?? `Declare it first, e.g. "${g.resource} is storage".`
				});
				continue;
			}
		}
		grantsOut.push({
			group: grp.name,
			resource: resources.get(g.resource.toLowerCase())?.name ?? g.resource,
			access: g.access,
			source: g.source
		});
	}
	for (const a of pendingAdmins) {
		if (!validName(a.group, a.source.line, a.groupCol, "group name")) continue;
		const grp = groups.get(a.group.toLowerCase());
		if (!grp) {
			errors.push({
				line: a.source.line,
				col: a.groupCol,
				message: `There is no group called ${a.group}.`,
				suggestion: didYouMean(a.group, groupNames())
			});
			continue;
		}
		if (!validName(a.role, a.source.line, a.groupCol, "role name")) continue;
		if (a.scope !== void 0) {
			if (target !== "azure") {
				errors.push({
					line: a.source.line,
					col: a.groupCol,
					message: "Scoping a role with \"on\" is Azure only."
				});
				continue;
			}
			if (a.scope.startsWith("/subscriptions/")) {
				const r = checkAzureId(a.scope);
				if (!r.ok) {
					errors.push({
						line: a.source.line,
						col: a.groupCol,
						message: `The scope ${r.reason}.`
					});
					continue;
				}
			} else if (!validName(a.scope, a.source.line, a.groupCol, "scope")) continue;
		}
		adminOut.push({
			group: grp.name,
			role: a.role,
			...a.scope !== void 0 ? { scope: a.scope } : {},
			...a.justInTime ? { justInTime: true } : {},
			source: a.source
		});
	}
	for (const m of pendingMfa) {
		if (target !== "azure") {
			errors.push({
				line: m.source.line,
				col: m.subjectCol,
				message: "MFA rules are Azure only."
			});
			continue;
		}
		const isEveryone = m.subject.toLowerCase() === "everyone";
		if (!isEveryone) {
			if (!groups.get(m.subject.toLowerCase())) {
				errors.push({
					line: m.source.line,
					col: m.subjectCol,
					message: `There is no group called ${m.subject}.`,
					suggestion: didYouMean(m.subject, [...groupNames(), "Everyone"])
				});
				continue;
			}
		}
		for (const acc of m.except) validUser(acc, m.source.line, m.subjectCol);
		mfaOut.push({
			subject: isEveryone ? "Everyone" : groups.get(m.subject.toLowerCase()).name,
			except: m.except,
			source: m.source
		});
	}
	for (const r of pendingOuRules) {
		if (target !== "onprem") {
			errors.push({
				line: r.source.line,
				col: r.ouCol,
				message: "Workstation and screen-lock rules are on-premises only."
			});
			continue;
		}
		const ouName = registerOu(r.ou, r.source.line, r.ouCol);
		if (!ouName) continue;
		ouRulesOut.push({
			ou: ouName,
			kind: r.kind,
			...r.minutes !== void 0 ? { minutes: r.minutes } : {},
			source: r.source
		});
	}
	const passwordRules = {};
	for (const p of pendingPw) {
		if (target !== "onprem") {
			errors.push({
				line: p.source.line,
				col: 1,
				message: "Password rules are on-premises only."
			});
			continue;
		}
		if (p.kind === "len") {
			passwordRules.minLength = p.value;
			passwordRules.minLengthSource = p.source;
		} else if (p.kind === "lock") {
			passwordRules.lockoutThreshold = p.value;
			passwordRules.lockoutSource = p.source;
		} else {
			passwordRules.history = p.value;
			passwordRules.historySource = p.source;
		}
	}
	for (const rc of pendingResCtrl) {
		const res = resources.get(rc.resource.toLowerCase());
		if (!res) {
			errors.push({
				line: rc.source.line,
				col: rc.resourceCol,
				message: `There is no resource called ${rc.resource}.`,
				suggestion: didYouMean(rc.resource, resourceNames()) ?? `Declare it first, e.g. "${rc.resource} is storage".`
			});
			continue;
		}
		if (res.kind !== "storage") {
			errors.push({
				line: rc.source.line,
				col: rc.resourceCol,
				message: `Public access and secure transfer are storage-account settings; ${res.name} is a ${res.kind}.`
			});
			continue;
		}
		if (rc.field === "public") res.publicAccess = rc.value;
		else res.secureTransfer = rc.value;
	}
	const findResource = (name, src, col) => {
		const res = resources.get(name.toLowerCase());
		if (!res) errors.push({
			line: src.line,
			col,
			message: `There is no resource called ${name}.`,
			suggestion: didYouMean(name, resourceNames()) ?? `Declare it first, e.g. "${name} is a resource group".`
		});
		return res;
	};
	for (const b of pendingBudgets) {
		if (target !== "azure") {
			errors.push({
				line: b.source.line,
				col: b.resourceCol,
				message: "Cost budgets are an Azure concept."
			});
			continue;
		}
		const res = findResource(b.resource, b.source, b.resourceCol);
		if (!res) continue;
		if (res.kind !== "resource-group" && res.kind !== "subscription") {
			errors.push({
				line: b.source.line,
				col: b.resourceCol,
				message: `A cost budget applies to a resource group or subscription; ${res.name} is a ${res.kind}.`,
				suggestion: "Put the storage account in a resource group and budget that."
			});
			continue;
		}
		res.budget = {
			...b.budget,
			source: b.source
		};
	}
	for (const lk of pendingLocks) {
		if (target !== "azure") {
			errors.push({
				line: lk.source.line,
				col: lk.resourceCol,
				message: "Resource locks are an Azure concept."
			});
			continue;
		}
		const res = findResource(lk.resource, lk.source, lk.resourceCol);
		if (!res) continue;
		if (res.kind === "folder") {
			errors.push({
				line: lk.source.line,
				col: lk.resourceCol,
				message: "A folder cannot take an Azure lock."
			});
			continue;
		}
		res.lock = lk.level;
		res.lockSource = lk.source;
	}
	for (const tg of pendingTags) {
		if (target !== "azure") {
			errors.push({
				line: tg.source.line,
				col: tg.resourceCol,
				message: "Resource tags are an Azure concept."
			});
			continue;
		}
		const res = findResource(tg.resource, tg.source, tg.resourceCol);
		if (!res) continue;
		if (res.kind === "folder") {
			errors.push({
				line: tg.source.line,
				col: tg.resourceCol,
				message: "A folder cannot take Azure tags."
			});
			continue;
		}
		res.tags = {
			...res.tags ?? {},
			...tg.tags
		};
		res.tagsSource = tg.source;
	}
	for (const pp of pendingProtected) {
		if (!validName(pp.group, pp.source.line, pp.groupCol, "group name")) continue;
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
		if (target !== "onprem") {
			errors.push({
				line: pp.source.line,
				col: pp.groupCol,
				message: "Protected Users is an on-premises Active Directory group."
			});
			continue;
		}
		grp.protectedUsers = true;
	}
	for (const g of [...groups.values()].sort((a, b) => a.source.line - b.source.line)) {
		if (!g.ou) continue;
		const ou = ous.get(g.ou.toLowerCase());
		if (ou && g.members.length > 0) ou.holdsPeople = true;
		for (const memberName of g.members) {
			const p = persons.get(memberName.toLowerCase());
			if (p && p.ou === void 0) p.ou = g.ou;
		}
	}
	const design = {
		...emptyDesign(target),
		...domain !== void 0 ? { domain } : {},
		people: personOrder.map((k) => persons.get(k)),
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
		policies: policiesOut
	};
	errors.sort((a, b) => a.line - b.line || a.col - b.col);
	return {
		design,
		errors
	};
}
function splitAtKeyword(text, kw) {
	const words = text.split(/\s+/);
	const idx = words.findIndex((w) => w.toLowerCase() === kw);
	if (idx === -1) return [text, void 0];
	return [words.slice(0, idx).join(" "), words.slice(idx + 1).join(" ")];
}
function resourceKindFromText(text) {
	const t = text.trim().toLowerCase();
	if (t === "storage") return "storage";
	if (t === "a resource group" || t === "resource group") return "resource-group";
	if (t === "a subscription" || t === "subscription") return "subscription";
}
var DEFAULT_EXAMPLE = [
	{
		id: "azure",
		title: "Small office on Azure",
		target: "azure",
		text: `// A small, well-secured Azure setup — passes every check.
Azure contoso.com

Finance: sara, tom
Admins: lena

finance-files is storage
finance-files blocks public access
finance-files requires secure transfer
Finance can read finance-files

Admins act as Global Administrator just in time
Admins must use MFA except break-glass-1, break-glass-2
Finance must use MFA except break-glass-1, break-glass-2

break-glass-1 is an emergency account
break-glass-2 is an emergency account

Block legacy sign-in
Require compliant devices
Turn on audit logging
`
	},
	{
		id: "onprem",
		title: "Small office on-premises",
		target: "onprem",
		text: `// A small, well-secured on-premises setup — passes every check.
On-premises corp.example.com

Finance in Staff: sara, tom
Admins in IT: lena-admin

Finance can edit \\\\fs01\\finance
Admins act as Domain Admins
Admins must be protected users

Staff must lock screen after 10 minutes
Workstations must block USB
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must use LAPS
Workstations must restrict NTLM
Workstations must disable SMBv1

Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24

Turn on audit logging
`
	},
	{
		id: "azure-xl",
		title: "Large Azure tenant",
		target: "azure",
		text: `// A larger Azure tenant: six teams, four resources, hardened to best practice.
Azure northwind.com

Finance: sara, tom, priya
Engineering: raj, mia, noah, ava
Sales: liam, emma
HR: olivia
Security: victor
Admins: lena

finance-data is storage
finance-data blocks public access
finance-data requires secure transfer

app-logs is storage
app-logs blocks public access
app-logs requires secure transfer

reports is storage
reports blocks public access
reports requires secure transfer

prod-rg is a resource group
prod-rg has a monthly budget of $5000, alert finance@northwind.com at 80%
lock prod-rg from deletion
tag prod-rg owner=Engineering, cost-center=CC1042

Finance can read finance-data
Finance can read reports
Engineering can edit app-logs
Engineering can read prod-rg
Sales can read reports
HR can read finance-data
Security can read app-logs

Admins act as Global Administrator just in time
Security act as Security Administrator just in time
Engineering act as Contributor on prod-rg just in time

Everyone must use MFA except break-glass-1, break-glass-2

break-glass-1 is an emergency account
break-glass-2 is an emergency account

Block legacy sign-in
Require compliant devices
Turn on audit logging

Only allow resources in West Europe, North Europe
Require an owner tag
`
	},
	{
		id: "onprem-xl",
		title: "Large on-premises forest",
		target: "onprem",
		text: `// A larger on-premises forest: departments in OUs, file shares, fully hardened.
On-premises ad.corp.local

Finance in FinanceOU: sara, tom, priya
Engineering in EngineeringOU: raj, mia, noah
Sales in SalesOU: liam, emma
Helpdesk in ITOU: dana
Admins in Tier0: lena-admin, mark-admin

Finance can edit \\\\fs01\\finance
Finance can read \\\\fs01\\shared
Engineering can edit \\\\fs02\\code
Sales can read \\\\fs01\\shared
Helpdesk can read \\\\fs01\\shared

Admins act as Domain Admins
Admins must be protected users

FinanceOU must lock screen after 10 minutes
EngineeringOU must lock screen after 15 minutes
Workstations must block USB
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must use LAPS
Workstations must restrict NTLM
Workstations must disable SMBv1

Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24

Turn on audit logging
`
	},
	{
		id: "insecure",
		title: "Risky by design",
		target: "azure",
		text: `// A deliberately risky Azure design. Every check should have something to say.
Azure contoso.com

Admins: lena, raj, mia, sam, nina, omar
Finance: sara, tom, lena

billing is a subscription
Finance can own billing
reports is storage
reports allows public access
Admins act as Global Administrator
`
	}
][0];
// src/lib/layout/layout.ts
var SIZES = {
	person: {
		w: 150,
		h: 44
	},
	group: {
		w: 176,
		h: 58
	},
	resource: {
		w: 196,
		h: 58
	},
	admin: {
		w: 196,
		h: 58
	},
	password: {
		w: 196,
		h: 58
	}
};
var COL_X = {
	person: 110,
	group: 440,
	resource: 800
};
var FRAME_PAD = 16;
var FRAME_HEADER = 22;
var MARGIN = 28;
var RESOURCE_SUB = {
	storage: "Storage account",
	"resource-group": "Resource group",
	subscription: "Subscription",
	folder: "Shared folder"
};
function cap$1(s) {
	return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}
var personNodeId = (name) => `p:${name.toLowerCase()}`;
var groupNodeId = (name) => `g:${name.toLowerCase()}`;
var resourceNodeId = (name) => `r:${name.toLowerCase()}`;
function layout(design) {
	const nodes = [];
	const byId = /* @__PURE__ */ new Map();
	const add = (n) => {
		nodes.push(n);
		byId.set(n.id, n);
	};
	const mfaGroups = /* @__PURE__ */ new Set();
	const hasEveryoneMfa = design.mfaRules.some((m) => m.subject === "Everyone");
	for (const m of design.mfaRules) mfaGroups.add(m.subject.toLowerCase());
	const pid = personNodeId;
	const gid = groupNodeId;
	const rid = resourceNodeId;
	for (const p of design.people) add({
		id: pid(p.name),
		kind: "person",
		label: p.name,
		line: p.source.line,
		person: p.name,
		...zero("person")
	});
	for (const g of design.groups) {
		const n = g.members.length;
		add({
			id: gid(g.name),
			kind: "group",
			label: g.name,
			sublabel: `${n} ${n === 1 ? "person" : "people"}`,
			line: g.source.line,
			mfa: hasEveryoneMfa || mfaGroups.has(g.name.toLowerCase()),
			...zero("group")
		});
	}
	for (const r of design.resources) {
		const parts = [RESOURCE_SUB[r.kind] ?? r.kind];
		if (r.budget) {
			const per = r.budget.period === "monthly" ? "/mo" : r.budget.period === "quarterly" ? "/qtr" : "/yr";
			const amt = r.budget.amount >= 1e3 && r.budget.amount % 100 === 0 ? `$${r.budget.amount / 1e3}k` : `$${r.budget.amount}`;
			parts.push(`${amt}${per}`);
		}
		if (r.lock) parts.push(r.lock === "readonly" ? "read-only" : "locked");
		add({
			id: rid(r.name),
			kind: "resource",
			label: r.name,
			sublabel: parts.join(" · "),
			line: r.source.line,
			...zero("resource")
		});
	}
	const adminTargets = /* @__PURE__ */ new Map();
	for (const a of design.adminRoles) {
		const targetName = a.scope ?? a.role;
		const id = `a:${targetName.toLowerCase()}`;
		if (!byId.has(id) && !byId.has(rid(targetName))) {
			adminTargets.set(id, targetName);
			add({
				id,
				kind: "admin",
				label: targetName,
				sublabel: design.target === "onprem" ? "Existing group" : a.scope ? "Azure scope" : "Entra role",
				line: a.source.line,
				...zero("admin")
			});
		}
	}
	if (design.passwordRules.minLength !== void 0 || design.passwordRules.lockoutThreshold !== void 0 || design.passwordRules.history !== void 0) {
		const min = design.passwordRules.minLength;
		add({
			id: "pw",
			kind: "password",
			label: "Passwords",
			sublabel: min !== void 0 ? `${min}+ characters` : "password rules",
			line: design.passwordRules.minLengthSource?.line ?? 0,
			...zero("password")
		});
	}
	const edges = [];
	const addEdge = (from, to, rel, label, access) => {
		if (!byId.has(from) || !byId.has(to)) return;
		edges.push({
			id: `${from}->${to}`,
			from,
			to,
			rel,
			...access ? { access } : {},
			...label ? { label } : {},
			points: [],
			labelX: 0,
			labelY: 0
		});
	};
	for (const g of design.groups) for (const m of g.members) addEdge(pid(m), gid(g.name), "member");
	for (const gr of design.grants) addEdge(gid(gr.group), rid(gr.resource), "grant", `can ${gr.access}`, gr.access);
	for (const a of design.adminRoles) {
		const targetName = a.scope ?? a.role;
		const to = byId.has(rid(targetName)) ? rid(targetName) : `a:${targetName.toLowerCase()}`;
		addEdge(gid(a.group), to, "admin", a.scope ? `act as ${a.role}` : "act as", "own");
	}
	for (const n of nodes) n.w = nodeWidth(n.kind, n.label, n.sublabel);
	const g = new dagre.graphlib.Graph({ compound: true });
	g.setGraph({
		rankdir: "LR",
		nodesep: 22,
		ranksep: 70,
		marginx: MARGIN,
		marginy: MARGIN
	});
	g.setDefaultEdgeLabel(() => ({}));
	for (const n of nodes) g.setNode(n.id, {
		width: n.w,
		height: n.h
	});
	if (design.target === "onprem") {
		const clusters = /* @__PURE__ */ new Set();
		const place = (nodeId, ou) => {
			if (!ou) return;
			const cid = `ou:${ou.toLowerCase()}`;
			if (!clusters.has(cid)) {
				g.setNode(cid, {});
				clusters.add(cid);
			}
			g.setParent(nodeId, cid);
		};
		for (const p of design.people) place(pid(p.name), p.ou);
		for (const grp of design.groups) place(gid(grp.name), grp.ou);
	}
	for (const e of edges) g.setEdge(e.from, e.to);
	dagre.layout(g);
	let minY = 1e400;
	for (const n of nodes) {
		const dn = g.node(n.id);
		if (dn && Number.isFinite(dn.y)) {
			n.y = dn.y - n.h / 2;
			minY = Math.min(minY, n.y);
		}
	}
	if (!Number.isFinite(minY)) minY = MARGIN;
	const dy = MARGIN - minY;
	for (const n of nodes) {
		n.x = COL_X[n.kind === "admin" || n.kind === "password" ? "resource" : n.kind] - n.w / 2;
		n.y += dy;
	}
	for (const e of edges) {
		const a = byId.get(e.from);
		const b = byId.get(e.to);
		const sx = a.x + a.w;
		const sy = a.y + a.h / 2;
		const ex = b.x;
		const ey = b.y + b.h / 2;
		const dx = Math.max(34, (ex - sx) * .5);
		e.points = [
			{
				x: sx,
				y: sy
			},
			{
				x: sx + dx,
				y: sy
			},
			{
				x: ex - dx,
				y: ey
			},
			{
				x: ex,
				y: ey
			}
		];
		e.labelX = (sx + ex) / 2;
		e.labelY = (sy + ey) / 2;
	}
	const frames = [];
	if (design.target === "onprem") {
		let stackY = MARGIN;
		for (const ou of design.ous) {
			const members = nodes.filter((n) => n.kind === "person" && isPersonInOu(design, n.person, ou.name) || n.kind === "group" && groupOu(design, n.label) === ou.name);
			const badge = ouBadge(design, ou.name);
			if (members.length === 0) frames.push({
				id: ou.name,
				label: ou.name,
				...badge ? { badge } : {},
				empty: true,
				x: COL_X.person - SIZES.person.w / 2 - FRAME_PAD,
				y: 0,
				w: COL_X.group - COL_X.person + SIZES.group.w,
				h: 64
			});
			else {
				const x0 = Math.min(...members.map((m) => m.x)) - FRAME_PAD;
				const y0 = Math.min(...members.map((m) => m.y)) - FRAME_PAD - FRAME_HEADER;
				const x1 = Math.max(...members.map((m) => m.x + m.w)) + FRAME_PAD;
				const y1 = Math.max(...members.map((m) => m.y + m.h)) + FRAME_PAD;
				frames.push({
					id: ou.name,
					label: ou.name,
					...badge ? { badge } : {},
					x: x0,
					y: y0,
					w: x1 - x0,
					h: y1 - y0
				});
				stackY = Math.max(stackY, y1);
			}
		}
		for (const f of frames) if (f.empty) {
			f.y = stackY + 20;
			stackY = f.y + f.h;
		}
	}
	let maxX = 0;
	let maxY = 0;
	for (const n of nodes) {
		maxX = Math.max(maxX, n.x + n.w);
		maxY = Math.max(maxY, n.y + n.h);
	}
	for (const f of frames) {
		maxX = Math.max(maxX, f.x + f.w);
		maxY = Math.max(maxY, f.y + f.h);
	}
	return {
		nodes,
		edges,
		frames,
		width: maxX + MARGIN,
		height: maxY + MARGIN
	};
}
function zero(kind) {
	return {
		x: 0,
		y: 0,
		w: SIZES[kind].w,
		h: SIZES[kind].h
	};
}
function nodeWidth(kind, label, sublabel) {
	const PAD_L = 40;
	const PAD_R = 18;
	const labelW = PAD_L + label.length * 7.8 + PAD_R;
	const subW = sublabel ? PAD_L + sublabel.length * 6.2 + PAD_R : 0;
	return Math.round(Math.max(SIZES[kind].w, labelW, subW));
}
function groupOu(design, groupName) {
	return design.groups.find((g) => g.name === groupName)?.ou;
}
function isPersonInOu(design, person, ou) {
	return design.people.find((p) => p.name === person)?.ou === ou;
}
function ouBadge(design, ou) {
	const rules = design.ouRules.filter((r) => r.ou === ou);
	if (rules.length === 0) return void 0;
	if (rules.length === 1) {
		const r = rules[0];
		if (r.kind === "lock-screen") return `Locks after ${r.minutes} min`;
	}
	return `${rules.length} rules`;
}
/** Reachability from a person: the node ids and edge ids to keep lit. */
function reachFrom(model, personId) {
	const keepNodes = /* @__PURE__ */ new Set([personId]);
	const keepEdges = /* @__PURE__ */ new Set();
	for (const e of model.edges) if (e.from === personId) {
		keepNodes.add(e.to);
		keepEdges.add(e.id);
	}
	for (const e of model.edges) if (keepNodes.has(e.from) && e.from.startsWith("g:")) {
		keepNodes.add(e.to);
		keepEdges.add(e.id);
	}
	return {
		nodes: keepNodes,
		edges: keepEdges
	};
}
/** One-line summary: "Sara can read finance-files, through Finance." */
function reachSummary(design, personName) {
	const name = cap$1(personName);
	const groups = design.groups.filter((g) => g.members.some((m) => m.toLowerCase() === personName.toLowerCase()));
	const parts = [];
	for (const g of groups) {
		for (const gr of design.grants.filter((x) => x.group === g.name)) parts.push(`can ${gr.access} ${gr.resource}, through ${g.name}`);
		for (const a of design.adminRoles.filter((x) => x.group === g.name)) parts.push(`acts as ${a.role}, through ${g.name}`);
	}
	if (parts.length === 0) return `${name} can reach nothing yet.`;
	return `${name} ${parts.join("; ")}.`;
}
// src/lib/checks/types.ts
var SEVERITY_ORDER = {
	high: 0,
	medium: 1,
	low: 2
};
// src/lib/checks/rules.ts
/**
* The 11 security checks. Each is a pure function of the Design; all thresholds
* come from CHECK_LIMITS. A check returns zero or more findings.
*/
function cap(s) {
	return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}
function appendLines(text, lines) {
	return text.replace(/\s*$/, "") + "\n" + lines.join("\n") + "\n";
}
/** Append-one-line fix. */
function addFix(label, line) {
	return {
		label,
		apply: (t) => appendLines(t, [line])
	};
}
/** Append several lines. */
function addLinesFix(label, lines) {
	return {
		label,
		apply: (t) => appendLines(t, lines)
	};
}
function groupHasAccess(design, name) {
	return design.grants.some((g) => g.group === name) || design.adminRoles.some((a) => a.group === name);
}
function membersOf(design, groupName) {
	return design.groups.find((g) => g.name === groupName)?.members ?? [];
}
function mfa1(design) {
	if (design.target !== "azure") return [];
	const everyone = design.mfaRules.some((m) => m.subject === "Everyone");
	const covered = new Set(design.mfaRules.map((m) => m.subject.toLowerCase()));
	const out = [];
	for (const g of design.groups) {
		if (!groupHasAccess(design, g.name)) continue;
		if (everyone || covered.has(g.name.toLowerCase())) continue;
		const res = design.grants.find((x) => x.group === g.name)?.resource;
		out.push({
			id: "MFA-1",
			severity: "high",
			message: `${g.name} has access without MFA`,
			reason: `A stolen password is enough to open ${res ?? "its resources"}.`,
			line: g.source.line,
			nodeId: groupNodeId(g.name),
			shortLabel: "no MFA",
			fix: {
				label: `Require MFA for ${g.name}`,
				apply: (t) => appendLines(t, [`${g.name} must use MFA`])
			}
		});
	}
	return out;
}
function mfa2(design) {
	if (design.target !== "azure") return [];
	const out = [];
	for (const m of design.mfaRules) {
		if (m.except.length > 0) continue;
		out.push({
			id: "MFA-2",
			severity: "medium",
			message: `The MFA rule for ${m.subject} has no emergency account`,
			reason: "If MFA breaks, nobody can sign in to repair it. Add two accounts after \"except\".",
			line: m.source.line,
			...m.subject !== "Everyone" ? { nodeId: groupNodeId(m.subject) } : {},
			shortLabel: "no emergency account"
		});
	}
	return out;
}
var WHOLE_SUB_ROLES = /* @__PURE__ */ new Set([
	"owner",
	"contributor",
	"user access administrator"
]);
function role1(design) {
	if (design.target !== "azure") return [];
	const subs = new Set(design.resources.filter((r) => r.kind === "subscription").map((r) => r.name));
	const out = [];
	for (const g of design.grants) {
		if (!subs.has(g.resource) || g.access === "read") continue;
		const role = g.access === "own" ? "Owner" : "Contributor";
		out.push({
			id: "ROLE-1",
			severity: "high",
			message: `${g.group} has ${role} over the whole ${g.resource}`,
			reason: "A subscription-wide role touches every resource; one mistake or breach affects everything.",
			line: g.source.line,
			nodeId: groupNodeId(g.group),
			shortLabel: "owns the subscription"
		});
	}
	for (const a of design.adminRoles) {
		if (!a.scope || !subs.has(a.scope) || !WHOLE_SUB_ROLES.has(a.role.toLowerCase())) continue;
		out.push({
			id: "ROLE-1",
			severity: "high",
			message: `${a.group} has ${a.role} over the whole ${a.scope}`,
			reason: "A subscription-wide role touches every resource; one mistake or breach affects everything.",
			line: a.source.line,
			nodeId: groupNodeId(a.group),
			shortLabel: "subscription-wide role"
		});
	}
	return out;
}
function role2(design) {
	if (design.target !== "azure") return [];
	const admins = design.adminRoles.filter((a) => !a.scope && a.role.toLowerCase() === "global administrator");
	if (admins.length === 0) return [];
	const people = /* @__PURE__ */ new Set();
	for (const a of admins) for (const m of membersOf(design, a.group)) people.add(m.toLowerCase());
	if (people.size < CHECK_LIMITS.GLOBAL_ADMIN_MAX) return [];
	const first = admins[0];
	return [{
		id: "ROLE-2",
		severity: "high",
		message: `${people.size} people are Global Administrator`,
		reason: "Global Administrator can do anything in the tenant. Keep it to a few named people.",
		line: first.source.line,
		nodeId: groupNodeId(first.group),
		shortLabel: "too many admins"
	}];
}
function role3(design) {
	const adminGroupNames = new Set(design.adminRoles.map((a) => a.group));
	const out = [];
	for (const p of design.people) {
		const groups = design.groups.filter((g) => g.members.some((m) => m.toLowerCase() === p.name.toLowerCase()));
		const inAdmin = groups.some((g) => adminGroupNames.has(g.name));
		const inEveryday = groups.some((g) => !adminGroupNames.has(g.name));
		if (inAdmin && inEveryday) out.push({
			id: "ROLE-3",
			severity: "high",
			message: `${cap(p.name)} is in an admin group and an everyday group`,
			reason: "Everyday use of a privileged account widens the blast radius. Use a separate admin account.",
			line: p.source.line,
			nodeId: personNodeId(p.name),
			shortLabel: "admin + everyday"
		});
	}
	return out;
}
function ad1(design) {
	if (design.target !== "onprem") return [];
	const pr = design.passwordRules;
	const weakLen = pr.minLength === void 0 || pr.minLength < CHECK_LIMITS.MIN_PASSWORD_LENGTH;
	const noLock = pr.lockoutThreshold === void 0;
	if (!weakLen && !noLock) return [];
	const issues = [];
	if (pr.minLength === void 0) issues.push("no minimum length is set");
	else if (weakLen) issues.push(`the minimum length is only ${pr.minLength}`);
	if (noLock) issues.push("accounts never lock after wrong guesses");
	return [{
		id: "AD-1",
		severity: "high",
		message: "Password policy is weak",
		reason: `Short or unlimited-guess passwords are easy to crack: ${issues.join(", and ")}.`,
		line: pr.minLengthSource?.line ?? pr.lockoutSource?.line ?? 1,
		shortLabel: "weak passwords",
		fix: {
			label: "Strengthen passwords",
			apply: (t) => {
				let lines = t.split("\n");
				if (pr.minLengthSource && weakLen) lines[pr.minLengthSource.line - 1] = `Passwords must have ${CHECK_LIMITS.MIN_PASSWORD_LENGTH} characters`;
				const toAdd = [];
				if (pr.minLength === void 0) toAdd.push(`Passwords must have ${CHECK_LIMITS.MIN_PASSWORD_LENGTH} characters`);
				if (noLock) toAdd.push("Passwords must lock after 10 tries");
				let out = lines.join("\n");
				if (toAdd.length) out = appendLines(out, toAdd);
				return out;
			}
		}
	}];
}
function ad2(design) {
	if (design.target !== "onprem") return [];
	const out = [];
	for (const g of design.grants) if (/^(everyone|domain users)$/i.test(g.group)) out.push({
		id: "AD-2",
		severity: "high",
		message: `${g.group} can reach ${g.resource}`,
		reason: "Granting a folder to everyone defeats the point of access control.",
		line: g.source.line,
		nodeId: groupNodeId(g.group),
		shortLabel: "too broad"
	});
	else if (g.access === "own") out.push({
		id: "AD-2",
		severity: "high",
		message: `${g.group} can own ${g.resource}`,
		reason: "Full Control lets the group change permissions and delete everything. Use Modify instead.",
		line: g.source.line,
		nodeId: groupNodeId(g.group),
		shortLabel: "owns a folder"
	});
	return out;
}
function ad3(design) {
	if (design.target !== "onprem") return [];
	if (design.ouRules.some((r) => r.kind === "disable-llmnr")) return [];
	return [{
		id: "AD-3",
		severity: "medium",
		message: "LLMNR is still on",
		reason: "LLMNR lets an attacker on the network capture password hashes. Turn it off.",
		line: design.ouRules[0]?.source.line ?? 1,
		shortLabel: "LLMNR on",
		fix: {
			label: "Turn off LLMNR",
			apply: (t) => appendLines(t, ["Workstations must turn off LLMNR"])
		}
	}];
}
function ad4(design) {
	if (design.target !== "onprem") return [];
	const peopleOus = new Set(design.ous.filter((o) => o.holdsPeople).map((o) => o.name));
	const computerKinds = /* @__PURE__ */ new Set([
		"block-usb",
		"disable-llmnr",
		"log-powershell"
	]);
	const out = [];
	for (const r of design.ouRules) if (computerKinds.has(r.kind) && peopleOus.has(r.ou)) out.push({
		id: "AD-4",
		severity: "medium",
		message: `A computer rule points at ${r.ou}, which holds people`,
		reason: "Computer settings do nothing on a unit of people. Put computers in their own unit.",
		line: r.source.line,
		shortLabel: "wrong unit"
	});
	return out;
}
function ad5(design) {
	if (design.target !== "onprem") return [];
	if (design.ouRules.some((r) => r.kind === "log-powershell")) return [];
	return [{
		id: "AD-5",
		severity: "low",
		message: "PowerShell activity is not logged",
		reason: "Logging PowerShell helps you see what an attacker did after the fact.",
		line: design.ouRules[0]?.source.line ?? 1,
		shortLabel: "no PowerShell log",
		fix: {
			label: "Log PowerShell",
			apply: (t) => appendLines(t, ["Workstations must log PowerShell"])
		}
	}];
}
function gen1(design) {
	const out = [];
	for (const g of design.groups) {
		const empty = g.members.length === 0;
		const noAccess = !groupHasAccess(design, g.name);
		if (!empty && !noAccess) continue;
		out.push({
			id: "GEN-1",
			severity: "low",
			message: empty ? `${g.name} has no members` : `${g.name} has no role yet`,
			reason: "Give the group a role, or remove it.",
			line: g.source.line,
			nodeId: groupNodeId(g.name),
			shortLabel: empty ? "empty" : "no role yet"
		});
	}
	return out;
}
function bg1(design) {
	if (design.target !== "azure" || design.emergencyAccounts.length > 0) return [];
	return [{
		id: "BG-1",
		severity: "high",
		message: "There is no emergency access (break-glass) account",
		reason: "If Conditional Access, MFA or federation breaks, a break-glass account is the only way back in. Microsoft recommends two cloud-only accounts.",
		line: design.adminRoles[0]?.source.line ?? 1,
		shortLabel: "no break-glass",
		fix: addLinesFix("Add two emergency accounts", ["break-glass-1 is an emergency account", "break-glass-2 is an emergency account"])
	}];
}
function bg2(design) {
	const n = design.emergencyAccounts.length;
	if (design.target !== "azure" || n === 0 || n >= CHECK_LIMITS.EMERGENCY_ACCOUNTS_MIN) return [];
	return [{
		id: "BG-2",
		severity: "medium",
		message: `Only ${n} emergency account${n === 1 ? "" : "s"} — Microsoft recommends two`,
		reason: "A second break-glass account covers the case where the first is lost or locked out.",
		line: design.emergencyAccounts[0].source.line,
		shortLabel: "one break-glass",
		fix: addFix("Add a second emergency account", "break-glass-2 is an emergency account")
	}];
}
function ca1(design) {
	if (design.target !== "azure" || design.controls["block-legacy"]) return [];
	return [{
		id: "CA-1",
		severity: "high",
		message: "Legacy sign-in is not blocked",
		reason: "Legacy authentication protocols cannot do MFA, so they are the easiest way past it. Block them.",
		line: 1,
		shortLabel: "legacy auth open",
		fix: addFix("Block legacy sign-in", "Block legacy sign-in")
	}];
}
function ca2(design) {
	if (design.target !== "azure" || design.controls["require-compliant-devices"]) return [];
	return [{
		id: "CA-2",
		severity: "low",
		message: "Compliant devices are not required",
		reason: "Requiring a managed, compliant device stops sign-ins from unknown or unhealthy machines.",
		line: 1,
		shortLabel: "any device",
		fix: addFix("Require compliant devices", "Require compliant devices")
	}];
}
function pim1(design) {
	if (design.target !== "azure") return [];
	const out = [];
	for (const a of design.adminRoles) {
		if (a.justInTime) continue;
		out.push({
			id: "PIM-1",
			severity: "medium",
			message: `${a.group} holds ${a.role} permanently`,
			reason: "Grant privileged roles just in time through PIM, so they are only active when needed.",
			line: a.source.line,
			nodeId: groupNodeId(a.group),
			shortLabel: "standing role",
			fix: {
				label: "Make it just-in-time",
				apply: (t) => {
					const lines = t.split("\n");
					const i = a.source.line - 1;
					if (lines[i] !== void 0 && !/just[\s-]in[\s-]time/i.test(lines[i])) lines[i] = lines[i] + " just in time";
					return lines.join("\n");
				}
			}
		});
	}
	return out;
}
function log1(design) {
	if (design.controls["audit-logging"]) return [];
	return [{
		id: "LOG-1",
		severity: "low",
		message: "Audit logging is not turned on",
		reason: "Without an audit trail you cannot see who did what, or investigate an incident afterwards.",
		line: 1,
		shortLabel: "no audit log",
		fix: addFix("Turn on audit logging", "Turn on audit logging")
	}];
}
function storageChecks(design) {
	if (design.target !== "azure") return [];
	const out = [];
	for (const r of design.resources) {
		if (r.kind !== "storage") continue;
		if (r.publicAccess === true) out.push({
			id: "STOR-1",
			severity: "high",
			message: `${r.name} allows public access`,
			reason: "Anonymous public access exposes the data to the whole internet. Block it unless a scenario truly needs it.",
			line: r.source.line,
			nodeId: resourceNodeId(r.name),
			shortLabel: "public access",
			fix: addFix(`Block public access on ${r.name}`, `${r.name} blocks public access`)
		});
		else if (r.publicAccess === void 0) out.push({
			id: "STOR-2",
			severity: "medium",
			message: `${r.name} does not block public access`,
			reason: "Set the storage account to block anonymous public access so a stray container cannot leak.",
			line: r.source.line,
			nodeId: resourceNodeId(r.name),
			shortLabel: "public not blocked",
			fix: addFix(`Block public access on ${r.name}`, `${r.name} blocks public access`)
		});
		if (r.secureTransfer !== true) out.push({
			id: "STOR-3",
			severity: "medium",
			message: `${r.name} does not require secure transfer`,
			reason: "Require HTTPS (secure transfer) so data is encrypted in transit and cannot be read on the wire.",
			line: r.source.line,
			nodeId: resourceNodeId(r.name),
			shortLabel: "no HTTPS",
			fix: addFix(`Require secure transfer on ${r.name}`, `${r.name} requires secure transfer`)
		});
	}
	return out;
}
function cost1(design) {
	if (design.target !== "azure") return [];
	const out = [];
	for (const r of design.resources) {
		if (r.kind !== "resource-group" && r.kind !== "subscription") continue;
		if (r.budget) continue;
		out.push({
			id: "COST-1",
			severity: "low",
			message: `${r.name} has no spend budget`,
			reason: "A budget warns you by email before a resource group or subscription runs up an unexpected bill.",
			line: r.source.line,
			nodeId: resourceNodeId(r.name),
			shortLabel: "no budget",
			fix: addFix(`Add a monthly budget to ${r.name}`, `${r.name} has a monthly budget of $1000, alert at 80%`)
		});
	}
	return out;
}
function lock1(design) {
	if (design.target !== "azure") return [];
	const out = [];
	for (const r of design.resources) {
		if (r.kind !== "resource-group") continue;
		if (r.lock) continue;
		out.push({
			id: "LOCK-1",
			severity: "low",
			message: `${r.name} has no delete lock`,
			reason: "A CanNotDelete lock stops a whole resource group being removed by accident or a bad script.",
			line: r.source.line,
			nodeId: resourceNodeId(r.name),
			shortLabel: "no delete lock",
			fix: addFix(`Lock ${r.name} from deletion`, `lock ${r.name} from deletion`)
		});
	}
	return out;
}
function missingOuRule(design, kind, id, severity, message, reason, shortLabel, fixLine, fixLabel) {
	if (design.target !== "onprem" || design.ouRules.some((r) => r.kind === kind)) return [];
	return [{
		id,
		severity,
		message,
		reason,
		line: design.ouRules[0]?.source.line ?? 1,
		shortLabel,
		fix: addFix(fixLabel, fixLine)
	}];
}
function ad6(design) {
	return missingOuRule(design, "require-smb-signing", "AD-6", "medium", "SMB signing is not required", "Without SMB signing, an attacker on the network can relay or tamper with file-sharing traffic.", "no SMB signing", "Workstations must require SMB signing", "Require SMB signing");
}
function ad7(design) {
	return missingOuRule(design, "use-laps", "AD-7", "medium", "Local administrator passwords are not managed (no LAPS)", "LAPS gives every machine a different, rotated local admin password, so one stolen password cannot open the rest.", "no LAPS", "Workstations must use LAPS", "Use LAPS");
}
function ad8(design) {
	return missingOuRule(design, "restrict-ntlm", "AD-8", "low", "NTLM is not restricted", "NTLM is weak and relayable. Audit it, then restrict it in favour of Kerberos.", "NTLM open", "Workstations must restrict NTLM", "Restrict NTLM");
}
function ad9(design) {
	return missingOuRule(design, "disable-smb1", "AD-9", "low", "SMBv1 is not disabled", "SMBv1 is obsolete and wormable (EternalBlue). Remove it everywhere.", "SMBv1 on", "Workstations must disable SMBv1", "Disable SMBv1");
}
function ad10(design) {
	if (design.target !== "onprem") return [];
	const adminGroupNames = new Set(design.adminRoles.map((a) => a.group));
	const out = [];
	for (const g of design.groups) {
		if (!adminGroupNames.has(g.name) || g.protectedUsers) continue;
		out.push({
			id: "AD-10",
			severity: "medium",
			message: `${g.name} is privileged but not in Protected Users`,
			reason: "The Protected Users group stops privileged credentials from being cached or used with weak protocols on member machines.",
			line: g.source.line,
			nodeId: groupNodeId(g.name),
			shortLabel: "not protected",
			fix: addFix(`Add ${g.name} to Protected Users`, `${g.name} must be protected users`)
		});
	}
	return out;
}
var CHECKS = [
	mfa1,
	mfa2,
	role1,
	role2,
	role3,
	ad1,
	ad2,
	ad3,
	ad4,
	ad5,
	gen1,
	bg1,
	bg2,
	ca1,
	ca2,
	pim1,
	log1,
	storageChecks,
	cost1,
	lock1,
	ad6,
	ad7,
	ad8,
	ad9,
	ad10
];
/** Run every check and return findings, most severe first. */
function runChecks(design) {
	const findings = CHECKS.flatMap((c) => c(design));
	findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.id.localeCompare(b.id) || a.line - b.line);
	return findings;
}
/** Count by severity, for the status card and panel badge. */
function countBySeverity(findings) {
	return {
		high: findings.filter((f) => f.severity === "high").length,
		medium: findings.filter((f) => f.severity === "medium").length,
		low: findings.filter((f) => f.severity === "low").length
	};
}
// src/lib/generate/azure.ts
/** Escape a value for use inside a PowerShell single-quoted string. */
function q$1(s) {
	return s.replace(/'/g, "''");
}
/** A safe PowerShell identifier fragment from an arbitrary name. */
function slug(name) {
	const s = name.replace(/[^A-Za-z0-9]/g, "");
	return s.length ? s : "x";
}
/** A mail nickname: ASCII letters/digits/._- only, Entra caps it at 64. */
function nick(name) {
	const s = name.replace(/[^A-Za-z0-9._-]/g, "");
	return (s.length ? s : "group").slice(0, 60);
}
var groupVar = (name) => `$g_${slug(name)}`;
/** Azure RBAC role for a data-plane / control-plane grant. */
function rbacRole(kind, access) {
	if (kind === "storage") return access === "read" ? "Storage Blob Data Reader" : access === "edit" ? "Storage Blob Data Contributor" : "Storage Blob Data Owner";
	return access === "read" ? "Reader" : access === "edit" ? "Contributor" : "Owner";
}
function azureScript(design) {
	const L = [];
	const domain = design.domain ?? "example.com";
	const date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
	const roleAssignable = new Set(design.adminRoles.filter((a) => !a.scope).map((a) => a.group.toLowerCase()));
	const breakGlass = design.emergencyAccounts.map((e) => e.name);
	L.push("<#");
	L.push("  Microsoft Entra ID / Azure setup script");
	L.push(`  Generated by Cloud setup designer on ${date} for ${domain}.`);
	L.push("");
	L.push("  WHAT THIS DOES");
	L.push("    - Creates the security groups and adds their members.");
	L.push("    - Hardens storage accounts (block public access, require HTTPS).");
	L.push("    - Grants each group its access, as an Azure RBAC role at the right scope.");
	L.push("    - Assigns Entra admin roles (standing, or eligible via PIM for just-in-time).");
	L.push("    - Creates Conditional Access policies for MFA and the tenant controls.");
	L.push("");
	L.push("  BEFORE YOU RUN");
	L.push("    - Read it. Run it first in a test tenant, not in production.");
	L.push("    - Install the modules:  Install-Module Microsoft.Graph -Scope CurrentUser");
	L.push("                            Install-Module Az -Scope CurrentUser");
	L.push("    - You need an account that can manage groups, roles and Conditional Access,");
	L.push("      and Owner/User Access Administrator on the Azure scopes below.");
	L.push("    - Conditional Access and PIM need Microsoft Entra ID P1 / P2.");
	L.push("    - The user accounts (sara@..., etc.) must already exist.");
	L.push("");
	L.push("  New policies are created DISABLED-for-report where noted, so you can review");
	L.push("  them in the portal before turning them on. Nothing here deletes anything.");
	L.push("#>");
	L.push("");
	L.push("$ErrorActionPreference = \"Stop\"");
	L.push("");
	L.push(`$Domain   = '${q$1(domain)}'`);
	L.push("# Resource group that holds the storage accounts below, and a default region.");
	L.push("$ResourceGroup = \"REPLACE-with-your-resource-group\"");
	L.push("$Location      = \"westeurope\"");
	L.push("");
	L.push("# --- 0. Connect ---------------------------------------------------------");
	L.push("Connect-MgGraph -Scopes @(");
	L.push("  \"Group.ReadWrite.All\",");
	L.push("  \"GroupMember.ReadWrite.All\",");
	L.push("  \"User.Read.All\",");
	L.push("  \"RoleManagement.ReadWrite.Directory\",");
	L.push("  \"Policy.ReadWrite.ConditionalAccess\"");
	L.push(")");
	L.push("Connect-AzAccount");
	L.push("");
	L.push("# Resolve a user account name to its object id (expects <name>@$Domain).");
	L.push("function Get-UserId([string]$Name) {");
	L.push("  $upn = \"$Name@$Domain\"");
	L.push("  $u = Get-MgUser -UserId $upn -ErrorAction SilentlyContinue");
	L.push("  if (-not $u) { Write-Warning \"User $upn not found - create it, then re-run.\"; return $null }");
	L.push("  return $u.Id");
	L.push("}");
	L.push("");
	L.push("# --- 1. Security groups and their members -------------------------------");
	for (const g of design.groups) {
		const v = groupVar(g.name);
		const assignable = roleAssignable.has(g.name.toLowerCase());
		L.push(`# ${g.name}`);
		L.push(`${v} = Get-MgGroup -Filter "displayName eq '${q$1(g.name)}'" -ConsistencyLevel eventual -CountVariable c | Select-Object -First 1`);
		L.push(`if (-not ${v}) {`);
		L.push(`  ${v} = New-MgGroup -DisplayName '${q$1(g.name)}' -MailEnabled:$false -SecurityEnabled -MailNickname '${q$1(nick(g.name))}'${assignable ? " -IsAssignableToRole" : ""}`);
		L.push("}");
		if (g.members.length) {
			L.push(`foreach ($m in @(${g.members.map((m) => `'${q$1(m)}'`).join(", ")})) {`);
			L.push("  $id = Get-UserId $m");
			L.push(`  if ($id) { New-MgGroupMember -GroupId ${v}.Id -DirectoryObjectId $id -ErrorAction SilentlyContinue }`);
			L.push("}");
		}
		L.push("");
	}
	const storages = design.resources.filter((r) => r.kind === "storage");
	if (storages.length) {
		L.push("# --- 2. Harden storage accounts -----------------------------------------");
		L.push("# Assumes each account already exists in $ResourceGroup.");
		for (const r of storages) {
			const flags = [];
			flags.push(`-AllowBlobPublicAccess ${r.publicAccess === true ? "$true" : "$false"}`);
			if (r.secureTransfer !== false) flags.push("-EnableHttpsTrafficOnly $true");
			flags.push("-MinimumTlsVersion TLS1_2");
			L.push(`Set-AzStorageAccount -ResourceGroupName $ResourceGroup -Name '${q$1(r.name)}' ${flags.join(" ")}`);
		}
		L.push("");
	}
	const rgs = design.resources.filter((r) => r.kind === "resource-group");
	if (rgs.length) {
		L.push("# --- 3. Resource groups -------------------------------------------------");
		for (const r of rgs) {
			L.push(`if (-not (Get-AzResourceGroup -Name '${q$1(r.name)}' -ErrorAction SilentlyContinue)) {`);
			L.push(`  New-AzResourceGroup -Name '${q$1(r.name)}' -Location $Location`);
			L.push("}");
		}
		L.push("");
	}
	if (design.grants.length) {
		L.push("# --- 4. Grant each group its access (Azure RBAC) ------------------------");
		for (const gr of design.grants) {
			const res = design.resources.find((r) => r.name === gr.resource);
			if (!res) continue;
			const v = groupVar(gr.group);
			const role = rbacRole(res.kind, gr.access);
			L.push(`# ${gr.group} can ${gr.access} ${gr.resource}`);
			if (res.kind === "storage") L.push(`$scope = (Get-AzStorageAccount -ResourceGroupName $ResourceGroup -Name '${q$1(res.name)}').Id`);
			else if (res.kind === "resource-group") L.push(`$scope = (Get-AzResourceGroup -Name '${q$1(res.name)}').ResourceId`);
			else if (res.azureId) L.push(`$scope = '${q$1(res.azureId)}'`);
			else L.push(`$scope = '/subscriptions/REPLACE-with-subscription-id'  # ${q$1(res.name)}`);
			L.push(`New-AzRoleAssignment -ObjectId ${v}.Id -RoleDefinitionName '${q$1(role)}' -Scope $scope -ErrorAction SilentlyContinue`);
			L.push("");
		}
	}
	if (design.adminRoles.length) {
		L.push("# --- 5. Admin roles -----------------------------------------------------");
		for (const a of design.adminRoles) {
			const v = groupVar(a.group);
			if (a.scope) {
				const res = design.resources.find((r) => r.name === a.scope);
				L.push(`# ${a.group} act as ${a.role} on ${a.scope}`);
				if (res && res.kind === "resource-group") L.push(`$scope = (Get-AzResourceGroup -Name '${q$1(a.scope)}').ResourceId`);
				else L.push(`$scope = '${q$1(a.scope)}'  # a /subscriptions/... or resource id`);
				L.push(`New-AzRoleAssignment -ObjectId ${v}.Id -RoleDefinitionName '${q$1(a.role)}' -Scope $scope -ErrorAction SilentlyContinue`);
				if (a.justInTime) {
					L.push("# NOTE: this was marked just-in-time. The line above grants it as a standing");
					L.push("# role. To make it eligible-only (PIM for Azure resources, needs Entra ID P2),");
					L.push("# set it up in the portal: Azure > the scope > Access control (IAM) >");
					L.push("# then Entra PIM > Azure resources > Assignments > Add eligible assignment.");
				}
				L.push("");
				continue;
			}
			L.push(`# ${a.group} act as ${a.role}${a.justInTime ? " (just-in-time, eligible via PIM)" : ""}`);
			L.push(`$roleDef = Get-MgRoleManagementDirectoryRoleDefinition -Filter "displayName eq '${q$1(a.role)}'"`);
			L.push("if (-not $roleDef) { Write-Warning \"Entra role not found: " + q$1(a.role) + "\" }");
			L.push("else {");
			if (a.justInTime) {
				L.push("  $params = @{");
				L.push("    action           = \"adminAssign\"");
				L.push(`    justification    = "Eligible for ${q$1(a.role)} (just-in-time), set up by Cloud setup designer"`);
				L.push("    roleDefinitionId = $roleDef.Id");
				L.push(`    principalId      = ${v}.Id`);
				L.push("    directoryScopeId = \"/\"");
				L.push("    scheduleInfo     = @{");
				L.push("      startDateTime = Get-Date");
				L.push("      expiration    = @{ type = \"noExpiration\" }");
				L.push("    }");
				L.push("  }");
				L.push("  New-MgRoleManagementDirectoryRoleEligibilityScheduleRequest -BodyParameter $params");
			} else L.push(`  New-MgRoleManagementDirectoryRoleAssignment -RoleDefinitionId $roleDef.Id -PrincipalId ${v}.Id -DirectoryScopeId "/"`);
			L.push("}");
			L.push("");
		}
	}
	if (design.mfaRules.length > 0 || design.controls["block-legacy"] || design.controls["require-compliant-devices"]) {
		L.push("# --- 6. Conditional Access ----------------------------------------------");
		L.push("# Break-glass accounts are excluded from every policy so a locked-out");
		L.push("# tenant can still be recovered. They must already exist as cloud-only");
		L.push("# Global Administrators. New policies start in report-only; review them in");
		L.push("# the portal, then set state to \"enabled\".");
		if (breakGlass.length) {
			L.push(`$breakGlass = @(${breakGlass.map((n) => `'${q$1(n)}'`).join(", ")})`);
			L.push("$excludeIds = @($breakGlass | ForEach-Object { Get-UserId $_ } | Where-Object { $_ })");
		} else L.push("$excludeIds = @()  # no break-glass accounts declared - add some before enforcing");
		L.push("");
		const caPolicy = (title, usersBlock, clientAppTypes, controls) => {
			L.push("$params = @{");
			L.push(`  displayName = '${q$1(title)}'`);
			L.push("  state = \"enabledForReportingButNotEnforced\"");
			L.push("  conditions = @{");
			L.push(`    clientAppTypes = @(${clientAppTypes.map((c) => `"${c}"`).join(", ")})`);
			L.push("    applications = @{ includeApplications = @(\"All\") }");
			L.push("    users = @{");
			for (const u of usersBlock) L.push(`      ${u}`);
			L.push("    }");
			L.push("  }");
			L.push(`  grantControls = @{ operator = "OR"; builtInControls = @(${controls.map((c) => `"${c}"`).join(", ")}) }`);
			L.push("}");
			L.push("New-MgIdentityConditionalAccessPolicy -BodyParameter $params");
			L.push("");
		};
		for (const m of design.mfaRules) if (m.subject === "Everyone") caPolicy("Require MFA - all users", ["includeUsers = @(\"All\")", "excludeUsers = $excludeIds"], ["all"], ["mfa"]);
		else {
			const v = groupVar(m.subject);
			caPolicy(`Require MFA - ${m.subject}`, [`includeGroups = @(${v}.Id)`, "excludeUsers = $excludeIds"], ["all"], ["mfa"]);
		}
		if (design.controls["block-legacy"]) caPolicy("Block legacy authentication", ["includeUsers = @(\"All\")", "excludeUsers = $excludeIds"], ["exchangeActiveSync", "other"], ["block"]);
		if (design.controls["require-compliant-devices"]) caPolicy("Require compliant or Entra-joined devices", ["includeUsers = @(\"All\")", "excludeUsers = $excludeIds"], ["all"], ["compliantDevice", "domainJoinedDevice"]);
	}
	if (design.controls["audit-logging"]) {
		L.push("# --- 7. Audit logging ---------------------------------------------------");
		L.push("# Entra keeps sign-in and audit logs by default (30 days). To retain them");
		L.push("# longer you export them to a Log Analytics workspace with a diagnostic");
		L.push("# setting. That needs a workspace, which this design does not name, so set");
		L.push("# it up once in the portal:");
		L.push("#   Entra admin center > Monitoring & health > Diagnostic settings > Add,");
		L.push("#   tick AuditLogs and SignInLogs, send to a Log Analytics workspace.");
		L.push("# Reference: https://learn.microsoft.com/entra/identity/monitoring-health/howto-integrate-activity-logs-with-azure-monitor-logs");
		L.push("");
	}
	const budgeted = design.resources.filter((r) => r.budget);
	const tagged = design.resources.filter((r) => r.tags && Object.keys(r.tags).length);
	const locked = design.resources.filter((r) => r.lock);
	const resourceIdExpr = (r) => {
		if (r.kind === "resource-group") return `(Get-AzResourceGroup -Name '${q$1(r.name)}').ResourceId`;
		if (r.kind === "storage") return `(Get-AzStorageAccount -ResourceGroupName $ResourceGroup -Name '${q$1(r.name)}').Id`;
		if (r.azureId) return `'${q$1(r.azureId)}'`;
		return `'/subscriptions/REPLACE-with-subscription-id'  # ${q$1(r.name)}`;
	};
	if (budgeted.length) {
		L.push("# --- 8. Cost budgets ----------------------------------------------------");
		L.push("# Budgets track spend and email when a threshold is crossed; they do not");
		L.push("# cap or stop spending. Amounts are in the subscription billing currency.");
		L.push("$budgetStart = (Get-Date -Day 1).Date  # first of this month, UTC");
		L.push("");
		for (const r of budgeted) {
			const b = r.budget;
			const grain = b.period === "quarterly" ? "Quarterly" : b.period === "annually" ? "Annually" : "Monthly";
			const key = `alert${b.alertThreshold ?? 80}`;
			const notify = b.alertEmail ? `-ContactEmail '${q$1(b.alertEmail)}'` : "-ContactRole \"Owner\"  # no email given - notify subscription Owners";
			L.push(`# ${r.name}: ${b.period} budget of ${b.amount}`);
			const parts = [
				`New-AzConsumptionBudget -Name '${q$1(slug(r.name))}-budget'`,
				`-Amount ${b.amount}`,
				"-Category Cost",
				`-TimeGrain ${grain}`,
				"-StartDate $budgetStart",
				"-EndDate $budgetStart.AddYears(5)"
			];
			if (r.kind === "resource-group") parts.push(`-ResourceGroupName '${q$1(r.name)}'`);
			parts.push(`-NotificationKey '${key}'`, `-NotificationThreshold ${b.alertThreshold ?? 80}`, "-NotificationEnabled", notify);
			L.push("  " + parts.join(" `\n    "));
			if (r.kind === "subscription") L.push("# (No -ResourceGroupName above, so this budgets the whole current subscription.)");
			L.push("");
		}
	}
	if (tagged.length) {
		L.push("# --- 9. Tags (cost allocation / ownership) ------------------------------");
		L.push("# Merge mode keeps any tags already on the resource.");
		for (const r of tagged) {
			const pairs = Object.entries(r.tags).map(([k, val]) => `'${q$1(k)}' = '${q$1(val)}'`).join("; ");
			L.push(`# ${r.name}`);
			L.push(`$tagId = ${resourceIdExpr(r)}`);
			L.push(`Update-AzTag -ResourceId $tagId -Tag @{ ${pairs} } -Operation Merge`);
			L.push("");
		}
	}
	if (locked.length) {
		L.push("# --- 10. Management locks (applied last) --------------------------------");
		L.push("# CanNotDelete still allows reading and changing; ReadOnly blocks changes too.");
		L.push("# Remove a lock with Remove-AzResourceLock before you intend to delete.");
		for (const r of locked) {
			const level = r.lock === "readonly" ? "ReadOnly" : "CanNotDelete";
			L.push(`# ${r.name}: ${level}`);
			if (r.kind === "resource-group") L.push(`New-AzResourceLock -LockName '${q$1(slug(r.name))}-lock' -LockLevel ${level} -ResourceGroupName '${q$1(r.name)}' -Force`);
			else if (r.kind === "storage") L.push(`New-AzResourceLock -LockName '${q$1(slug(r.name))}-lock' -LockLevel ${level} -ResourceName '${q$1(r.name)}' -ResourceType Microsoft.Storage/storageAccounts -ResourceGroupName $ResourceGroup -Force`);
			else L.push(`New-AzResourceLock -LockName '${q$1(slug(r.name))}-lock' -LockLevel ${level} -Scope ${resourceIdExpr(r)} -Force`);
			L.push("");
		}
	}
	if (design.policies.length) {
		L.push("# --- 11. Azure Policy guardrails ----------------------------------------");
		L.push("# Built-in DENY policies, looked up by display name (no definition GUIDs).");
		L.push("# NOTE: a policy assignment takes effect IMMEDIATELY (there is no report-only");
		L.push("# step like Conditional Access). It blocks non-compliant NEW deployments;");
		L.push("# existing resources are flagged non-compliant but not changed. To limit a");
		L.push("# guardrail to one resource group, set $policyScope to its ResourceId instead.");
		L.push("$policyScope = \"/subscriptions/$((Get-AzContext).Subscription.Id)\"");
		L.push("");
		L.push("function Assign-BuiltinPolicy([string]$DisplayName, [string]$AssignmentName, [hashtable]$Params) {");
		L.push("  $def = Get-AzPolicyDefinition | Where-Object { $_.DisplayName -eq $DisplayName } | Select-Object -First 1");
		L.push("  if (-not $def) { Write-Warning \"Built-in policy not found: $DisplayName\"; return }");
		L.push("  New-AzPolicyAssignment -Name $AssignmentName -Scope $policyScope -PolicyDefinition $def -PolicyParameterObject $Params");
		L.push("}");
		L.push("");
		const psArray = (items) => "@(" + items.map((s) => `'${q$1(s)}'`).join(", ") + ")";
		let locN = 0;
		let vmN = 0;
		for (const p of design.policies) if (p.kind === "allowed-locations") {
			const regions = p.locations.map((l) => l.toLowerCase().replace(/\s+/g, ""));
			const name = `allowed-locations${locN++ ? `-${locN}` : ""}`;
			L.push(`# Only allow resources in: ${p.locations.join(", ")}`);
			L.push(`Assign-BuiltinPolicy 'Allowed locations' '${name}' @{ listOfAllowedLocations = ${psArray(regions)} }`);
			L.push("");
		} else if (p.kind === "require-tag") {
			L.push(`# Require the '${q$1(p.tag)}' tag on every resource`);
			L.push(`Assign-BuiltinPolicy 'Require a tag on resources' 'require-tag-${slug(p.tag)}' @{ tagName = '${q$1(p.tag)}' }`);
			L.push("# Resource GROUPS need the companion built-in \"Require a tag on resource groups\";");
			L.push(`# assign it the same way once you have confirmed its display name:`);
			L.push(`#   Assign-BuiltinPolicy 'Require a tag on resource groups' 'require-rgtag-${slug(p.tag)}' @{ tagName = '${q$1(p.tag)}' }`);
			L.push("");
		} else {
			const name = `allowed-vm-sizes${vmN++ ? `-${vmN}` : ""}`;
			L.push(`# Only allow VM sizes: ${p.sizes.join(", ")}`);
			L.push(`Assign-BuiltinPolicy 'Allowed virtual machine size SKUs' '${name}' @{ listOfAllowedSKUs = ${psArray(p.sizes)} }`);
			L.push("");
		}
	}
	L.push("Write-Host \"Done. Review the new groups, role assignments and Conditional Access policies in the portal before enforcing.\" -ForegroundColor Green");
	L.push("");
	return L.join("\n");
}
// src/lib/generate/onprem.ts
function q(s) {
	return s.replace(/'/g, "''");
}
/** NTFS right for a folder grant. */
function ntfsRight(access) {
	return access === "read" ? "ReadAndExecute" : access === "edit" ? "Modify" : "FullControl";
}
/** A registry-based GPO setting for an OU rule, or null if it is applied another way. */
function regSetting(r) {
	switch (r.kind) {
		case "lock-screen": return {
			key: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System",
			name: "InactivityTimeoutSecs",
			value: (r.minutes ?? 15) * 60,
			label: `Lock the screen after ${r.minutes ?? 15} minutes idle`
		};
		case "block-usb": return {
			key: "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\RemovableStorageDevices",
			name: "Deny_All",
			value: 1,
			label: "Deny access to all removable storage (USB)",
			note: "This blocks every removable class (also CD/DVD). Scope it carefully."
		};
		case "disable-llmnr": return {
			key: "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient",
			name: "EnableMulticast",
			value: 0,
			label: "Turn off multicast name resolution (LLMNR)"
		};
		case "log-powershell": return {
			key: "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\PowerShell\\ScriptBlockLogging",
			name: "EnableScriptBlockLogging",
			value: 1,
			label: "Turn on PowerShell script-block logging",
			note: "This path is for Windows PowerShell 5.1. PowerShell 7 uses ...\\PowerShellCore\\ScriptBlockLogging."
		};
		case "restrict-ntlm": return {
			key: "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Lsa\\MSV1_0",
			name: "RestrictSendingNTLMTraffic",
			value: 1,
			label: "Restrict outgoing NTLM (starts in AUDIT mode)",
			note: "Set to 1 (Audit all) first. After reviewing NTLM events, change to 2 (Deny all) to enforce. This registry value is community-documented, not an official cmdlet page - confirm it against the \"Network security: Restrict NTLM: Outgoing NTLM traffic to remote servers\" security option."
		};
		default: return null;
	}
}
var RULE_WORD = {
	"lock-screen": "lock screen when idle",
	"block-usb": "block USB storage",
	"disable-llmnr": "disable LLMNR",
	"log-powershell": "log PowerShell",
	"require-smb-signing": "require SMB signing",
	"use-laps": "use LAPS for local admin passwords",
	"restrict-ntlm": "restrict NTLM",
	"disable-smb1": "disable SMBv1"
};
function onpremScript(design) {
	const L = [];
	const domain = design.domain ?? "your domain";
	const date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
	const protectedGroups = design.groups.filter((g) => g.protectedUsers).map((g) => g.name);
	L.push("<#");
	L.push("  On-premises Active Directory setup script");
	L.push(`  Generated by Cloud setup designer on ${date} for ${domain}.`);
	L.push("");
	L.push("  WHAT THIS DOES");
	L.push("    - Creates the organizational units (OUs) and the security groups in them.");
	L.push("    - Adds members, and adds the right groups to Protected Users / admin groups.");
	L.push("    - Sets NTFS permissions on the shared folders.");
	L.push("    - Sets the domain password policy.");
	L.push("    - Creates a Group Policy per OU for the workstation-hardening rules.");
	L.push("    - Turns on logon auditing.");
	L.push("");
	L.push("  BEFORE YOU RUN");
	L.push("    - Read it. Run it on a lab domain controller first, never in production.");
	L.push("    - Run it on a domain controller (or a machine with RSAT) as a Domain Admin:");
	L.push("        Import-Module ActiveDirectory, GroupPolicy, SmbShare");
	L.push("    - The user accounts must already exist.");
	L.push("    - Changes to the default domain policy and to Protected Users affect the");
	L.push("      whole domain - test them with a pilot group first.");
	L.push("#>");
	L.push("");
	L.push("$ErrorActionPreference = \"Stop\"");
	L.push("Import-Module ActiveDirectory, GroupPolicy, SmbShare");
	L.push("");
	L.push("$DomainDN = (Get-ADDomain).DistinguishedName   # e.g. DC=ad,DC=corp,DC=local");
	L.push("$NetBios  = (Get-ADDomain).NetBIOSName");
	L.push("");
	L.push("function Get-OuPath([string]$Name) { return \"OU=$Name,$DomainDN\" }");
	L.push("");
	const ouNames = /* @__PURE__ */ new Set();
	for (const o of design.ous) ouNames.add(o.name);
	for (const r of design.ouRules) ouNames.add(r.ou);
	if (ouNames.size) {
		L.push("# --- 1. Organizational units --------------------------------------------");
		for (const name of ouNames) {
			L.push(`if (-not (Get-ADOrganizationalUnit -Filter "name -eq '${q(name)}'" -SearchBase $DomainDN -ErrorAction SilentlyContinue)) {`);
			L.push(`  New-ADOrganizationalUnit -Name '${q(name)}' -Path $DomainDN -ProtectedFromAccidentalDeletion $true`);
			L.push("}");
		}
		L.push("");
	}
	L.push("# --- 2. Security groups and their members -------------------------------");
	for (const g of design.groups) {
		const path = g.ou ? `(Get-OuPath '${q(g.ou)}')` : "$DomainDN";
		L.push(`# ${g.name}${g.ou ? ` (in ${g.ou})` : ""}`);
		L.push(`if (-not (Get-ADGroup -Filter "name -eq '${q(g.name)}'" -ErrorAction SilentlyContinue)) {`);
		L.push(`  New-ADGroup -Name '${q(g.name)}' -GroupScope Global -GroupCategory Security -Path ${path}`);
		L.push("}");
		if (g.members.length) L.push(`Add-ADGroupMember -Identity '${q(g.name)}' -Members ${g.members.map((m) => `'${q(m)}'`).join(", ")}`);
		L.push("");
	}
	if (protectedGroups.length) {
		L.push("# --- 3. Protected Users -------------------------------------------------");
		L.push("# Members get strong credential-theft protection (no NTLM/WDigest caching,");
		L.push("# Kerberos AES only). Never add service or computer accounts, and test with a");
		L.push("# pilot first - a wrong move here can lock admins out. Members need AES keys");
		L.push("# (change very old passwords before adding).");
		for (const name of protectedGroups) L.push(`Add-ADGroupMember -Identity 'Protected Users' -Members '${q(name)}'`);
		L.push("");
	}
	if (design.adminRoles.length) {
		L.push("# --- 4. Admin group membership ------------------------------------------");
		L.push("# Nests each group into a built-in admin group. Domain Admins is extremely");
		L.push("# powerful - keep these groups small and consider Protected Users for them.");
		for (const a of design.adminRoles) {
			L.push(`# ${a.group} act as ${a.role}`);
			L.push(`Add-ADGroupMember -Identity '${q(a.role)}' -Members '${q(a.group)}'`);
		}
		L.push("");
	}
	const grants = design.grants.filter((gr) => {
		const res = design.resources.find((r) => r.name === gr.resource);
		return res && res.kind === "folder";
	});
	if (grants.length) {
		L.push("# --- 5. Shared-folder permissions (NTFS) --------------------------------");
		L.push("# Run on the file server, or where the UNC path is reachable. This adds an");
		L.push("# allow rule without removing the folder's existing permissions.");
		for (const gr of grants) {
			const right = ntfsRight(gr.access);
			L.push(`# ${gr.group} can ${gr.access} ${gr.resource}`);
			L.push(`$acl = Get-Acl '${q(gr.resource)}'`);
			L.push(`$rule = New-Object System.Security.AccessControl.FileSystemAccessRule("$NetBios\\${q(gr.group)}", '${right}', 'ContainerInherit,ObjectInherit', 'None', 'Allow')`);
			L.push("$acl.AddAccessRule($rule)");
			L.push(`Set-Acl -Path '${q(gr.resource)}' -AclObject $acl`);
			L.push("");
		}
	}
	const pw = design.passwordRules;
	if (pw.minLength !== void 0 || pw.history !== void 0 || pw.lockoutThreshold !== void 0) {
		L.push("# --- 6. Domain password policy ------------------------------------------");
		const parts = ["-Identity $DomainDN"];
		if (pw.minLength !== void 0) parts.push(`-MinPasswordLength ${pw.minLength}`);
		if (pw.history !== void 0) parts.push(`-PasswordHistoryCount ${pw.history}`);
		if (pw.lockoutThreshold !== void 0) parts.push(`-LockoutThreshold ${pw.lockoutThreshold}`);
		L.push(`Set-ADDefaultDomainPasswordPolicy ${parts.join(" ")}`);
		L.push("");
	}
	const byOu = /* @__PURE__ */ new Map();
	for (const r of design.ouRules) {
		const arr = byOu.get(r.ou) ?? [];
		arr.push(r);
		byOu.set(r.ou, arr);
	}
	if (byOu.size) {
		L.push("# --- 7. Workstation-hardening Group Policy ------------------------------");
		for (const [ou, rules] of byOu) {
			const gpo = `${ou} hardening`;
			L.push(`# ${ou}: ${rules.map((r) => RULE_WORD[r.kind]).join(", ")}`);
			L.push(`$gpo = Get-GPO -Name '${q(gpo)}' -ErrorAction SilentlyContinue`);
			L.push(`if (-not $gpo) { $gpo = New-GPO -Name '${q(gpo)}' }`);
			L.push(`New-GPLink -Name '${q(gpo)}' -Target (Get-OuPath '${q(ou)}') -ErrorAction SilentlyContinue | Out-Null`);
			for (const r of rules) {
				const reg = regSetting(r);
				if (reg) {
					if (reg.note) L.push(`# ${reg.note}`);
					L.push(`Set-GPRegistryValue -Name '${q(gpo)}' -Key '${reg.key}' -ValueName '${reg.name}' -Type DWord -Value ${reg.value}  # ${reg.label}`);
				} else if (r.kind === "require-smb-signing") {
					L.push("# Require SMB signing - a machine setting; apply to the OU's computers");
					L.push("# (startup script or config management), not a GPO registry value:");
					L.push("#   Set-SmbServerConfiguration -RequireSecuritySignature $true -Confirm:$false");
				} else if (r.kind === "disable-smb1") {
					L.push("# Disable SMBv1 - a machine setting; apply to the OU's computers:");
					L.push("#   Set-SmbServerConfiguration -EnableSMB1Protocol $false -Confirm:$false");
					L.push("#   (Leave SMBv2/SMBv3 enabled - disabling them breaks file sharing.)");
				} else if (r.kind === "use-laps") {
					L.push("# Windows LAPS - manages local admin passwords. One-time + per-OU:");
					L.push("#   Update-LapsADSchema                       # once per forest (Schema Admin)");
					L.push(`#   Set-LapsADComputerSelfPermission -Identity (Get-OuPath '${q(ou)}')`);
					L.push("#   Then enable the LAPS policy (backup to AD, password age) by GPO.");
				}
			}
			L.push("");
		}
	}
	if (design.controls["audit-logging"]) {
		L.push("# --- 8. Logon auditing --------------------------------------------------");
		L.push("# Advanced audit policy. On a DC, prefer setting these in the Default Domain");
		L.push("# Controllers Policy, and enable \"Audit: Force audit policy subcategory");
		L.push("# settings\" so they are not overwritten by legacy policy.");
		L.push("auditpol /set /subcategory:\"Logon\"          /success:enable /failure:enable");
		L.push("auditpol /set /subcategory:\"Logoff\"         /success:enable");
		L.push("auditpol /set /subcategory:\"Account Lockout\" /failure:enable");
		L.push("");
	}
	L.push("Write-Host \"Done. Review the new OUs, groups, folder permissions and GPOs before relying on them.\" -ForegroundColor Green");
	L.push("");
	return L.join("\n");
}
// src/lib/generate/document.ts
function accessVerb(a) {
	return a === "read" ? "read" : a === "edit" ? "read and change" : "fully control";
}
function list(names) {
	if (names.length === 0) return "no one yet";
	if (names.length === 1) return names[0];
	return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}
var RESOURCE_WORD = {
	storage: "storage account",
	"resource-group": "resource group",
	subscription: "subscription",
	folder: "shared folder"
};
function azureDocument(design) {
	const D = [];
	const domain = design.domain ?? "your tenant";
	const date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
	D.push(`# Access setup for ${domain}`);
	D.push("");
	D.push(`This explains, in plain language, the Microsoft Entra ID (Azure) access setup described on ${date}. A companion PowerShell script applies exactly what is written here. Read this first and confirm it matches what you intend.`);
	D.push("");
	D.push("## Who gets access");
	D.push("");
	if (design.groups.length === 0) D.push("No groups are defined yet.");
	else {
		D.push("Access is given to groups, not to individuals. The groups are:");
		D.push("");
		for (const g of design.groups) D.push(`- **${g.name}** — ${list(g.members)}.`);
	}
	D.push("");
	D.push("## What each group can reach");
	D.push("");
	if (design.grants.length === 0 && design.adminRoles.length === 0) D.push("No access has been granted yet.");
	else {
		for (const gr of design.grants) {
			const res = design.resources.find((r) => r.name === gr.resource);
			const word = res ? RESOURCE_WORD[res.kind] ?? "resource" : "resource";
			D.push(`- **${gr.group}** can ${accessVerb(gr.access)} the ${word} \`${gr.resource}\`.`);
		}
		for (const a of design.adminRoles) if (a.scope) D.push(`- **${a.group}** can act as **${a.role}** on \`${a.scope}\`.`);
		else if (a.justInTime) D.push(`- **${a.group}** can become **${a.role}** only when needed (just-in-time). They are *eligible* for the role and activate it for a short window, rather than holding it all the time — a safer default for powerful roles.`);
		else D.push(`- **${a.group}** hold the **${a.role}** admin role.`);
	}
	D.push("");
	D.push("## Sign-in security");
	D.push("");
	if (design.mfaRules.length === 0) D.push("- No multi-factor authentication (MFA) requirement is set. Consider requiring MFA for everyone.");
	else for (const m of design.mfaRules) {
		const who = m.subject === "Everyone" ? "Everyone" : `Members of **${m.subject}**`;
		const except = m.except.length ? ` Excepted: ${list(m.except)} (break-glass accounts).` : "";
		D.push(`- ${who} must pass MFA to sign in.${except}`);
	}
	if (design.emergencyAccounts.length) D.push(`- Break-glass accounts (${list(design.emergencyAccounts.map((e) => e.name))}) are deliberately excluded from the sign-in policies, so the tenant can be recovered if a policy locks everyone else out. Keep their credentials sealed and monitored.`);
	if (design.controls["block-legacy"]) D.push("- Legacy sign-in methods (older mail protocols that cannot do MFA) are blocked.");
	if (design.controls["require-compliant-devices"]) D.push("- Sign-in is allowed only from compliant or Entra-joined (managed) devices.");
	if (design.controls["audit-logging"]) D.push("- Audit and sign-in logs are kept for review (set up log export once, in the portal).");
	D.push("");
	const budgeted = design.resources.filter((r) => r.budget);
	const locked = design.resources.filter((r) => r.lock);
	const tagged = design.resources.filter((r) => r.tags && Object.keys(r.tags).length);
	if (budgeted.length || locked.length || tagged.length) {
		D.push("## Cost and governance");
		D.push("");
		for (const r of budgeted) {
			const b = r.budget;
			const alert = b.alertThreshold !== void 0 ? ` An alert is sent at ${b.alertThreshold}% of that${b.alertEmail ? `, by email to ${b.alertEmail}` : ", to the subscription owners"}.` : "";
			D.push(`- **\`${r.name}\`** has a ${b.period} spending budget of ${b.amount}.${alert} A budget tracks and warns about spend; it does not cap it.`);
		}
		for (const r of locked) {
			const what = r.lock === "readonly" ? "cannot be changed or deleted" : "cannot be deleted";
			D.push(`- **\`${r.name}\`** is locked so it ${what} by accident. (Remove the lock first when you really mean to.)`);
		}
		for (const r of tagged) {
			const pairs = Object.entries(r.tags).map(([k, v]) => `${k} = ${v}`).join(", ");
			D.push(`- **\`${r.name}\`** is tagged (${pairs}) for cost allocation and ownership.`);
		}
		D.push("");
	}
	if (design.policies.length) {
		D.push("## Guardrails (Azure Policy)");
		D.push("");
		D.push("These rules stop non-compliant resources from being created in the first place. They apply immediately once assigned (there is no review-first mode):");
		D.push("");
		for (const p of design.policies) if (p.kind === "allowed-locations") D.push(`- Resources may only be created in: **${p.locations.join(", ")}**.`);
		else if (p.kind === "require-tag") D.push(`- Every resource must carry a **\`${p.tag}\`** tag, or it is refused.`);
		else D.push(`- Virtual machines may only use these sizes: **${p.sizes.join(", ")}**.`);
		D.push("");
	}
	D.push("## How it is applied");
	D.push("");
	D.push("The script uses Microsoft’s official tools:");
	D.push("");
	D.push("- **Microsoft Graph PowerShell** creates the groups, adds members, assigns Entra admin roles, and creates the Conditional Access (sign-in) policies.");
	D.push("- **Azure PowerShell (Az)** hardens the storage accounts, grants each group its access as a role at the right scope, and sets any cost budgets, tags and locks.");
	D.push("");
	D.push("New sign-in policies are created in **report-only** mode first, so you can see who they would affect before turning them on.");
	D.push("");
	D.push("## Before you turn it on");
	D.push("");
	D.push("- Run it in a **test tenant** first, never straight into production.");
	D.push("- Make sure the user accounts already exist.");
	D.push("- Confirm at least two **break-glass** Global Administrator accounts exist and are excluded from the policies.");
	D.push("- Review each Conditional Access policy in report-only mode, then switch it to enforced.");
	D.push("");
	return D.join("\n");
}
function onpremDocument(design) {
	const D = [];
	const domain = design.domain ?? "your domain";
	const date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
	D.push(`# Access setup for ${domain}`);
	D.push("");
	D.push(`This explains, in plain language, the on-premises Active Directory setup described on ${date}. A companion PowerShell script applies it. Read this first and confirm it matches what you intend.`);
	D.push("");
	D.push("## Who gets access");
	D.push("");
	if (design.groups.length === 0) D.push("No groups are defined yet.");
	else {
		D.push("Access is given to groups, placed in organizational units (OUs):");
		D.push("");
		for (const g of design.groups) {
			const where = g.ou ? ` _(in ${g.ou})_` : "";
			D.push(`- **${g.name}**${where} — ${list(g.members)}.`);
		}
	}
	D.push("");
	D.push("## What each group can reach");
	D.push("");
	if (design.grants.length === 0 && design.adminRoles.length === 0) D.push("No access has been granted yet.");
	else {
		for (const gr of design.grants) D.push(`- **${gr.group}** can ${accessVerb(gr.access)} the shared folder \`${gr.resource}\`.`);
		for (const a of design.adminRoles) D.push(`- **${a.group}** are added to **${a.role}**.`);
	}
	D.push("");
	D.push("## Hardening");
	D.push("");
	const protectedGroups = design.groups.filter((g) => g.protectedUsers).map((g) => g.name);
	if (protectedGroups.length) D.push(`- ${list(protectedGroups)} are added to **Protected Users**, which blocks credential caching and forces modern Kerberos — a strong protection for admin accounts. (Never add service or computer accounts; test first.)`);
	const pw = design.passwordRules;
	if (pw.minLength !== void 0) D.push(`- Passwords must be at least **${pw.minLength} characters**${pw.history !== void 0 ? `, and the last ${pw.history} can’t be reused` : ""}.`);
	if (pw.lockoutThreshold !== void 0) D.push(`- Accounts lock after **${pw.lockoutThreshold} wrong password attempts**.`);
	const byOu = /* @__PURE__ */ new Map();
	for (const r of design.ouRules) {
		const arr = byOu.get(r.ou) ?? [];
		arr.push(RULE_WORD[r.kind]);
		byOu.set(r.ou, arr);
	}
	for (const [ou, rules] of byOu) D.push(`- Computers in **${ou}** are set to: ${list(rules)}.`);
	if (design.controls["audit-logging"]) D.push("- Logon events are audited for review.");
	if (protectedGroups.length === 0 && byOu.size === 0 && pw.minLength === void 0) D.push("No extra hardening is set yet.");
	D.push("");
	D.push("## How it is applied");
	D.push("");
	D.push("The script uses Microsoft’s official tools: the **ActiveDirectory** module (OUs, groups, members, password policy), the **GroupPolicy** module (the per-OU hardening policies), and **SMB/LAPS** settings applied to the affected computers.");
	D.push("");
	D.push("A few steps are left as marked manual notes because they need something beyond this design — LAPS policy, the enforce step for NTLM (it starts in audit mode), and deploying the SMB settings to the right machines.");
	D.push("");
	D.push("## Before you turn it on");
	D.push("");
	D.push("- Run it on a **lab domain controller** first, never straight into production.");
	D.push("- Make sure the user accounts already exist.");
	D.push("- Test **Protected Users** and the **password policy** with a pilot group — both affect the whole domain.");
	D.push("- Review the NTLM audit events before switching NTLM from audit to deny.");
	D.push("");
	return D.join("\n");
}
// src/lib/generate/index.ts
/** The setup script + explaining document for a design. */
function artifactsFor(design, title) {
	const base = (title || "setup").replace(/[^a-z0-9]+/gi, "-").toLowerCase().replace(/^-+|-+$/g, "") || "setup";
	if (design.target === "azure") return {
		script: azureScript(design),
		scriptName: `${base}-azure-setup.ps1`,
		document: azureDocument(design),
		documentName: `${base}-explained.md`
	};
	return {
		script: onpremScript(design),
		scriptName: `${base}-ad-setup.ps1`,
		document: onpremDocument(design),
		documentName: `${base}-explained.md`
	};
}
// src/lib/state/app.svelte.ts
var STORAGE_TEXT = "csd.text";
var STORAGE_TITLE = "csd.title";
var STORAGE_THEME = "csd.theme";
var AppState = class {
	text = DEFAULT_EXAMPLE.text;
	title = DEFAULT_EXAMPLE.title;
	theme = "light";
	/** The person whose reach is highlighted in the diagram (signature feature). */
	selectedPerson = null;
	/** The editor line a diagram box maps to (1-based), for box→editor selection. */
	activeLine = null;
	/** Bumped on structural changes (example load / target switch) to refit the diagram. */
	fitNonce = 0;
	restored = false;
	constructor() {
		this.restore();
	}
	#parsed = derived(() => parse(this.text));
	get parsed() {
		return this.#parsed();
	}
	set parsed($$value) {
		return this.#parsed($$value);
	}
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
	#findings = derived(() => this.parsed.errors.length > 0 ? [] : runChecks(this.parsed.design));
	get findings() {
		return this.#findings();
	}
	set findings($$value) {
		return this.#findings($$value);
	}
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
	applyFix(fix) {
		this.text = fix.apply(this.text);
	}
	setText(t) {
		this.text = t;
	}
	loadExample(ex) {
		this.text = ex.text;
		this.title = ex.title;
		this.selectedPerson = null;
		this.fitNonce++;
	}
	/** Switch target by rewriting the first line; never deletes the rest of the text. */
	setTarget(t) {
		if (this.target === t) return;
		const keyword = t === "azure" ? "Azure" : "On-premises";
		const domain = this.design.domain;
		const header = domain ? `${keyword} ${domain}` : keyword;
		const lines = this.text.split(/\r?\n/);
		const firstStmt = lines.findIndex((l) => l.replace(/\/\/.*$/, "").trim() !== "");
		if (firstStmt === -1) {
			this.text = header + "\n";
			return;
		}
		const firstWord = lines[firstStmt].replace(/\/\/.*$/, "").trim().split(/\s+/)[0]?.toLowerCase();
		if (firstWord === "azure" || firstWord === "on-premises") lines[firstStmt] = header;
		else lines.splice(firstStmt, 0, header);
		this.text = lines.join("\n");
		this.fitNonce++;
	}
	toggleTheme() {
		this.theme = this.theme === "light" ? "dark" : "light";
	}
	/** Load persisted state from localStorage (browser only). Runs in the constructor. */
	restore() {
		if (typeof localStorage === "undefined") {
			this.restored = true;
			return;
		}
		const t = localStorage.getItem(STORAGE_TEXT);
		if (t !== null) this.text = t;
		const title = localStorage.getItem(STORAGE_TITLE);
		if (title !== null) this.title = title;
		const theme = localStorage.getItem(STORAGE_THEME);
		if (theme === "light" || theme === "dark") this.theme = theme;
		this.restored = true;
	}
	/** Persist current state. Call from an effect. No-op until restore has run. */
	persist() {
		if (!this.restored || typeof localStorage === "undefined") return;
		localStorage.setItem(STORAGE_TEXT, this.text);
		localStorage.setItem(STORAGE_TITLE, this.title);
		localStorage.setItem(STORAGE_THEME, this.theme);
	}
};
var app = new AppState();
// src/lib/components/TopBar.svelte
function TopBar($$renderer, $$props) {
	$$renderer.component(($$renderer) => {
		let examplesOpen = false;
		const artifacts = derived(() => app.artifacts);
		const downloadTitle = derived(() => app.hasErrors ? "Fix the errors to download" : "Download the setup script and document");
		$$renderer.push(`<header class="topbar svelte-yic9pk"><div class="brand svelte-yic9pk"><svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="2" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2"></rect><rect x="19" y="19" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2"></rect><path d="M13 7h9v12" fill="none" stroke="currentColor" stroke-width="2"></path></svg> <span class="name svelte-yic9pk">Cloud setup designer</span> <span class="divider svelte-yic9pk" aria-hidden="true"></span> <span class="title quiet svelte-yic9pk">${escape_html(app.title)}</span></div> <div class="actions svelte-yic9pk"><div class="seg svelte-yic9pk" role="group" aria-label="Target"><button${attr_class(clsx(["seg-btn", { active: app.target === "azure" }]), "svelte-yic9pk")}${attr("aria-pressed", app.target === "azure")}>Azure</button> <button${attr_class(clsx(["seg-btn", { active: app.target === "onprem" }]), "svelte-yic9pk")}${attr("aria-pressed", app.target === "onprem")}>On-premises</button></div> <div class="menu svelte-yic9pk"><button class="linkbtn svelte-yic9pk"${attr("aria-expanded", examplesOpen)}>Examples</button> `);
		$$renderer.push("<!--[-1-->");
		$$renderer.push(`<!--]--></div> <a class="linkbtn svelte-yic9pk" href="/docs">Docs</a> <button class="linkbtn svelte-yic9pk" disabled="" title="Arrives in step 6">Connect AI</button> <button class="linkbtn svelte-yic9pk" disabled="" title="Arrives in a later step">Share</button> <button class="icon svelte-yic9pk" title="Toggle theme" aria-label="Toggle theme"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"></circle><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"></path></svg></button> <button class="btn btn-filled download svelte-yic9pk"${attr("disabled", app.hasErrors || !artifacts(), true)}${attr("title", downloadTitle())}>Download</button></div></header>`);
	});
}
// src/lib/editor/language.ts
/**
* Design-aware syntax highlighting. We parse the whole document, learn which
* names are groups / resources / people / OUs, and colour each token by its
* kind — using the four reserved colours only for those four kinds.
*/
var ACCESS = /* @__PURE__ */ new Set([
	"read",
	"edit",
	"own"
]);
var RULE_SUBJECTS = /* @__PURE__ */ new Set(["passwords"]);
var KEYWORDS = /* @__PURE__ */ new Set([
	...RESERVED_WORDS,
	"read",
	"edit",
	"own",
	"use",
	"as"
]);
var RES_VERBS = /* @__PURE__ */ new Set([
	"allows",
	"blocks",
	"requires"
]);
var CONTROL_LINES = /* @__PURE__ */ new Set([
	"block legacy sign-in",
	"block legacy signin",
	"block legacy authentication",
	"require compliant devices",
	"require device compliance",
	"use just-in-time admin",
	"use just in time admin",
	"use pim",
	"turn on audit logging",
	"enable audit logging"
]);
function wordTokens(line) {
	const out = [];
	const re = /\S+/g;
	let m;
	while (m = re.exec(line)) out.push({
		text: m[0],
		start: m.index
	});
	return out;
}
function classifyDoc(doc) {
	const { design } = parse(doc);
	const groups = new Set(design.groups.map((g) => g.name.toLowerCase()));
	const resources = new Set(design.resources.map((r) => r.name.toLowerCase()));
	const people = new Set(design.people.map((p) => p.name.toLowerCase()));
	const toks = [];
	const lines = doc.split("\n");
	let offset = 0;
	let firstStmtSeen = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const lineStart = offset;
		offset += line.length + 1;
		if (line.trim() === "") continue;
		const cIdx = line.indexOf("//");
		const code = cIdx === -1 ? line : line.slice(0, cIdx);
		if (cIdx !== -1) toks.push({
			from: lineStart + cIdx,
			to: lineStart + line.length,
			cls: "cm-t-comment"
		});
		if (code.trim() === "") continue;
		const words = wordTokens(code);
		const isTargetLine = !firstStmtSeen && (words[0]?.text.toLowerCase() === "azure" || words[0]?.text.toLowerCase() === "on-premises");
		firstStmtSeen = true;
		const isRuleLine = words.some((w) => w.text.toLowerCase() === "must");
		const isControlLine = CONTROL_LINES.has(words.map((w) => w.text.toLowerCase()).join(" "));
		const resVerbIdx = words.findIndex((w) => RES_VERBS.has(w.text.toLowerCase()));
		let afterMust = false;
		for (let w = 0; w < words.length; w++) {
			const word = words[w];
			const lower = word.text.toLowerCase();
			const from = lineStart + word.start;
			const to = from + word.text.length;
			let cls = "";
			if (isTargetLine && w === 0) cls = "cm-t-target";
			else if (isTargetLine) cls = "";
			else if (isControlLine) cls = "cm-t-rule";
			else if (groups.has(lower)) cls = "cm-t-group";
			else if (resources.has(lower)) cls = "cm-t-resource";
			else if (people.has(lower)) cls = "cm-t-person";
			else if (/^\d+$/.test(word.text)) cls = "cm-t-number";
			else if (resVerbIdx !== -1 && w >= resVerbIdx) cls = "cm-t-rule";
			else if (lower === "must") {
				afterMust = true;
				cls = "cm-t-rule";
			} else if (isRuleLine && afterMust && !RULE_SUBJECTS.has(lower)) cls = "cm-t-rule";
			else if (KEYWORDS.has(lower) || ACCESS.has(lower)) cls = "cm-t-keyword";
			if (cls) toks.push({
				from,
				to,
				cls
			});
		}
	}
	toks.sort((a, b) => a.from - b.from || a.to - b.to);
	return toks;
}
function buildDecorations(view) {
	const builder = new RangeSetBuilder();
	const toks = classifyDoc(view.state.doc.toString());
	for (const t of toks) if (t.to > t.from) builder.add(t.from, t.to, Decoration.mark({ class: t.cls }));
	return builder.finish();
}
ViewPlugin.fromClass(class {
	decorations;
	constructor(view) {
		this.decorations = buildDecorations(view);
	}
	update(u) {
		if (u.docChanged) this.decorations = buildDecorations(u.view);
	}
}, { decorations: (v) => v.decorations });
linter((view) => {
	const doc = view.state.doc;
	const { errors } = parse(doc.toString());
	const diagnostics = [];
	for (const e of errors) {
		if (e.line < 1 || e.line > doc.lines) continue;
		const line = doc.line(e.line);
		const from = Math.min(line.from + Math.max(0, e.col - 1), line.to);
		const match = doc.sliceString(from, line.to).match(/^\S+/);
		const to = match ? from + match[0].length : line.to;
		diagnostics.push({
			from,
			to: Math.max(to, from + 1),
			severity: "error",
			message: e.suggestion ? `${e.message}\n${e.suggestion}` : e.message
		});
	}
	return diagnostics;
});
// src/lib/components/EditorPane.svelte
function EditorPane($$renderer, $$props) {
	$$renderer.component(($$renderer) => {
		EditorView.theme({
			"&": {
				height: "100%",
				backgroundColor: "var(--panel)",
				color: "var(--text)",
				fontSize: "var(--fs-14)"
			},
			".cm-scroller": {
				fontFamily: "var(--font-mono)",
				lineHeight: "1.7"
			},
			".cm-content": { caretColor: "var(--text)" },
			".cm-gutters": {
				backgroundColor: "var(--panel)",
				color: "var(--quiet)",
				border: "none",
				paddingRight: "8px"
			},
			".cm-activeLineGutter, .cm-activeLine": { backgroundColor: "var(--panel-2)" },
			".cm-cursor": { borderLeftColor: "var(--text)" },
			"&.cm-focused": { outline: "none" },
			".cm-t-comment": {
				color: "var(--quiet)",
				fontStyle: "italic"
			},
			".cm-t-target": {
				color: "var(--text)",
				fontWeight: "600"
			},
			".cm-t-group": { color: "var(--group)" },
			".cm-t-resource": { color: "var(--resource)" },
			".cm-t-person": { color: "var(--person)" },
			".cm-t-rule": { color: "var(--rule)" },
			".cm-t-keyword": { color: "var(--text)" },
			".cm-t-number": { color: "var(--text)" }
		});
		$$renderer.push(`<div class="editor svelte-1k5e2g5"></div>`);
	});
}
// src/lib/layout/svg.ts
var LIGHT = {
	bg: "#f4f6f8",
	panel: "#ffffff",
	text: "#16202b",
	quiet: "#5a6775",
	line: "#d5dce3",
	group: "#1f5fbf",
	resource: "#0e7c66",
	rule: "#8a4fbe",
	person: "#5a6775",
	high: "#c0362c",
	medium: "#9a5b00",
	low: "#5a6775",
	eMember: "#97a3b0",
	eRead: "#0e7c66",
	eEdit: "#b4690e",
	eOwn: "#c0362c",
	eAdmin: "#8a4fbe"
};
var DARK = {
	bg: "#0f1720",
	panel: "#16202b",
	text: "#e6ebf0",
	quiet: "#9aa7b4",
	line: "#2c3a49",
	group: "#6aa6f5",
	resource: "#3cbe99",
	rule: "#c49bec",
	person: "#9aa7b4",
	high: "#e8766c",
	medium: "#d1933f",
	low: "#9aa7b4",
	eMember: "#64717f",
	eRead: "#3cbe99",
	eEdit: "#d1933f",
	eOwn: "#e8766c",
	eAdmin: "#c49bec"
};
/** Connector colour by relationship / access level — the legend's key. */
var EDGE_LEGEND = [
	{
		key: "eMember",
		label: "Member of"
	},
	{
		key: "eRead",
		label: "Can read"
	},
	{
		key: "eEdit",
		label: "Can edit"
	},
	{
		key: "eOwn",
		label: "Owns / full"
	},
	{
		key: "eAdmin",
		label: "Admin / acts as"
	}
];
function legendColor(key, theme) {
	const p = theme === "dark" ? DARK : LIGHT;
	return p[key] ?? p.line;
}
function edgeColor(e, p) {
	if (e.rel === "member") return p.eMember;
	if (e.rel === "admin") return p.eAdmin;
	const a = (e.access ?? "").toLowerCase();
	if (/read|view|list|get/.test(a)) return p.eRead;
	if (/edit|write|contribut|modif|change|update/.test(a)) return p.eEdit;
	if (/own|full|manage|admin|delete/.test(a)) return p.eOwn;
	return p.eRead;
}
var SEV_WORD = {
	high: "High",
	medium: "Medium",
	low: "Low"
};
function sevColor(s, p) {
	return s === "high" ? p.high : s === "medium" ? p.medium : p.low;
}
function esc(s) {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function kindColor(kind, p) {
	if (kind === "group" || kind === "admin") return p.group;
	if (kind === "resource") return p.resource;
	if (kind === "password") return p.rule;
	return p.person;
}
function icon(kind, x, y, color) {
	const s = (b) => `<g transform="translate(${x},${y})" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${b}</g>`;
	switch (kind) {
		case "person": return s(`<circle cx="10" cy="7" r="3.2"/><path d="M4 16c0-3.3 2.7-5 6-5s6 1.7 6 5"/>`);
		case "group":
		case "admin": return s(`<circle cx="7.5" cy="7" r="2.8"/><path d="M2.5 16c0-2.8 2.2-4.3 5-4.3"/><circle cx="13.5" cy="8" r="2.4"/><path d="M10 16c0-2.5 1.9-4 4-4s4 1.5 4 4"/>`);
		case "resource": return s(`<path d="M2.5 5.5h4l1.5 2h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1z"/>`);
		case "password": return s(`<rect x="4.5" y="9" width="11" height="7.5" rx="1.2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>`);
	}
}
function node(n, p, dim, selected, mark) {
	const color = kindColor(n.kind, p);
	const op = dim ? .28 : 1;
	const markColor = mark ? sevColor(mark.severity, p) : color;
	const stroke = selected ? p.text : mark ? markColor : color;
	const sw = selected ? 2.2 : mark ? 1.8 : 1.4;
	const twoLine = n.sublabel !== void 0;
	const labelY = twoLine ? n.y + n.h / 2 - 4 : n.y + n.h / 2 + 1;
	let out = `<g opacity="${op}">`;
	out += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="5" fill="${p.panel}" stroke="${stroke}" stroke-width="${sw}"/>`;
	out += icon(n.kind, n.x + 12, n.y + (n.h - 20) / 2, color);
	out += `<text x="${n.x + 40}" y="${labelY}" font-family="'IBM Plex Mono', monospace" font-size="13" font-weight="600" fill="${p.text}" dominant-baseline="middle">${esc(n.label)}</text>`;
	if (twoLine) out += `<text x="${n.x + 40}" y="${n.y + n.h / 2 + 12}" font-family="'IBM Plex Sans', sans-serif" font-size="11.5" fill="${p.quiet}" dominant-baseline="middle">${esc(n.sublabel)}</text>`;
	if (mark) {
		out += `<circle cx="${n.x}" cy="${n.y}" r="5.5" fill="${markColor}" stroke="${p.panel}" stroke-width="1.5"/>`;
		out += `<text x="${n.x + 2}" y="${n.y + n.h + 13}" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="${markColor}">${esc(SEV_WORD[mark.severity])} · ${esc(mark.label)}</text>`;
	}
	if (n.mfa) {
		const bx = n.x + n.w - 46;
		const by = n.y - 11;
		out += `<g opacity="${op}"><rect x="${bx}" y="${by}" width="52" height="20" rx="10" fill="${p.rule}"/>`;
		out += `<rect x="${bx + 10}" y="${by + 7}" width="7" height="6" rx="1" fill="none" stroke="#fff" stroke-width="1.2"/><path d="M${bx + 11.5} ${by + 7}v-1.5a2 2 0 0 1 4 0V7" fill="none" stroke="#fff" stroke-width="1.2"/>`;
		out += `<text x="${bx + 22}" y="${by + 10}" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="#fff" dominant-baseline="middle">MFA</text></g>`;
	}
	out += `</g>`;
	return out;
}
function edge(e, p, dim, animate) {
	const color = edgeColor(e, p);
	const op = dim ? .14 : animate ? 1 : .85;
	const sw = animate ? 2.6 : 1.7;
	const pts = e.points;
	const d = pts.length >= 4 ? `M${pts[0].x} ${pts[0].y} C${pts[1].x} ${pts[1].y} ${pts[2].x} ${pts[2].y} ${pts[3].x} ${pts[3].y}` : pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x} ${pt.y}`).join(" ");
	let out = `<g opacity="${op}">`;
	out += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"${animate ? " class=\"flow\"" : ""}/>`;
	if (e.label && !dim) {
		const w = e.label.length * 6.4 + 18;
		const fill = animate ? color : p.panel;
		const tcol = animate ? "#fff" : color;
		out += `<rect x="${e.labelX - w / 2}" y="${e.labelY - 10}" width="${w}" height="20" rx="10" fill="${fill}" stroke="${color}" stroke-width="1"/>`;
		out += `<text x="${e.labelX}" y="${e.labelY}" text-anchor="middle" font-family="'IBM Plex Sans', sans-serif" font-size="11.5" font-weight="${animate ? 600 : 500}" fill="${tcol}" dominant-baseline="middle">${esc(e.label)}</text>`;
	}
	out += `</g>`;
	return out;
}
function frame(f, p) {
	let out = `<g>`;
	out += `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" rx="8" fill="none" stroke="${p.line}" stroke-width="1.4" stroke-dasharray="4 4"/>`;
	out += `<text x="${f.x + 12}" y="${f.y + 15}" font-family="'IBM Plex Mono', monospace" font-size="12.5" font-weight="600" fill="${p.text}">${esc(f.label)}</text>`;
	if (f.badge) {
		const w = f.badge.length * 6.6 + 16;
		const bx = f.x + f.w - w - 10;
		out += `<rect x="${bx}" y="${f.y + 4}" width="${w}" height="20" rx="10" fill="${p.rule}"/>`;
		out += `<text x="${bx + w / 2}" y="${f.y + 15}" text-anchor="middle" font-family="'IBM Plex Sans', sans-serif" font-size="11" font-weight="600" fill="#fff">${esc(f.badge)}</text>`;
	}
	if (f.empty) out += `<text x="${f.x + 12}" y="${f.y + f.h / 2 + 8}" font-family="'IBM Plex Sans', sans-serif" font-size="12" fill="${p.quiet}">Empty for now. Move your computers here.</text>`;
	out += `</g>`;
	return out;
}
function renderModel(model, opts = {}) {
	const p = opts.theme === "dark" ? DARK : LIGHT;
	const hn = opts.highlightNodes;
	const he = opts.highlightEdges;
	const vb = opts.viewBox ?? `0 0 ${model.width} ${model.height}`;
	let body = "";
	if (opts.background) {
		body += `<rect x="0" y="0" width="${model.width}" height="${model.height}" fill="${p.bg}"/>`;
		body += `<pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${p.line}"/></pattern>`;
		body += `<rect x="0" y="0" width="${model.width}" height="${model.height}" fill="url(#dots)"/>`;
	}
	const anim = opts.animateEdges;
	for (const f of model.frames) body += frame(f, p);
	const plain = model.edges.filter((e) => !(anim?.has(e.id) ?? false));
	const live = model.edges.filter((e) => anim?.has(e.id) ?? false);
	for (const e of plain) body += edge(e, p, he ? !he.has(e.id) : false, false);
	for (const e of live) body += edge(e, p, false, true);
	for (const n of model.nodes) body += node(n, p, hn ? !hn.has(n.id) : false, opts.selected === n.id, opts.findingMarks?.get(n.id));
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${model.width}" height="${model.height}" font-family="'IBM Plex Sans', sans-serif"><style>@keyframes dash{to{stroke-dashoffset:-24}}.flow{stroke-dasharray:7 5;animation:dash .5s linear infinite}</style>${body}</svg>`;
}
// src/lib/components/DiagramPane.svelte
function DiagramPane($$renderer, $$props) {
	$$renderer.component(($$renderer) => {
		let lastValid = layout(app.design);
		const model = derived(() => app.hasErrors ? lastValid : layout(app.design));
		const selectedId = derived(() => app.selectedPerson ? `p:${app.selectedPerson.toLowerCase()}` : null);
		const highlight = derived(() => {
			if (!selectedId()) return null;
			if (!model().nodes.some((n) => n.id === selectedId())) return null;
			return reachFrom(model(), selectedId());
		});
		const summary = derived(() => app.selectedPerson ? reachSummary(app.design, app.selectedPerson) : "");
		let hovered = null;
		const hover = derived(() => {
			return null;
		});
		const checksLabel = derived(() => {
			const c = app.findingCounts;
			return [
				c.high && `${c.high} high`,
				c.medium && `${c.medium} medium`,
				c.low && `${c.low} low`
			].filter(Boolean).join(", ");
		});
		const findingMarks = derived(() => {
			const m = /* @__PURE__ */ new Map();
			for (const f of app.findings) {
				if (!f.nodeId) continue;
				const cur = m.get(f.nodeId);
				if (!cur || SEVERITY_ORDER[f.severity] < SEVERITY_ORDER[cur.severity]) m.set(f.nodeId, {
					severity: f.severity,
					label: f.shortLabel ?? f.id
				});
			}
			return m;
		});
		const active = derived(() => hover() ?? highlight());
		const svgHtml = derived(() => renderModel(model(), {
			theme: app.theme,
			...active() ? {
				highlightNodes: active().nodes,
				highlightEdges: active().edges
			} : {},
			...hover() ? { animateEdges: hover().edges } : {},
			selected: selectedId(),
			findingMarks: findingMarks()
		}));
		let vb = {
			x: 0,
			y: 0,
			w: 1e3,
			h: 700
		};
		let fitW = 1e3;
		const zoomPct = derived(() => Math.round(fitW / vb.w * 100));
		$$renderer.push(`<div class="pane svelte-2ffek3"><div class="colheads svelte-2ffek3"><span>People</span><span>Groups</span><span>What they can reach</span></div> <div${attr_class(clsx(["canvas", hovered]), "svelte-2ffek3")} role="application" aria-label="Access diagram">`);
		if (app.hasErrors) $$renderer.push(`<!--[0--><div class="banner svelte-2ffek3">${escape_html(app.errors.length)} line${escape_html(app.errors.length === 1 ? "" : "s")} have errors. This is the last diagram that
        worked.</div>`);
		else $$renderer.push("<!--[-1-->");
		$$renderer.push(`<!--]--> `);
		if (app.selectedPerson) $$renderer.push(`<!--[0--><div class="summary svelte-2ffek3"><span>${escape_html(summary())}</span> <button class="clear svelte-2ffek3">Clear (Esc)</button></div>`);
		else $$renderer.push("<!--[-1-->");
		$$renderer.push(`<!--]--> <div class="svgwrap svelte-2ffek3">${html(svgHtml())}</div> <div class="legend svelte-2ffek3"><!--[-->`);
		const each_array = ensure_array_like(EDGE_LEGEND);
		for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
			let item = each_array[$$index];
			$$renderer.push(`<span class="lg svelte-2ffek3"><i${attr_style(`background:${stringify(legendColor(item.key, app.theme))}`)} class="svelte-2ffek3"></i>${escape_html(item.label)}</span>`);
		}
		$$renderer.push(`<!--]--> <span class="hint svelte-2ffek3">Hover a box to trace its access</span></div> <div class="controls svelte-2ffek3"><div class="zoom svelte-2ffek3"><button aria-label="Zoom out" class="svelte-2ffek3">−</button> <span class="svelte-2ffek3">${escape_html(zoomPct())}%</span> <button aria-label="Zoom in" class="svelte-2ffek3">+</button></div> <button class="btn">Fit</button> <button class="btn">Export SVG</button></div> <div class="status svelte-2ffek3"><div class="card svelte-2ffek3"><div class="k quiet svelte-2ffek3">Domain</div><div class="v svelte-2ffek3">${escape_html(app.design.domain ?? "—")}</div></div> <div class="card svelte-2ffek3"><div class="k quiet svelte-2ffek3">Drawn</div> <div class="v svelte-2ffek3">${escape_html(app.design.people.length)} people, ${escape_html(app.design.groups.length)} groups</div></div> <div class="card svelte-2ffek3"><div class="k quiet svelte-2ffek3">Checks</div> <div class="v svelte-2ffek3">`);
		if (app.hasErrors) $$renderer.push(`<!--[0-->Paused, ${escape_html(app.errors.length)} errors`);
		else if (app.findings.length) $$renderer.push(`<!--[1-->${escape_html(checksLabel())}`);
		else $$renderer.push(`<!--[-1-->No problems`);
		$$renderer.push(`<!--]--></div></div></div></div></div>`);
	});
}
// src/lib/components/BottomPanel.svelte
function BottomPanel($$renderer, $$props) {
	$$renderer.component(($$renderer) => {
		let collapsed = false;
		const errors = derived(() => app.errors);
		const findings = derived(() => app.findings);
		const counts = derived(() => app.findingCounts);
		const SEV_WORD = {
			high: "High",
			medium: "Medium",
			low: "Low"
		};
		derived(() => app.artifacts);
		$$renderer.push(`<section${attr_class(clsx(["panel", { collapsed }]), "svelte-h7mui7")}><div class="tabs svelte-h7mui7"><button${attr_class(clsx(["tab", { active: true }]), "svelte-h7mui7")}>`);
		if (app.hasErrors) $$renderer.push(`<!--[0--><span class="err svelte-h7mui7">Errors</span><span class="count err-count svelte-h7mui7">${escape_html(errors().length)}</span>`);
		else if (findings().length) $$renderer.push(`<!--[1-->Checks<span class="count checks-count svelte-h7mui7">${escape_html(findings().length)}</span>`);
		else $$renderer.push(`<!--[-1-->Checks`);
		$$renderer.push(`<!--]--></button> <button${attr_class(clsx(["tab", { active: false }]), "svelte-h7mui7")}>Script</button> <button${attr_class(clsx(["tab", { active: false }]), "svelte-h7mui7")}>Document</button> <span class="spacer svelte-h7mui7"></span> `);
		if (app.hasErrors) $$renderer.push(`<!--[0--><span class="hint quiet svelte-h7mui7">Fix the errors to download.</span>`);
		else $$renderer.push("<!--[-1-->");
		$$renderer.push(`<!--]--> <button class="linkbtn svelte-h7mui7">${escape_html("Hide")}</button></div> `);
		$$renderer.push(`<!--[0--><div class="body svelte-h7mui7">`);
		$$renderer.push("<!--[0-->");
		if (app.hasErrors) {
			$$renderer.push(`<!--[0--><ul class="rows svelte-h7mui7"><!--[-->`);
			const each_array = ensure_array_like(errors());
			for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
				let e = each_array[$$index];
				$$renderer.push(`<li class="row svelte-h7mui7"><button class="lineref svelte-h7mui7">Line ${escape_html(e.line)}</button> <div class="rowtext"><div class="rowtitle svelte-h7mui7">${escape_html(e.message)}</div> `);
				if (e.suggestion) $$renderer.push(`<!--[0--><div class="rowdesc quiet svelte-h7mui7">${escape_html(e.suggestion)}</div>`);
				else $$renderer.push("<!--[-1-->");
				$$renderer.push(`<!--]--></div></li>`);
			}
			$$renderer.push(`<!--]--></ul>`);
		} else if (findings().length) {
			$$renderer.push(`<!--[1--><div class="summary svelte-h7mui7">`);
			if (counts().high) $$renderer.push(`<!--[0--><span class="pill high svelte-h7mui7">${escape_html(counts().high)} high</span>`);
			else $$renderer.push("<!--[-1-->");
			$$renderer.push(`<!--]--> `);
			if (counts().medium) $$renderer.push(`<!--[0--><span class="pill medium svelte-h7mui7">${escape_html(counts().medium)} medium</span>`);
			else $$renderer.push("<!--[-1-->");
			$$renderer.push(`<!--]--> `);
			if (counts().low) $$renderer.push(`<!--[0--><span class="pill low svelte-h7mui7">${escape_html(counts().low)} low</span>`);
			else $$renderer.push("<!--[-1-->");
			$$renderer.push(`<!--]--></div> <ul class="rows svelte-h7mui7"><!--[-->`);
			const each_array_1 = ensure_array_like(findings());
			for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
				let f = each_array_1[$$index_1];
				$$renderer.push(`<li class="row svelte-h7mui7"><button${attr_class(`lineref sev-${stringify(f.severity)}`, "svelte-h7mui7")}><span${attr_class(`dot sev-bg-${stringify(f.severity)}`, "svelte-h7mui7")}></span>Line ${escape_html(f.line)}</button> <div class="rowtext"><div class="rowtitle svelte-h7mui7">${escape_html(f.message)} <span${attr_class(`sev sev-${stringify(f.severity)}`, "svelte-h7mui7")}>${escape_html(SEV_WORD[f.severity])}</span> <span class="checkid svelte-h7mui7">${escape_html(f.id)}</span></div> <div class="rowdesc quiet svelte-h7mui7">${escape_html(f.reason)}</div></div> `);
				if (f.fix) $$renderer.push(`<!--[0--><button class="fixbtn svelte-h7mui7">${escape_html(f.fix.label)}</button>`);
				else $$renderer.push("<!--[-1-->");
				$$renderer.push(`<!--]--></li>`);
			}
			$$renderer.push(`<!--]--></ul>`);
		} else $$renderer.push(`<!--[-1--><p class="empty quiet svelte-h7mui7">No problems found. Your setup looks safe.</p>`);
		$$renderer.push(`<!--]-->`);
		$$renderer.push(`<!--]--></div>`);
		$$renderer.push(`<!--]--></section>`);
	});
}
// src/routes/+page.svelte
function _page($$renderer, $$props) {
	$$renderer.component(($$renderer) => {
		let leftPct = 40;
		$$renderer.push(`<div class="app svelte-1uha8ag">`);
		TopBar($$renderer, {});
		$$renderer.push(`<!----> <div class="split svelte-1uha8ag"${attr_style(`grid-template-columns: ${stringify(leftPct)}% 6px 1fr;`)}><div class="left svelte-1uha8ag"><div class="toolbar svelte-1uha8ag"><div class="tools svelte-1uha8ag"><button class="t svelte-1uha8ag" disabled="" title="Arrives later">Insert a line</button> <button class="t svelte-1uha8ag" disabled="" title="Arrives later">Import</button> <button class="t svelte-1uha8ag" disabled="" title="Arrives later">Export</button></div> <span class="saved quiet svelte-1uha8ag">Saved in this browser</span></div> <div class="editorwrap svelte-1uha8ag">`);
		EditorPane($$renderer, {});
		$$renderer.push(`<!----></div> <div class="aibox svelte-1uha8ag"><div><div class="aibox-title svelte-1uha8ag">Rather describe it in your own words?</div> <div class="quiet aibox-sub svelte-1uha8ag">Connect your own AI and it writes the lines for you.</div></div> <button class="btn" disabled="" title="Arrives in step 6">Connect your AI</button></div></div>  <div class="divider svelte-1uha8ag" role="separator" aria-orientation="vertical" tabindex="0"></div> <div class="right svelte-1uha8ag">`);
		DiagramPane($$renderer, {});
		$$renderer.push(`<!----></div></div> `);
		BottomPanel($$renderer, {});
		$$renderer.push(`<!----></div>`);
	});
}
export { _page as default };

//# sourceMappingURL=_page.svelte.js.map