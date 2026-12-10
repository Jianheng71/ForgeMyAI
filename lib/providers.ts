/**
 * Multi-provider Coach abstraction.
 *
 * The Coach is the "teacher" model that designs the persona and writes the
 * training data. It can be any provider the user brings a key for. Keys are
 * supplied per-request and never stored or logged server-side.
 */

export const PROVIDERS = [
  'gemini',
  'openai',
  'claude',
  'deepseek',
  'openrouter',
  'custom',
] as const;

export type ProviderId = (typeof PROVIDERS)[number];

export interface ProviderConfig {
  id: ProviderId;
  label: string;
  defaultModel: string;
  placeholder: string;
  keyHint: string;
  envVar: string;
  getKeyUrl: string;
  /** Whether the user can override the model name. */
  editableModel: boolean;
  /** Whether the user must supply a base URL. */
  needsBaseUrl: boolean;
}

export const PROVIDER_CONFIG: Record<ProviderId, ProviderConfig> = {
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    defaultModel: 'gemini-2.0-flash',
    placeholder: 'AIza...',
    keyHint: 'Starts with AIza',
    envVar: 'GEMINI_API_KEY',
    getKeyUrl: 'https://aistudio.google.com/apikey',
    editableModel: true,
    needsBaseUrl: false,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    placeholder: 'sk-...',
    keyHint: 'Starts with sk-',
    envVar: 'OPENAI_API_KEY',
    getKeyUrl: 'https://platform.openai.com/api-keys',
    editableModel: true,
    needsBaseUrl: false,
  },
  claude: {
    id: 'claude',
    label: 'Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    placeholder: 'sk-ant-...',
    keyHint: 'Starts with sk-ant-',
    envVar: 'ANTHROPIC_API_KEY',
    getKeyUrl: 'https://console.anthropic.com/settings/keys',
    editableModel: true,
    needsBaseUrl: false,
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    placeholder: 'sk-...',
    keyHint: 'DeepSeek API key',
    envVar: 'DEEPSEEK_API_KEY',
    getKeyUrl: 'https://platform.deepseek.com/api_keys',
    editableModel: true,
    needsBaseUrl: false,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'openai/gpt-4o-mini',
    placeholder: 'sk-or-...',
    keyHint: 'OpenRouter key (any model)',
    envVar: 'OPENROUTER_API_KEY',
    getKeyUrl: 'https://openrouter.ai/keys',
    editableModel: true,
    needsBaseUrl: false,
  },
  custom: {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    defaultModel: '',
    placeholder: 'your-api-key',
    keyHint: 'Key for your endpoint',
    envVar: '',
    getKeyUrl: '',
    editableModel: true,
    needsBaseUrl: true,
  },
};

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value);
}

export function defaultModelFor(provider: ProviderId): string {
  return PROVIDER_CONFIG[provider].defaultModel;
}

export function readServerKey(provider: ProviderId): string {
  const envVar = PROVIDER_CONFIG[provider].envVar;
  if (!envVar) return '';
  return (process.env[envVar] ?? '').trim();
}

/** Cheap shape hint (not a security check). Empty = no opinion. */
export function looksLikeKey(provider: ProviderId, key: string): boolean {
  const k = key.trim();
  if (!k) return false;
  switch (provider) {
    case 'gemini':
      return k.startsWith('AIza') && k.length > 20;
    case 'openai':
      return k.startsWith('sk-') && k.length > 20;
    case 'claude':
      return k.startsWith('sk-ant-') && k.length > 20;
    case 'deepseek':
      return k.startsWith('sk-') && k.length > 10;
    case 'openrouter':
      return k.startsWith('sk-') && k.length > 10;
    case 'custom':
      return k.length > 6; // custom endpoints vary wildly
  }
}

/** Never show the full key. */
export function maskApiKey(key: string): string {
  const t = key.trim();
  if (!t) return '';
  if (t.length <= 8) return `${t.slice(0, 2)}...`;
  return `${t.slice(0, 4)}...${t.slice(-4)}`;
}

export interface CallOptions {
  provider: ProviderId;
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  timeoutMs?: number;
  baseUrl?: string; // custom provider
}

function trimBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RETRYABLE_STATUS = new Set([408, 500, 502, 503, 504]);

/** Carries the HTTP status so callers can classify invalid keys vs. rate limits. */
export class ProviderHttpError extends Error {
  readonly status: number;
  readonly provider: ProviderId;
  readonly bodyText: string;
  constructor(message: string, status: number, provider: ProviderId, bodyText = '') {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.provider = provider;
    this.bodyText = bodyText;
  }
}

