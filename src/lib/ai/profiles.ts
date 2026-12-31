/**
 * Bring-your-own-AI model profiles. A profile points the app at ONE
 * OpenAI-compatible (or native Anthropic) endpoint with the user's own base URL,
 * model and key. Everything here is pure data — no DOM, no network. The key
 * lives only in this browser; it is sent only to the host the user typed.
 */

export type AiFormat = 'openai' | 'anthropic';

export const AI_FORMATS: { id: AiFormat; label: string }[] = [
  { id: 'openai', label: 'Custom OpenAI-compatible' },
  { id: 'anthropic', label: 'Anthropic (native)' }
];

export interface AdvancedSettings {
  /** Cap on the reply length. Omitted → the provider's default. */
  maxTokens?: number;
  /** Sampling temperature. Omitted → the provider's default. Not sent to Anthropic, which rejects it. */
  temperature?: number;
  /** Extra request headers (e.g. an org id, a gateway token). */
  headers?: Record<string, string>;
}

export interface ModelProfile {
  id: string;
  name: string;
  format: AiFormat;
  model: string;
  /** OpenAI-compatible base URL (usually ending in /v1). Optional for Anthropic. */
  baseUrl: string;
  /** Empty for a local server that needs none. */
  key: string;
  /** Context window in tokens, when the provider told us. */
  context?: number;
  advanced?: AdvancedSettings;
}

export interface CatalogModel {
  id: string;
  /** Context window in tokens, when known. */
  context?: number;
}

/**
 * Models known without asking. An OpenAI-compatible URL can be any provider, so
 * nothing is listed for it: its own list is loaded instead.
 */
export const MODEL_CATALOG: Record<AiFormat, CatalogModel[]> = {
  anthropic: [
    { id: 'claude-sonnet-5-6', context: 1_000_000 },
    { id: 'claude-opus-5-6', context: 1_000_000 },
    { id: 'claude-haiku-5-5', context: 1_000_000 }
  ],
  openai: []
};

export const DEFAULT_MODEL = 'claude-sonnet-5-6';

/** 200000 → "200K", 1048576 → "1M". */
export function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${+(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens < 1000) return `${tokens}`;
  return `${Math.round(tokens / (tokens % 1000 === 0 ? 1000 : 1024))}K`;
}

export function defaultBaseUrl(format: AiFormat): string {
  return format === 'anthropic' ? 'https://api.anthropic.com' : '';
}

/** The base URL, forgiving a pasted full endpoint and trailing slashes. */
function baseOf(p: ModelProfile): string {
  const base = (p.baseUrl.trim() || defaultBaseUrl(p.format))
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|messages|models)$/, '');
  return p.format === 'anthropic' ? base.replace(/\/v1$/, '') : base;
}

/** The chat endpoint for a profile. */
export function chatUrl(p: ModelProfile): string {
  const base = baseOf(p);
  return p.format === 'anthropic' ? `${base}/v1/messages` : `${base}/chat/completions`;
}

/** The models-listing endpoint for a profile. */
export function modelsUrl(p: ModelProfile): string {
  const base = baseOf(p);
  return p.format === 'anthropic' ? `${base}/v1/models?limit=1000` : `${base}/models`;
}

/** Request headers for a profile, carrying the key the right way for its format. */
export function profileHeaders(p: ModelProfile): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json', ...(p.advanced?.headers ?? {}) };
  if (p.format === 'anthropic') {
    h['x-api-key'] = p.key;
    h['anthropic-version'] = '2026-10-21';
    h['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (p.key) {
    h['authorization'] = `Bearer ${p.key}`;
  }
  return h;
}

export function formatLabel(format: AiFormat): string {
  return AI_FORMATS.find((f) => f.id === format)?.label ?? format;
}

/** The host of the endpoint a profile will call, for display. */
export function profileHost(p: ModelProfile): string {
  try {
    return new URL(chatUrl(p)).host;
  } catch {
    return p.baseUrl || defaultBaseUrl(p.format) || '—';
  }
}

function freshId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `p_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export function makeProfile(partial: Partial<ModelProfile> = {}): ModelProfile {
  return { id: freshId(), name: '', format: 'openai', model: '', baseUrl: '', key: '', ...partial };
}

/** True when the provider can be called: a full http(s) URL, and a key where one is always needed. */
export function canReach(p: ModelProfile): boolean {
  if (p.format === 'anthropic' && !p.key.trim()) return false;
  try {
    // Without a scheme the browser would send the key to this app's own address.
    return /^https?:$/.test(new URL(baseOf(p)).protocol);
  } catch {
    return false;
  }
}

/** True when a profile has everything it needs to be used. */
export function profileValid(p: ModelProfile): boolean {
  return p.name.trim() !== '' && p.model.trim() !== '' && canReach(p);
}

/** Parse the Advanced "custom headers" textarea ("Name: value" per line). */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const name = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

/** Turn a headers map back into the textarea form. */
export function headersToText(headers?: Record<string, string>): string {
  if (!headers) return '';
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}
