import { NextResponse } from 'next/server';
import { asPersona } from '@/lib/payload';
import { readCoachOptions, validateCustomBaseUrl } from '@/lib/providers';
import { simulateEval, demoReteachPairs, weakAbilities, RETEACH_PAIRS, EVAL_TASKS } from '@/lib/adaptive';
import { QAPair } from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

function toQaPairs(value: unknown): QAPair[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((r) => ({
      question: typeof r.question === 'string' ? r.question : '',
      answer: typeof r.answer === 'string' ? r.answer : '',
      ...(typeof r.coreAbility === 'string' && r.coreAbility ? { coreAbility: r.coreAbility } : {}),
      ...(typeof r.method === 'string' && r.method ? { method: r.method } : {}),
      ...(typeof r.reasoning === 'string' && r.reasoning ? { reasoning: r.reasoning } : {}),
      ...(typeof r.source === 'string' && r.source ? { source: r.source } : {}),
      ...(r.difficulty === 'Easy' || r.difficulty === 'Medium' || r.difficulty === 'Hard' ? { difficulty: r.difficulty as QAPair['difficulty'] } : {}),
      ...(r.socratic === true ? { socratic: true } : {}),
      ...(r.goodVsBad === true ? { goodVsBad: true } : {}),
      ...(r.retaught === true ? { retaught: true } : {}),
    }))
    .filter((p) => p.question && p.answer);
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { provider, baseUrl } = readCoachOptions(request, body);
  if (provider === 'custom' && baseUrl && !validateCustomBaseUrl(baseUrl)) {
    return NextResponse.json({ error: 'Invalid or disallowed Custom Base URL' }, { status: 400 });
  }

  const persona = asPersona(body.persona);
  if (!persona) return NextResponse.json({ error: 'Missing or invalid persona' }, { status: 400 });

  const action = body.action === 'reteach' ? 'reteach' : 'eval';
  const pairs = toQaPairs(body.pairs);
  const retaught = body.retaught === true;

  if (action === 'eval') {
    const result = simulateEval(persona.diagnosis, pairs, retaught, EVAL_TASKS);
    return NextResponse.json({ result, demoMode: true });
  }

  // reteach: generate 100 NEW Q&As only for weak abilities
  const weak = weakAbilities(persona.diagnosis);
  const targetWeak = weak.length > 0 ? weak : (persona.diagnosis?.scores ?? []).map((s) => s.coreAbility).slice(-1);
  const newPairs = demoReteachPairs(pairs, targetWeak, RETEACH_PAIRS);
  // Mark the diagnosis as improved in the returned hint so the client can show score lift.
  return NextResponse.json({
    pairs: newPairs,
    weakAbilities: targetWeak,
    demoMode: true,
  });
}
