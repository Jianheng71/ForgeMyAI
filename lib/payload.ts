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
      if (question && answer) pairs.push({ question, answer, ...(coreAbility ? { coreAbility } : {}), ...(method ? { method } : {}), ...(reasoning ? { reasoning } : {}), ...(source ? { source } : {}) });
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

export function asPersona(value: unknown): Persona | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.persona_name !== 'string' || typeof record.system_prompt !== 'string') return null;
  const repoKnowledge = asRepoKnowledge(record.repoKnowledge);

  return {
    persona_name: record.persona_name.slice(0, 120),
    system_prompt: record.system_prompt.slice(0, 8000),
    personality_traits: asStringList(record.personality_traits),
    rules: asStringList(record.rules),
    topics: asStringList(record.topics),
    sample_qa: asQaPairs(record.sample_qa).slice(0, 20),
    ...(repoKnowledge ? { repoKnowledge } : {}),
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
