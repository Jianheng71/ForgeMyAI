import {
  BASE_MODELS,
  BaseModel,
  CreateInput,
  LANGUAGES,
  Language,
  PERSONALITIES,
  Personality,
  Persona,
  QAPair,
  RepoKnowledge,
} from './types';
import type { PackPayload } from './packager';

function asQaPairs(value: unknown): QAPair[] {
  if (!Array.isArray(value)) return [];
  const pairs: QAPair[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.question === 'string' && typeof record.answer === 'string') {
      const question = record.question.trim();
      const answer = record.answer.trim();
      const coreAbility = typeof record.coreAbility === 'string' ? record.coreAbility.trim() : '';
      const method = typeof record.method === 'string' ? record.method.trim() : '';
      const reasoning = typeof record.reasoning === 'string' ? record.reasoning.trim() : '';
      const source = typeof record.source === 'string' ? record.source.trim() : '';
      const difficulty = record.difficulty === 'Easy' || record.difficulty === 'Medium' || record.difficulty === 'Hard' ? record.difficulty : undefined;
      const wrongAnswer = typeof record.wrongAnswer === 'string' ? record.wrongAnswer : '';
      const whyWrong = typeof record.whyWrong === 'string' ? record.whyWrong : '';
      if (question && answer) pairs.push({
        question,
        answer,
        ...(coreAbility ? { coreAbility } : {}),
        ...(method ? { method } : {}),
        ...(reasoning ? { reasoning } : {}),
        ...(source ? { source } : {}),
        ...(difficulty ? { difficulty } : {}),
        ...(record.socratic === true ? { socratic: true } : {}),
        ...(record.goodVsBad === true ? { goodVsBad: true } : {}),
        ...(record.retaught === true ? { retaught: true } : {}),
        ...(record.hard === true ? { hard: true } : {}),
        ...(record.negative === true ? { negative: true } : {}),
        ...(wrongAnswer ? { wrongAnswer } : {}),
        ...(whyWrong ? { whyWrong } : {}),
      });
    }
  }
  return pairs;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function asRepoKnowledge(value: unknown): RepoKnowledge | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.repos)) return undefined;
  const repos = record.repos
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      name: typeof item.name === 'string' ? item.name.slice(0, 120) : '',
      stars: typeof item.stars === 'number' && Number.isFinite(item.stars) ? Math.max(0, item.stars) : 0,
      description: typeof item.description === 'string' ? item.description.slice(0, 320) : '',
      html_url: typeof item.html_url === 'string' ? item.html_url : '',
      readme_url: typeof item.readme_url === 'string' ? item.readme_url : '',
      license: typeof item.license === 'string' ? item.license.slice(0, 80) : 'No license',
      defaultBranch: typeof item.defaultBranch === 'string' ? item.defaultBranch.slice(0, 80) : 'main',
      ...(typeof item.forks === 'number' && Number.isFinite(item.forks)
        ? { forks: Math.max(0, item.forks) }
        : {}),
      ...(typeof item.pushedAt === 'string' ? { pushedAt: item.pushedAt.slice(0, 40) } : {}),
      ...(typeof item.trustScore === 'number' && Number.isFinite(item.trustScore)
        ? { trustScore: Math.max(0, Math.min(100, Math.round(item.trustScore))) }
        : {}),
    }))
    .filter((repo) => repo.name);
  const repoText = typeof record.repoText === 'string' ? record.repoText.slice(0, 20000) : '';
  const filteredRepos = Array.isArray(record.filteredRepos)
    ? record.filteredRepos
        .filter((name): name is string => typeof name === 'string')
        .slice(0, 20)
        .map((name) => name.slice(0, 120))
    : [];
  if (repos.length === 0) return undefined;
  return { repos, repoText, ...(filteredRepos.length ? { filteredRepos } : {}) };
}

