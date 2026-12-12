import { NextResponse } from 'next/server';
import { CoachGenerationError, CoachKeyError, generateMorePairs, generatePersona } from '@/lib/coach';
import { readCoachOptions, validateCustomBaseUrl } from '@/lib/providers';
import { asPersona } from '@/lib/payload';
import { asRepoInfoList, fetchRepoKnowledge } from '@/lib/github-fetch';
import { isBlacklistedRepoName } from '@/lib/repo-trust';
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

  const { provider, userKey, model, baseUrl } = readCoachOptions(request, body);
  if (provider === 'custom' && baseUrl && !validateCustomBaseUrl(baseUrl)) {
    return NextResponse.json({ error: 'Invalid or disallowed Custom Base URL' }, { status: 400 });
  }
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
      : 'English Only',
    personality: PERSONALITIES.includes(body.personality as Personality)
      ? (body.personality as Personality)
      : 'Funny',
  };
  const knowledgeText = typeof body.knowledgeText === 'string' ? body.knowledgeText.slice(0, 8000) : '';
  const job = typeof body.job === 'string' ? body.job.slice(0, 200) : '';
  if (job) input.job = job;
  if (body.pro === true) input.pro = true;

  const selectedRepos =
    body.pro === true ? asRepoInfoList(body.repos).filter((repo) => !isBlacklistedRepoName(repo.name)) : [];
  const filteredRepos = Array.isArray(body.filteredRepos)
    ? body.filteredRepos
        .filter((name): name is string => typeof name === 'string')
        .slice(0, 20)
        .map((name) => name.slice(0, 120))
    : [];
  let repoKnowledge;
  if (selectedRepos.length > 0) {
    try {
      repoKnowledge = await fetchRepoKnowledge(selectedRepos);
      if (repoKnowledge && filteredRepos.length > 0) {
        repoKnowledge = { ...repoKnowledge, filteredRepos };
      }
    } catch {
      repoKnowledge = undefined;
    }
  }

  try {
    const result = await generatePersona(input, { ...coachOpts, knowledgeText, job, repoKnowledge });
    return NextResponse.json({
      persona: result.value,
      samples: result.value.sample_qa,
      demoMode: result.demoMode,
      notice: result.notice,
      repoKnowledge: result.value.repoKnowledge,
    });
  } catch (caught) {
    return errorResponse(caught);
  }
}