export function isInvalidKeyError(error: unknown): boolean {
  if (!(error instanceof ProviderHttpError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  const hay = `${error.message} ${error.bodyText}`.toLowerCase();
  return (
    /invalid api[ _-]?key|api[ _-]?key not valid|incorrect api key|authentication|unauthorized|invalid x-api-key|invalid_api_key/.test(
      hay,
    )
  );
}

function parseJsonSafe(text: string): Record<string, unknown> | null {
  try {
    const p: unknown = JSON.parse(text);
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  provider: ProviderId,
): Promise<unknown> {
  const MAX_ATTEMPTS = 2;
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt < MAX_ATTEMPTS) {
        await sleep(1_000);
        continue;
      }
      throw lastError;
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const parsed = parseJsonSafe(text);
      // best-effort message extraction across providers
      let msg = '';
      if (parsed) {
        const err = parsed.error as Record<string, unknown> | string | undefined;
        if (typeof err === 'string') msg = err;
        else if (err && typeof err === 'object' && typeof err.message === 'string') msg = err.message;
        else if (typeof parsed.message === 'string') msg = parsed.message;
      }
      const httpErr = new ProviderHttpError(
        msg ? `${provider} API error ${response.status}: ${msg}` : `${provider} API error ${response.status}`,
        response.status,
        provider,
        text.slice(0, 500),
      );
      lastError = httpErr;

      if (response.status === 429 && attempt < MAX_ATTEMPTS) {
        await sleep(5_000);
        continue;
      }
      if (RETRYABLE_STATUS.has(response.status) && attempt < MAX_ATTEMPTS) {
        await sleep(1_000);
        continue;
      }
      throw httpErr;
    }

    const data = await response.json().catch(() => null);
    if (data === null) {
      lastError = new Error(`${provider} returned an unreadable response`);
      if (attempt < MAX_ATTEMPTS) {
        await sleep(1_000);
        continue;
      }
      throw lastError;
    }
    return data;
  }

  throw lastError ?? new Error(`${provider} request failed`);
}

async function callGemini(opts: CallOptions): Promise<string> {
  const model = opts.model || defaultModelFor('gemini');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const data = (await postJson(
    url,
    { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
    {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
      generationConfig: {
        temperature: opts.temperature ?? 0.8,
        maxOutputTokens: opts.maxTokens ?? 4096,
        ...(opts.json ? { responseMimeType: 'application/json' } : {}),
      },
    },
    opts.timeoutMs ?? 45_000,
    'gemini',
  )) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    promptFeedback?: { blockReason?: string };
  };

  if (data.promptFeedback?.blockReason) {
    throw new Error(`Gemini blocked the request (${data.promptFeedback.blockReason})`);
  }
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
  if (!text) throw new Error('Gemini returned an empty response');
  return text;
}

async function callOpenAICompatible(
  opts: CallOptions,
  baseUrl: string,
  provider: ProviderId,
  extraHeaders: Record<string, string> = {},
): Promise<string> {
  const model = opts.model || defaultModelFor(provider);
  const url = `${trimBaseUrl(baseUrl)}/chat/completions`;
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.prompt },
    ],
    temperature: opts.temperature ?? 0.8,
    max_tokens: opts.maxTokens ?? 4096,
  };
  // OpenAI-style json mode (supported by OpenAI, DeepSeek, many compatible endpoints;
  // harmlessly ignored by some - we still do our own JSON repair).
  if (opts.json && provider !== 'openrouter') {
    body.response_format = { type: 'json_object' };
  }

  const data = (await postJson(
    url,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.apiKey}`,
      ...extraHeaders,
    },
    body,
    opts.timeoutMs ?? 45_000,
    provider,
  )) as { choices?: { message?: { content?: string | null } }[] };

  const text = (data.choices?.[0]?.message?.content ?? '').trim();
  if (!text) throw new Error(`${PROVIDER_CONFIG[provider].label} returned an empty response`);
  return text;
}

async function callClaude(opts: CallOptions): Promise<string> {
  const model = opts.model || defaultModelFor('claude');
  const url = 'https://api.anthropic.com/v1/messages';
  const data = (await postJson(
    url,
    {
      'Content-Type': 'application/json',
      'x-api-key': opts.apiKey,
      'anthropic-version': '2023-06-01',
    },
    {
      model,
      max_tokens: opts.maxTokens ?? 4096,
      system: opts.system,
      messages: [{ role: 'user', content: opts.prompt }],
      temperature: opts.temperature ?? 0.8,
    },
    opts.timeoutMs ?? 45_000,
    'claude',
  )) as { content?: { type: string; text?: string }[] };

  const text = (data.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
    .trim();
  if (!text) throw new Error('Claude returned an empty response');
  return text;
}

/** Single entry point: call any supported Coach provider and return its text. */
export async function callCoachProvider(opts: CallOptions): Promise<string> {
  switch (opts.provider) {
    case 'gemini':
      return callGemini(opts);
    case 'openai':
      return callOpenAICompatible(opts, 'https://api.openai.com/v1', 'openai');
    case 'deepseek':
      return callOpenAICompatible(opts, 'https://api.deepseek.com/v1', 'deepseek');
    case 'openrouter':
      return callOpenAICompatible(opts, 'https://openrouter.ai/api/v1', 'openrouter', {
        'HTTP-Referer': 'https://forgemyai.vercel.app',
        'X-Title': 'ForgeMyAI',
      });
    case 'claude':
      return callClaude(opts);
    case 'custom': {
      const base = trimBaseUrl(opts.baseUrl || '');
      if (!base) throw new Error('Custom provider needs a Base URL');
      return callOpenAICompatible(opts, base, 'custom');
    }
  }
}