function asDiagnosis(value: unknown): Persona['diagnosis'] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  const scores = Array.isArray(r.scores)
    ? r.scores
        .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
        .map((s) => ({
          coreAbility: typeof s.coreAbility === 'string' ? s.coreAbility : '',
          score: typeof s.score === 'number' ? s.score : 0,
          correct: typeof s.correct === 'number' ? s.correct : 0,
          total: typeof s.total === 'number' ? s.total : 5,
        }))
        .filter((s) => s.coreAbility)
    : [];
  const allocation = Array.isArray(r.allocation)
    ? r.allocation
        .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
        .map((a) => ({
          coreAbility: typeof a.coreAbility === 'string' ? a.coreAbility : '',
          qnaCount: typeof a.qnaCount === 'number' ? a.qnaCount : 0,
        }))
        .filter((a) => a.coreAbility && a.qnaCount > 0)
    : [];
  if (scores.length === 0) return undefined;
  return {
    scores,
    allocation,
    summary: typeof r.summary === 'string' ? r.summary : '',
    allocationSummary: typeof r.allocationSummary === 'string' ? r.allocationSummary : '',
    questions: Array.isArray(r.questions) ? r.questions.filter((q): q is string => typeof q === 'string').slice(0, 30) : [],
    source: r.source === 'coach' ? 'coach' : 'demo',
  };
}

function asCurriculum(value: unknown): Persona['curriculum'] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  if (!Array.isArray(r.lessons)) return undefined;
  const lessons = r.lessons
    .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
    .map((l, i) => ({
      lesson: typeof l.lesson === 'number' ? l.lesson : i + 1,
      coreAbility: typeof l.coreAbility === 'string' ? l.coreAbility : '',
      shortName: typeof l.shortName === 'string' ? l.shortName : '',
      difficulty: (l.difficulty === 'Easy' || l.difficulty === 'Hard' || l.difficulty === 'Medium' ? l.difficulty : 'Medium') as 'Easy' | 'Medium' | 'Hard',
      qnaCount: typeof l.qnaCount === 'number' ? l.qnaCount : 0,
    }))
    .filter((l) => l.coreAbility);
  return lessons.length ? { lessons } : undefined;
}

function asGoodVsBad(value: unknown): Persona['goodVsBad'] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object')
    .map((v) => ({
      coreAbility: typeof v.coreAbility === 'string' ? v.coreAbility : '',
      question: typeof v.question === 'string' ? v.question : '',
      goodAnswer: typeof v.goodAnswer === 'string' ? v.goodAnswer : '',
      badAnswer: typeof v.badAnswer === 'string' ? v.badAnswer : '',
      whyBad: typeof v.whyBad === 'string' ? v.whyBad : '',
    }))
    .filter((v) => v.question && v.goodAnswer && v.badAnswer);
  return items.length ? items : undefined;
}

