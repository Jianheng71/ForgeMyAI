import { NextResponse } from 'next/server';
import { CoachGenerationError, CoachKeyError, generateMorePairs, generatePersona } from '@/lib/coach';
import { isProviderId, ProviderId, PROVIDER_CONFIG } from '@/lib/providers';
import { asPersona } from '@/lib/payload';
import {
  BASE_MODELS,
  BaseModel,
  CreateInput,
  LANGUAGES,
  Language,
  PERSONALITIES,
  Personality,
} from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const INVALID_KEY_MESSAGE = 'Your key is invalid. Check it or remove the key to use Demo Mode.';
const FAILED_MESSAGE = 'Generation failed, try again';

/**
 * Read the BYOK key for the selected provider.
 * Backward compat: `x-gemini-key` is still honored for Gemini.
 * Generic headers: `x-coach-key` + `x-coach-provider`.
 */
function readKey(request: Request, provider: ProviderId, body: Record<string, unknown>): string | undefined {
  const generic = request.headers.get('x-coach-key')?.trim();
  if (generic) return generic;
  if (provider === 'gemini') {
    const legacy = request.headers.get('x-gemini-key')?.trim();
    if (legacy) return legacy;
  }
  // Also accept provider-specific header names (x-openai-key, x-claude-key, ...).
  const specific = request.headers.get(`x-${provider}-key`)?.trim();
  if (specific) return specific;
  // Body fallback (never logged).
  if (typeof body.apiKey === 'string' && body.apiKey.trim()) return body.apiKey.trim();
  return undefined;
}

function readProvider(request: Request, body: Record<string, unknown>): ProviderId {
  const fromHeader = request.headers.get('x-coach-provider')?.trim();
  if (isProviderId(fromHeader)) return fromHeader;
  if (isProviderId(body.provider)) return body.provider;
  // Backward compat: a gemini key header with no provider means gemini.
  if (request.headers.get('x-gemini-key')?.trim()) return 'gemini';
  return 'gemini';
}

function readModel(request: Request, body: Record<string, unknown>, provider: ProviderId): string {
  const fromHeader = request.headers.get('x-coach-model')?.trim();
  if (fromHeader) return fromHeader;
  if (typeof body.model === 'string' && body.model.trim()) return body.model.trim();
  return PROVIDER_CONFIG[provider].defaultModel;
}

function readBaseUrl(request: Request, body: Record<string, unknown>): string | undefined {
  const fromHeader = request.headers.get('x-coach-base-url')?.trim();
  if (fromHeader) return fromHeader;
  if (typeof body.baseUrl === 'string' && body.baseUrl.trim()) return body.baseUrl.trim();
  return undefined;
}

function errorResponse(caught: unknown): NextResponse {
  if (caught instanceof CoachKeyError) {
    return NextResponse.json({ error: caught.message || INVALID_KEY_MESSAGE }, { status: 400 });
  }
  if (caught instanceof CoachGenerationError) {
    return NextResponse.json({ error: FAILED_MESSAGE }, { status: 500 });
  }
  return NextResponse.json({ error: FAILED_MESSAGE }, { status: 500 });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const provider = readProvider(request, body);
  const userKey = readKey(request, provider, body);
  const model = readModel(request, body, provider);
  const baseUrl = readBaseUrl(request, body);
  const coachOpts = { userKey, provider, model, baseUrl };

  // Follow-up batches: 50 more pairs for an existing persona.
  if (body.mode === 'batch') {
    const persona = asPersona(body.persona);
    if (!persona) {
      return NextResponse.json({ error: 'Missing or invalid persona' }, { status: 400 });
    }
    const existingQuestions = Array.isArray(body.existingQuestions)
      ? body.existingQuestions.filter((q): q is string => typeof q === 'string')
      : [];
    const requested = Number(body.count);
    const count = Number.isFinite(requested) ? Math.min(Math.max(Math.floor(requested), 1), 50) : 50;

    try {
      const result = await generateMorePairs(persona, existingQuestions, count, coachOpts);
      return NextResponse.json({ pairs: result.value, demoMode: result.demoMode });
    } catch (caught) {
      if (caught instanceof CoachKeyError || caught instanceof CoachGenerationError) return errorResponse(caught);
      return NextResponse.json({ error: FAILED_MESSAGE }, { status: 500 });
    }
  }

  // First call: persona + 20 showcase pairs.
  const idea =
    typeof body.idea === 'string' && body.idea.trim()
      ? body.idea.trim()
      : typeof body.prompt === 'string'
        ? body.prompt.trim()
        : '';
  if (!idea) {
    return NextResponse.json({ error: 'Describe your AI first.' }, { status: 400 });
  }
  if (idea.length > 2000) {
    return NextResponse.json({ error: 'Keep the description under 2000 characters.' }, { status: 400 });
  }

  const input: CreateInput = {
    idea,
    baseModel: BASE_MODELS.includes(body.baseModel as BaseModel)
      ? (body.baseModel as BaseModel)
      : 'Qwen3-1.7B',
    language: LANGUAGES.includes(body.language as Language)
      ? (body.language as Language)
      : 'Cantonese + English',
    personality: PERSONALITIES.includes(body.personality as Personality)
      ? (body.personality as Personality)
      : 'Funny',
  };

  try {
    const result = await generatePersona(input, coachOpts);
    return NextResponse.json({
      persona: result.value,
      samples: result.value.sample_qa,
      demoMode: result.demoMode,
      notice: result.notice,
    });
  } catch (caught) {
    return errorResponse(caught);
  }
}
