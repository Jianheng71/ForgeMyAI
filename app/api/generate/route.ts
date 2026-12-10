import { NextResponse } from 'next/server';
import { generateMorePairs, generatePersona } from '@/lib/coach';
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

export async function POST(request: Request) {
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

    const result = await generateMorePairs(persona, existingQuestions, count);
    return NextResponse.json({ pairs: result.value, demoMode: result.demoMode });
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

  const result = await generatePersona(input);
  return NextResponse.json({
    persona: result.value,
    samples: result.value.sample_qa,
    demoMode: result.demoMode,
    notice: result.notice,
  });
}
