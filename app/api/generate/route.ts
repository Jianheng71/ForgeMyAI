import { NextResponse } from 'next/server';
import { CoachGenerationError, GeminiKeyError, generateMorePairs, generatePersona } from '@/lib/coach';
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

const INVALID_KEY_MESSAGE = 'Your key is invalid. Check AI Studio or remove key to use Demo Mode.';
const FAILED_MESSAGE = 'Generation failed, try again';

/** BYOK: the user's own key travels per-request in `x-gemini-key`. Never logged, never stored. */
function userKeyFrom(request: Request): string | undefined {
  const raw = request.headers.get('x-gemini-key');
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

function keyErrorResponse(caught: unknown): NextResponse {
  if (caught instanceof GeminiKeyError) {
    return NextResponse.json({ error: caught.message || INVALID_KEY_MESSAGE }, { status: 400 });
  }
  if (caught instanceof CoachGenerationError) {
    return NextResponse.json({ error: FAILED_MESSAGE }, { status: 500 });
  }
  // Unknown failure: never blame the user's key for a server-side problem.
  return NextResponse.json({ error: FAILED_MESSAGE }, { status: 500 });
}

export async function POST(request: Request) {
  const userKey = userKeyFrom(request);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // Follow-up batches: 50 more pairs for an existing persona.
  if (body.mode === 'batch') {
    const persona = asPersona(body.persona);
    if (!persona) {
      return NextResponse.json({ error: 'Missing or invalid persona' }, { status: 400 });
    }
    const existingQuestions = Array.isArray(body.existingQuestions)
      ? body.existingQuestions.filter((question): question is string => typeof question === 'string')
      : [];
    const requested = Number(body.count);
    const count = Number.isFinite(requested) ? Math.min(Math.max(Math.floor(requested), 1), 50) : 50;

    try {
      const result = await generateMorePairs(persona, existingQuestions, count, { userKey });
      return NextResponse.json({ pairs: result.value, demoMode: result.demoMode });
    } catch (caught) {
      if (caught instanceof GeminiKeyError) return keyErrorResponse(caught);
      if (caught instanceof CoachGenerationError) {
        return NextResponse.json({ error: FAILED_MESSAGE }, { status: 500 });
      }
      return NextResponse.json({ error: 'The Coach could not generate more pairs.' }, { status: 500 });
    }
  }

  // First call: persona + 20 showcase pairs.
  const idea = typeof body.idea === 'string' ? body.idea.trim() : '';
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
    const result = await generatePersona(input, { userKey });
    return NextResponse.json({
      persona: result.value,
      samples: result.value.sample_qa,
      demoMode: result.demoMode,
      notice: result.notice,
    });
  } catch (caught) {
    return keyErrorResponse(caught);
  }
}
