import { NextResponse } from 'next/server';
import { asPersona } from '@/lib/payload';
import { readCoachOptions, validateCustomBaseUrl } from '@/lib/providers';
import { QAPair } from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

type Failure = { question: string; wrongAnswer?: string; coreAbility?: string };

function parseFailures(text: string): Failure[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const failures: Failure[] = [];
  for (const line of lines) {
    if (/^(my trained bot|failed on:|failures:|score:|result:|test results?)/i.test(line) && !/\?/.test(line)) continue;
    const m = line.match(/^(?:\d+[\).:-]\s*|[-*]\s*)?(?:Q[:：]\s*)?(.+?)(?:\s*(?:\||->|=>| wrong[:：]| answer[:：])\s*(.+))?$/i);
    if (!m) continue;
    const question = m[1].trim();
    if (question.length < 8) continue;
    if (/^(failed|score|got|result|test)\b/i.test(question) && !/\?/.test(question)) continue;
    failures.push({ question: question.slice(0, 300), wrongAnswer: m[2]?.trim().slice(0, 300) });
  }
  return failures.slice(0, 50);
}

function detectWeakAbilityFromText(text: string, personaPairs: QAPair[]): string | null {
  const hay = text.toLowerCase();
  const abilities = [...new Set(personaPairs.map((p) => (p.coreAbility || '').trim()).filter(Boolean))];
  let best: string | null = null;
  let bestScore = 0;
  for (const a of abilities) {
    const al = a.toLowerCase();
    let score = 0;
    if (/complaint|refund|angry|wrong order|late|missing|cold/.test(hay) && /complaint|handle/.test(al)) score += 10;
    if (/total|calculate|price|delivery/.test(hay) && /total|calculate|price/.test(al)) score += 5;
    if (/fraction|math|denominator/.test(hay) && /fraction|math/.test(al)) score += 10;
    if (score > bestScore) { bestScore = score; best = a; }
  }
  return bestScore > 0 ? best : null;
}

function inferAbility(question: string, wrong: string, pairs: QAPair[]): string {
  const hay = `${question} ${wrong}`.toLowerCase();
  // match by sample question words
  let best = '';
  let bestScore = 0;
  for (const p of pairs) {
    const ability = (p.coreAbility || '').trim();
    if (!ability) continue;
    const words = (p.question || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    let score = 0;
    for (const w of words) if (hay.includes(w)) score++;
    const a = ability.toLowerCase();
    if ((/complaint|refund|angry|wrong|late|missing/.test(hay)) && /complaint|handle/.test(a)) score += 5;
    if ((/total|price|delivery|how much|calculate/.test(hay)) && /total|calculate|price/.test(a)) score += 3;
    if ((/fraction|denominator|numerator/.test(hay)) && /fraction/.test(a)) score += 5;
    if (score > bestScore) { bestScore = score; best = ability; }
  }
  return best || (pairs.find((p) => p.coreAbility)?.coreAbility || 'Handle this job precisely');
}

function makeReteachPairs(failures: Failure[], personaPairs: QAPair[], count: number): QAPair[] {
  const byAbility = new Map<string, QAPair[]>();
  for (const p of personaPairs) {
    const a = (p.coreAbility || '').trim();
    if (!a) continue;
    const list = byAbility.get(a) || []; list.push(p); byAbility.set(a, list);
  }
  const out: QAPair[] = [];
  const source = failures.length > 0 ? failures : personaPairs.map((p) => ({ question: p.question, wrongAnswer: '', coreAbility: p.coreAbility }));
  for (let i = 0; i < count; i++) {
    const f = source[i % source.length];
    const ability = f.coreAbility || inferAbility(f.question, f.wrongAnswer || '', personaPairs);
    const examples = byAbility.get(ability) || personaPairs;
    const base = examples[i % Math.max(1, examples.length)] || personaPairs[0];
    const wrong = f.wrongAnswer || 'A vague guess without using the method or exact facts.';
    const whyWrong = /guess|around|maybe|usually/i.test(wrong)
      ? 'Guesses instead of following the method and using exact facts.'
      : 'Wrong because it skips the method steps and does not use the exact knowledge.';
    out.push({
      question: `${f.question.replace(/\s*\(retrain.*\)$/i, '').trim()} (retrain ${i + 1})`,
      coreAbility: ability,
      method: base?.method || 'FISHING METHOD: Step 1: Identify the exact request. Step 2: Find the exact fact/rule in knowledge. Step 3: Apply the rule step by step. Step 4: Give the precise answer with a short check.',
      reasoning: `Failure case: the previous answer was wrong ("${wrong.slice(0, 80)}"). Apply the method step by step to get the exact answer.`,
      answer: `WRONG ANSWER: ${wrong}\nWHY WRONG: ${whyWrong}\nCORRECT (Good): ${base?.answer || 'Follow the method and give the exact answer from knowledge.'}\n\nBAD vs GOOD: Bad guesses. Good follows the method and states the exact fact.`,
      wrongAnswer: wrong,
      whyWrong,
      goodVsBad: true,
      negative: true,
      hard: true,
      retaught: true,
      difficulty: 'Hard',
      source: base?.source,
    });
  }
  return out;
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const { provider, baseUrl } = readCoachOptions(request, body);
  if (provider === 'custom' && baseUrl && !validateCustomBaseUrl(baseUrl)) {
    return NextResponse.json({ error: 'Invalid or disallowed Custom Base URL' }, { status: 400 });
  }
  const persona = asPersona(body.persona);
  if (!persona) return NextResponse.json({ error: 'Missing or invalid persona' }, { status: 400 });
  const failures = parseFailures(typeof body.failuresText === 'string' ? body.failuresText : '');
  const existing = Array.isArray(body.existingPairs) ? (body.existingPairs as any[]) : [];
  const personaPairs: QAPair[] = [...(persona.sample_qa || []), ...existing]
    .filter((p: any) => p && typeof p.question === 'string')
    .map((p: any) => ({ question: p.question, answer: p.answer || '', coreAbility: p.coreAbility, method: p.method, reasoning: p.reasoning, source: p.source }));
  const count = Math.max(20, Math.min(200, Number(body.count) || 100));
  const hinted = detectWeakAbilityFromText(typeof body.failuresText === 'string' ? body.failuresText : '', personaPairs);
  const mapped = failures.map((f) => ({ ...f, coreAbility: f.coreAbility || hinted || inferAbility(f.question, f.wrongAnswer || '', personaPairs) }));
  // if hint clearly points to one ability, focus all reteach there
  const focused = hinted ? mapped.map((f) => ({ ...f, coreAbility: hinted })) : mapped;
  const pairs = makeReteachPairs(focused, personaPairs, count);
  const weakAbilities = [...new Set(pairs.map((p) => p.coreAbility).filter(Boolean))];
  const summary = `Failures: ${failures.length} reported. Generated ${pairs.length} new Q&As for ${weakAbilities.join(', ') || 'weak abilities'} with method + reasoning + Good vs Bad. New dataset v${typeof body.currentVersion === 'number' ? Math.round((body.currentVersion + 0.1)*10)/10 : '1.1'} ready to retrain.`;
  return NextResponse.json({ pairs, weakAbilities, failures: failures.length, summary, demoMode: true });
}