export function asPersona(value: unknown): Persona | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.persona_name !== 'string' || typeof record.system_prompt !== 'string') return null;
  const repoKnowledge = asRepoKnowledge(record.repoKnowledge);
  const diagnosis = asDiagnosis(record.diagnosis);
  const curriculum = asCurriculum(record.curriculum);
  const goodVsBad = asGoodVsBad(record.goodVsBad);
  const coachStyle = typeof record.coachStyle === 'string' ? record.coachStyle.slice(0, 120) : undefined;
  const tc = record.trainingConfig && typeof record.trainingConfig === 'object' ? (record.trainingConfig as Record<string, unknown>) : null;
  const trainingConfig = tc && typeof tc.difficulty === 'string' ? {
    difficulty: (tc.difficulty === 'Simple' || tc.difficulty === 'Hard' ? tc.difficulty : 'Medium') as 'Simple'|'Medium'|'Hard',
    reason: typeof tc.reason === 'string' ? tc.reason : '',
    lora: { r: Number((tc.lora as any)?.r) || 16, alpha: Number((tc.lora as any)?.alpha) || 32, dropout: 0 },
    training: { epochs: Number((tc.training as any)?.epochs) || 3, learningRate: String((tc.training as any)?.learningRate || '2e-4'), batchSize: Number((tc.training as any)?.batchSize) || 4, gradientAccumulationSteps: Number((tc.training as any)?.gradientAccumulationSteps) || 4 },
    recommendedModel: (tc.recommendedModel === 'Qwen3-0.6B' || tc.recommendedModel === 'Qwen3-4B' ? tc.recommendedModel : 'Qwen3-1.7B') as any,
    modelReason: typeof tc.modelReason === 'string' ? tc.modelReason : '',
  } : undefined;
  const negativeExamples = Array.isArray(record.negativeExamples) ? (record.negativeExamples as any[]).filter(x=>x&&typeof x.question==='string').map(x=>({coreAbility:String(x.coreAbility||''), question:String(x.question||''), wrongAnswer:String(x.wrongAnswer||''), whyWrong:String(x.whyWrong||''), correctAnswer:String(x.correctAnswer||'')})).slice(0,200) : undefined;
  const complexChain = Array.isArray(record.complexChain) ? (record.complexChain as any[]).filter(x=>typeof x==='string').slice(0,10) : undefined;

  return {
    persona_name: record.persona_name.slice(0, 120),
    system_prompt: record.system_prompt.slice(0, 8000),
    personality_traits: asStringList(record.personality_traits),
    rules: asStringList(record.rules),
    topics: asStringList(record.topics),
    sample_qa: asQaPairs(record.sample_qa).slice(0, 20),
    ...(repoKnowledge ? { repoKnowledge } : {}),
    ...(diagnosis ? { diagnosis } : {}),
    ...(curriculum ? { curriculum } : {}),
    ...(goodVsBad ? { goodVsBad } : {}),
    ...(coachStyle ? { coachStyle } : {}),
    ...(trainingConfig ? { trainingConfig } : {}),
    ...(negativeExamples && negativeExamples.length ? { negativeExamples } : {}),
    ...(complexChain && complexChain.length ? { complexChain } : {}),
  };
}

/** Validates the JSON body shared by /api/download and /api/colab. */
export function parsePackPayload(body: unknown): PackPayload {
  if (!body || typeof body !== 'object') throw new Error('Invalid request body');
  const record = body as Record<string, unknown>;

  const inputRecord = (record.input ?? {}) as Record<string, unknown>;
  const idea = typeof inputRecord.idea === 'string' ? inputRecord.idea.trim() : '';
  if (!idea) throw new Error('Missing idea');

  const baseModel = BASE_MODELS.includes(inputRecord.baseModel as BaseModel)
    ? (inputRecord.baseModel as BaseModel)
    : 'Qwen3-1.7B';
  const language = LANGUAGES.includes(inputRecord.language as Language)
    ? (inputRecord.language as Language)
    : 'English Only';
  const personality = PERSONALITIES.includes(inputRecord.personality as Personality)
    ? (inputRecord.personality as Personality)
    : 'Funny';

  const job = typeof inputRecord.job === 'string' ? inputRecord.job.trim().slice(0, 200) : undefined;
  const timesPerDay = typeof inputRecord.timesPerDay === 'number' && Number.isFinite(inputRecord.timesPerDay) ? Math.max(0, Math.min(999, inputRecord.timesPerDay)) : undefined;
  const minsPerTask = typeof inputRecord.minsPerTask === 'number' && Number.isFinite(inputRecord.minsPerTask) ? Math.max(0, Math.min(999, inputRecord.minsPerTask)) : undefined;
  const pro = inputRecord.pro === true;
  const input: CreateInput = { idea, baseModel, language, personality, job, pro, timesPerDay, minsPerTask };
  const persona = asPersona(record.persona);
  if (!persona) throw new Error('Missing or invalid persona');

  const samples = asQaPairs(record.samples).slice(0, 20);
  const extraPairs = asQaPairs(record.extraPairs);
  const knowledgeText = typeof record.knowledgeText === 'string' ? record.knowledgeText.slice(0, 8000) : undefined;

  return { input, persona, samples, extraPairs, knowledgeText };
}
