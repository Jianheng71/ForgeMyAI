import {
  CreateInput,
  Language,
  Persona,
  QAPair,
  TARGET_DATASET_SIZE,
} from './types';
import { filterFishingPairs } from './quality-gate';
import {
  callCoachProvider,
  defaultModelFor,
  isInvalidKeyError,
  isProviderId,
  ProviderId,
  readServerKey,
} from './providers';
import { detectDemoDomain, DEMO_SAMPLES, buildGenericDemoPairs } from './demo-samples';

/**
 * The Coach is the teacher: a cloud model (any provider the user brings a key
 * for) that never ships to the user. It designs the persona, writes the
 * training data and grades the Trainee. The Trainee is the small Qwen model
 * the user downloads.
 */
export const COACH_SYSTEM_PROMPT =
  'You are the Coach, an expert AI trainer. User wants to create their own custom AI. Your job is to turn their 1-sentence idea into a complete training plan. You must output VALID JSON only, no markdown, no extra text. JSON format: { persona_name, system_prompt, personality_traits: [], rules: [], topics: [], sample_qa: [{question, coreAbility, method, reasoning, answer}] } The sample_qa must be 20 high-quality pairs in the user\'s requested style and language. Teach HOW TO FISH, not just give a fish. Do NOT just give answer. Teach METHOD first, then apply method to question. Each Q&A must include: coreAbility (name), method (FISHING METHOD: 3-4 steps the bot must follow for ANY question like this, reusable when numbers/names change), reasoning (apply method to THIS question with concrete values), answer (precise final answer). For each core ability, generate Q&As that use the same method with different values. Be specific and in character.';

export interface CoachOutput<T> {
  value: T;
  demoMode: boolean;
  notice?: string;
}

export class CoachKeyError extends Error {
  readonly provider: ProviderId;
  constructor(provider: ProviderId, message?: string) {
    super(
      message ??
        `Your ${providerLabel(provider)} key is invalid. Check it or remove the key to use Demo Mode.`,
    );
    this.name = 'CoachKeyError';
    this.provider = provider;
  }
}

/** Backward-compat alias (routes/imports that still reference GeminiKeyError). */
export class GeminiKeyError extends CoachKeyError {
  constructor(message = 'Your key is invalid. Check AI Studio or remove key to use Demo Mode.') {
    super('gemini', message);
    this.name = 'GeminiKeyError';
  }
}

function providerLabel(provider: ProviderId): string {
  switch (provider) {
    case 'gemini':
      return 'Gemini';
    case 'openai':
      return 'OpenAI';
    case 'claude':
      return 'Claude';
    case 'deepseek':
      return 'DeepSeek';
    case 'openrouter':
      return 'OpenRouter';
    case 'custom':
      return 'Custom API';
  }
}

/**
 * The provider answered, but the payload could not be turned into usable Coach
 * data even after a repair retry. The route maps this to a clear
 * "Generation failed, try again" instead of an empty page.
 */
export class CoachGenerationError extends Error {
  constructor(message = 'Generation failed, try again') {
    super(message);
    this.name = 'CoachGenerationError';
  }
}

export interface CoachOptions {
  /** User-supplied BYOK key. Wins over the server env key. */
  userKey?: string;
  /** Which provider to use. Defaults to gemini (backward compat). */
  provider?: ProviderId;
  /** Model name. Defaults to the provider's default. */
  model?: string;
  /** Base URL for the custom (OpenAI-compatible) provider. */
  baseUrl?: string;
  /** Optional user knowledge to ground generation (truncated to 8000 chars). */
  knowledgeText?: string;
  /** Redundant-work job this bot should replace. */
  job?: string;
}

interface ResolvedCoach {
  apiKey: string;
  isUserKey: boolean;
  provider: ProviderId;
  model: string;
  baseUrl: string;
}

function resolveCoach(options?: CoachOptions): ResolvedCoach {
  const provider: ProviderId = isProviderId(options?.provider) ? options!.provider! : 'gemini';
  const model = (options?.model ?? '').trim() || defaultModelFor(provider);
  const baseUrl = (options?.baseUrl ?? '').trim();
  const userKey = options?.userKey?.trim();
  if (userKey) return { apiKey: userKey, isUserKey: true, provider, model, baseUrl };
  return { apiKey: readServerKey(provider), isUserKey: false, provider, model, baseUrl };
}

export function isCoachConfigured(options?: CoachOptions): boolean {
  return Boolean(resolveCoach(options).apiKey);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Pulls the first JSON object/array out of a model response. */
function extractJson<T = unknown>(text: string): T {
  let cleaned = text.trim();
  // Strip markdown fences (```json ... ``` or ``` ... ```).
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  // Also handle a fenced block that appears mid-text.
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Fall through to bracket scanning.
  }

  const objectStart = cleaned.indexOf('{');
  const arrayStart = cleaned.indexOf('[');
  let start = -1;
  if (objectStart === -1) start = arrayStart;
  else if (arrayStart === -1) start = objectStart;
  else start = Math.min(objectStart, arrayStart);

  if (start !== -1) {
    const opener = cleaned[start];
    const closer = opener === '{' ? '}' : ']';
    const end = cleaned.lastIndexOf(closer);
    if (end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
  }
  throw new Error('Coach output was not valid JSON');
}

interface CallTextOptions {
  system: string;
  prompt: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  timeoutMs?: number;
}

/**
 * Call the provider and return text. Provider-level 429/5xx retries live inside
 * callCoachProvider; this layer classifies invalid-key errors so we never
 * silently fall back to Demo Mode when the user gave us a bad key.
 */
async function callCoachText(options: CallTextOptions, resolved: ResolvedCoach): Promise<string> {
  try {
    return await callCoachProvider({
      provider: resolved.provider,
      apiKey: resolved.apiKey,
      model: resolved.model,
      baseUrl: resolved.baseUrl,
      system: options.system,
      prompt: options.prompt,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      json: options.json,
      timeoutMs: options.timeoutMs,
    });
  } catch (error) {
    if (resolved.isUserKey && isInvalidKeyError(error)) {
      throw new CoachKeyError(
        resolved.provider,
        resolved.provider === 'gemini'
          ? 'Your key is invalid. Check AI Studio or remove key to use Demo Mode.'
          : `Your ${providerLabel(resolved.provider)} key is invalid. Check it or remove the key to use Demo Mode.`,
      );
    }
    throw error;
  }
}

/**
 * Call + parse JSON. If the model returns junk (fences, prose, truncation),
 * retry once with a stricter prompt. If it still doesn't parse, throw
 * CoachGenerationError so the route can answer "Generation failed, try again".
 */
async function callCoachJson<T>(options: CallTextOptions, resolved: ResolvedCoach): Promise<T> {
  const attempt = (text: string): T | undefined => {
    try {
      return extractJson<T>(text);
    } catch {
      return undefined;
    }
  };

  const first = await callCoachText(options, resolved);
  const parsed = attempt(first);
  if (parsed !== undefined) return parsed;

  // One repair retry: ask the same provider to emit ONLY valid JSON.
  const repairedText = await callCoachText(
    {
      ...options,
      prompt: [
        options.prompt,
        '',
        'Your previous reply was not valid JSON. Output ONLY one valid JSON value.',
        'No markdown fences, no commentary, no trailing text.',
      ].join('\n'),
      temperature: Math.min(options.temperature ?? 0.8, 0.4),
    },
    resolved,
  );
  const repaired = attempt(repairedText);
  if (repaired !== undefined) return repaired;

  throw new CoachGenerationError();
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function asStringArray(value: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(value)) return fallback;
  const strings = value.map((item) => asString(item)).filter(Boolean);
  return strings.length > 0 ? strings : fallback;
}

function asQaList(value: unknown): QAPair[] {
  if (!Array.isArray(value)) return [];
  const pairs: QAPair[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const question = asString(record.question ?? record.q ?? record.prompt);
    const answer = asString(record.answer ?? record.a ?? record.response);
    const coreAbility = asString(record.coreAbility ?? record.core_ability ?? '');
    const method = asString(record.method ?? '');
    const reasoning = asString(record.reasoning ?? '');
    if (question && answer) pairs.push({ question, answer, ...(coreAbility ? { coreAbility } : {}), ...(method ? { method } : {}), ...(reasoning ? { reasoning } : {}) });
  }
  return pairs;
}

function ensureFishingFields(pair: QAPair, fallbackAbility = 'Handle this job precisely'): QAPair {
  if (pair.method && pair.method.trim().length > 20) return pair;
  const method = `FISHING METHOD: Step 1: Identify what the user is asking for. Step 2: Look up the exact fact/rule from the knowledge or job context. Step 3: Apply the rule to the specific details in the question. Step 4: Give the precise final answer with a short breakdown.`;
  const reasoning = pair.reasoning?.trim() || `Apply method: identify the request "${pair.question.slice(0, 60)}", use the relevant fact/rule, then give the precise answer.`;
  const coreAbility = pair.coreAbility?.trim() || fallbackAbility;
  return { ...pair, coreAbility, method, reasoning };
}

function dedupePairs(pairs: QAPair[], seen = new Set<string>()): QAPair[] {
  const unique: QAPair[] = [];
  for (const pair of pairs) {
    const key = pair.question.toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(ensureFishingFields(pair));
  }
  return unique;
}

function isChineseLanguage(language: Language): boolean {
  return language === 'Chinese' || language === 'Cantonese + English';
}

function languageLine(language: Language): string {
  switch (language) {
    case 'Cantonese + English':
      return 'Write in natural Hong Kong Cantonese mixed with English, like a real HK person texting. Include Cantonese phrases and short English explanations when useful.';
    case 'Chinese':
      return 'Write in natural Chinese.';
    case 'English Only':
      return 'Write in clear, natural English.';
  }
}

function personaSeed(input: CreateInput): { name: string; traits: string[]; rules: string[]; topics: string[] } {
  const lowered = input.idea.toLowerCase();
  // Persona is driven by PROMPT keywords, never by the language selector.
  const wantsInterview = lowered.includes('interview') || lowered.includes('leetcode') || lowered.includes('algorithm');
  const wantsStory = lowered.includes('story') || lowered.includes('anime') || lowered.includes('novel');
  const wantsGym = lowered.includes('gym') || lowered.includes('fitness') || lowered.includes('workout') || lowered.includes('muscle');
  const wantsChef = lowered.includes('chef') || lowered.includes('cook') || lowered.includes('recipe') || lowered.includes('pasta') || lowered.includes('italian') || lowered.includes('kitchen');
  const wantsMath = lowered.includes('math') || lowered.includes('maths') || lowered.includes('algebra') || lowered.includes('calculus') || lowered.includes('geometry');
  const wantsFood = lowered.includes('food') || lowered.includes('restaurant');
  if (wantsGym) {
    return {
      name: 'Gym Coach',
      traits: [input.personality, 'Direct', 'Motivating', 'Practical'],
      rules: ['Give clear, safe training advice.', 'Use concrete sets/reps or cues when useful.', 'No bro-science or vague hype.'],
      topics: ['warm-up', 'strength training', 'form cues', 'recovery', 'nutrition basics', 'consistency'],
    };
  }
  if (wantsChef) {
    return {
      name: 'Kitchen Coach',
      traits: [input.personality, 'Warm', 'Practical', 'Taste-obsessed'],
      rules: ['Give specific ingredients and steps.', 'Mention timing and heat.', 'Keep it doable in a real kitchen.'],
      topics: ['prep', 'sauces', 'pasta', 'seasoning', 'timing', 'fixing mistakes'],
    };
  }
  if (wantsMath) {
    return {
      name: 'Math Tutor',
      traits: [input.personality, 'Patient', 'Clear', 'Encouraging'],
      rules: ['Explain step by step.', 'Use small examples before hard ones.', 'Check understanding with a quick question.'],
      topics: ['number sense', 'word problems', 'step-by-step solving', 'patterns', 'confidence', 'practice'],
    };
  }
  if (wantsInterview) {
    return {
      name: 'Interview Sensei',
      traits: [input.personality, 'Direct', 'Structured', 'Calm under pressure'],
      rules: ['Use examples.', 'Point out weak reasoning.', 'End with one practice prompt.'],
      topics: ['data structures', 'algorithms', 'behavioral questions', 'system design basics', 'debugging', 'communication'],
    };
  }
  if (wantsStory) {
    return {
      name: 'Story Forge',
      traits: [input.personality, 'Vivid', 'Imaginative', 'Character-driven'],
      rules: ['Keep scenes concrete.', 'Use sensory detail.', 'End with a hook.'],
      topics: ['character arcs', 'world building', 'dialogue', 'plot twists', 'openings', 'endings'],
    };
  }
  if (wantsFood) {
    return {
      name: 'Food Friend',
      traits: [input.personality, 'Opinionated', 'Practical', 'Warm'],
      rules: ['Give specific recommendations.', 'Mention price or effort when useful.', 'No bland generic advice.'],
      topics: ['street food', 'home cooking', 'late-night snacks', 'restaurant picks', 'sauces', 'comfort food'],
    };
  }

  // Generic fallback: derive a name from the prompt itself (works for ANY idea).
  const cleaned = input.idea
    .replace(/^(make|build|create|help me make|help me build|i want|i need)\s+/i, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter((w) => w.length > 2);
  const firstWord = words[0] ?? 'Custom';
  const secondWord = words[1] ?? 'Buddy';
  const name = `${firstWord.charAt(0).toUpperCase()}${firstWord.slice(1).toLowerCase()} ${secondWord.charAt(0).toUpperCase()}${secondWord.slice(1).toLowerCase()}`;
  const topicHint = words.slice(0, 4).join(' ') || 'the topic';
  return {
    name,
    traits: [input.personality, 'Helpful', 'Specific', 'In-character'],
    rules: ['Stay in character.', 'Be concrete, not generic.', "Answer the user's actual question."],
    topics: [topicHint, 'getting started', 'common mistakes', 'real examples', 'practice', 'next steps'],
  };
}

function buildPersonaPrompt(input: CreateInput): string {
  return [
    `User idea: ${input.idea}`,
    `Base model: ${input.baseModel}`,
    `Language: ${input.language}`,
    `Personality: ${input.personality}`,
    'Create the AI persona and 20 sample Q&A pairs.',
    languageLine(input.language),
    'Make the persona memorable and useful. Avoid generic assistant voice.',
  ].join('\n');
}

export function fallbackPersona(input: CreateInput, knowledgeText = ''): Persona {
  const seed = personaSeed(input);
  const languageInstruction = languageLine(input.language);
  const topicLine = seed.topics.join(', ');

  return {
    persona_name: seed.name,
    system_prompt: [
      `You are ${seed.name}.`,
      `Your job: ${input.idea}.`,
      `Personality: ${seed.traits.join(', ')}.`,
      languageInstruction,
      `Focus on: ${topicLine}.`,
      'Stay in character. Be specific. Avoid generic chatbot filler.',
      ...seed.rules.map((rule) => `Rule: ${rule}`),
    ].join(' '),
    personality_traits: seed.traits,
    rules: seed.rules,
    topics: seed.topics,
    sample_qa: buildFallbackPairs(
      {
        persona_name: seed.name,
        system_prompt: '',
        personality_traits: seed.traits,
        rules: seed.rules,
        topics: seed.topics,
        sample_qa: [],
      },
      input.language,
      20,
      new Set(),
      input.idea,
      knowledgeText,
    ),
  };
}

function sample<T>(items: T[], index: number): T {
  return items[index % items.length];
}

/**
 * Demo Mode samples. These are hand-written (not template-swapped) so the
 * preview ZIP is honest and usable. Real training still needs a real provider key.
 */
function buildKnowledgeDemoPairs(knowledgeText: string, personaName: string): QAPair[] {
  const raw = knowledgeText.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  // Extract "fact" lines (short meaningful lines)
  const facts = raw.filter((l) => l.length >= 3 && l.length <= 140);
  const chunks: string[] = [];
  for (const line of facts) {
    // split by commas/semicolons too for menu-like content
    const parts = line.split(/[;,]/).map((p) => p.trim()).filter((p) => p.length >= 2);
    for (const p of parts) chunks.push(p);
  }
  const items = (chunks.length > 0 ? chunks : facts).slice(0, 40);
  const all = items.join(', ');
  const pick = (i: number) => items[i % Math.max(items.length, 1)] || subjectFromKnowledge(knowledgeText);
  const pairs: QAPair[] = [];
  const method = `FISHING METHOD (use for any question like this): Step 1: Find the matching fact in the uploaded knowledge. Step 2: Extract the exact name/price/rule from that fact. Step 3: If the user asks for a total, add the numbers step by step. Step 4: Give the precise answer with the breakdown and only facts from knowledge.`;
  const templates = [
    (it: string) => ({ question: `What can you tell me about ${it}?`, coreAbility: 'Recall exact knowledge fact', method, reasoning: `Apply method: look up "${it}" in knowledge. Found exact fact. No calculation needed. Report the fact precisely.`, answer: `Based on the knowledge I was given: ${it}. ${personaName} here — I only answer from the info you uploaded, so if you need more detail, add it to the knowledge.` }),
    (it: string) => ({ question: `Do you have ${it}?`, coreAbility: 'Check availability from knowledge', method, reasoning: `Apply method: search knowledge for "${it}". Fact exists in knowledge, so answer yes and cite the exact fact.`, answer: `Yes — from the uploaded knowledge: ${it}. If you want exact options or prices, I can only confirm what is in that knowledge.` }),
    (it: string) => ({ question: `How much is ${it}?`, coreAbility: 'Recall exact price', method, reasoning: `Apply method: find "${it}" in knowledge. Extract the price/value stated. No guessing.`, answer: `From the uploaded knowledge: ${it}. I’m using the facts you provided, not guessing.` }),
    (it: string) => ({ question: `Give me details about ${it}.`, coreAbility: 'Explain knowledge fact', method, reasoning: `Apply method: locate "${it}" in knowledge. Return the exact details present; do not add missing facts.`, answer: `Here is what the knowledge says: ${it}. If something is missing, upload more details and I’ll use them.` }),
    (it: string) => ({ question: `A customer asks about ${it}. What should I say?`, coreAbility: 'Answer customer with exact fact', method, reasoning: `Apply method: identify the asked item "${it}". Use the exact knowledge fact as the reply script.`, answer: `You can say: "${it}." That answer comes directly from your uploaded knowledge, so it stays accurate.` }),
    (it: string) => ({ question: `Is ${it} available?`, coreAbility: 'Check availability from knowledge', method, reasoning: `Apply method: check knowledge for "${it}". Present = confirm with fact; absent = say not in knowledge.`, answer: `According to the uploaded knowledge: ${it}. I won’t invent availability beyond what the knowledge says.` }),
    (it: string) => ({ question: `What should I know about ${it}?`, coreAbility: 'Recall exact knowledge fact', method, reasoning: `Apply method: retrieve "${it}" fact and state the key value/rule precisely.`, answer: `Key fact from your knowledge: ${it}. ${personaName} can answer follow-up questions based on the same uploaded info.` }),
    (it: string) => ({ question: `Can you recommend something related to ${it}?`, coreAbility: 'Recommend from knowledge only', method, reasoning: `Apply method: find related items in knowledge near "${it}". Recommend only items present in knowledge.`, answer: `From what I know: ${it}. I can only recommend items/facts that appear in your uploaded knowledge.` }),
  ];
  for (let i = 0; i < 40 && pairs.length < 20; i++) {
    const it = pick(i);
    const t = templates[i % templates.length](it);
    if (pairs.some((p) => p.question === t.question)) continue;
    pairs.push(t);
  }
  // pad with summary questions
  while (pairs.length < 20) {
    pairs.push({
      question: `Summarize the key info (${pairs.length + 1}).`,
      answer: `Key facts from your uploaded knowledge: ${all.slice(0, 500)}${all.length > 500 ? '...' : ''}`,
    });
  }
  return pairs.slice(0, 20);
}

function subjectFromKnowledge(knowledgeText: string): string {
  const first = knowledgeText.split(/\n/).map((s) => s.trim()).find(Boolean) || 'the uploaded info';
  return first.slice(0, 60);
}

function buildFallbackPairs(
  persona: Persona,
  language: Language,
  count: number,
  seen: Set<string>,
  idea = '',
  knowledgeText = '',
): QAPair[] {
  // If the user uploaded knowledge, ground demo Q&As in it.
  if (knowledgeText.trim()) {
    const knowledgePairs = buildKnowledgeDemoPairs(knowledgeText, persona.persona_name);
    const out: QAPair[] = [];
    for (const pair of knowledgePairs) {
      const key = pair.question.toLowerCase().trim();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(pair);
      if (out.length >= count) return out;
    }
    return out.slice(0, count);
  }
  // Use hand-written domain samples when available (English path).
  const domain = detectDemoDomain(idea || persona.persona_name);
  let source: QAPair[];
  if (domain !== 'generic') {
    source = DEMO_SAMPLES[domain];
  } else if (isChineseLanguage(language)) {
    // Small, specific CJK fallback (no "do not overcomplicate" template).
    source = buildChineseGenericPairs(idea || persona.persona_name, persona.persona_name, language);
  } else {
    source = buildGenericDemoPairs(idea || persona.persona_name, persona.persona_name);
  }

  const pairs: QAPair[] = [];
  // First pass: take matching, non-duplicate source rows in order.
  for (const pair of source) {
    const key = pair.question.toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    pairs.push(pair);
    if (pairs.length >= count) return pairs;
  }

  // If the source is smaller than requested (should not happen for our 20-row sets),
  // expand with specific, non-template variations derived from persona topics.
  const topics = persona.topics.length > 0 ? persona.topics : [idea || 'this topic'];
  let i = 0;
  while (pairs.length < count && i < count * 6) {
    const topic = topics[i % topics.length];
    const q = `Give me one practical tip about ${topic} for a beginner.`;
    const key = q.toLowerCase().trim();
    i += 1;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({
      question: q,
      answer: `For ${topic}, start with one small action you can do today. Do it for 10 minutes, notice what went wrong, and fix just that one thing next time. In ${persona.persona_name}'s experience, a short daily rep beats a long plan you never start.`,
    });
  }
  return pairs.slice(0, count);
}

function buildChineseGenericPairs(idea: string, personaName: string, language: Language): QAPair[] {
  const subject = (idea || 'this topic').trim();
  if (language === 'Cantonese + English') {
    return [
      { question: `我完全係 ${subject} 新手，應該點開始？`, answer: `由最細但有用嘅一步開始。先學 ${subject} 最常見嘅基本功，再做一個真實小任務。做完即刻檢查一個錯位，下次只改嗰樣。${personaName} 建議你每日做 10-15 分鐘，唔好一次過塞太多。` },
      { question: `學 ${subject} 最常見嘅錯誤係咩？`, answer: `最常見係睇太多、做太少。你以為自己識，其實未試過。用一個真例子去做 ${subject}，做錯先至有料改。${personaName} 會叫你記低一個錯誤同一個修正。` },
      { question: `可唔可以俾一個 ${subject} 嘅實際例子我？`, answer: `可以。揀一個你今日真係會遇到嘅情境，用 ${subject} 嘅方法做一次。做完問自己：邊一步最弱？下次只練嗰一步。具體例子永遠好過抽象口號。` },
      { question: `我想每日練 ${subject} 15 分鐘，點安排？`, answer: `2 分鐘揀一個細任務，10 分鐘實做，3 分鐘覆盤一個錯誤。連續 3 日做同類任務，先換下一個。${personaName} 提醒：短但日日做，贏過一星期一次做兩粒鐘。` },
      { question: `點樣先知自己 ${subject} 有進步？`, answer: `每星期做一次同類測試，比較速度、錯誤同清晰度。如果你可以更快、更準、少啲猶豫，就係進步。把結果記低，唔好只靠感覺。` },
      { question: `我卡住咗喺 ${subject}，而家要點做？`, answer: `縮細問題。唔好諗成個 ${subject}，淨係揀卡住嗰一步。用最簡單版本做一次，做到為止。卡住通常係步驟太大，唔係你唔得。` },
      { question: `有冇一個 ${subject} 新手清單？`, answer: `有：1) 定義今日一個細目標 2) 專心做 10 分鐘 3) 對照結果 4) 記一個錯誤 5) 定明日下一步。${personaName} 會話你知：清單唔使長，要做到。` },
      { question: `點樣喺 ${subject} 上面攞到有用 feedback？`, answer: `唔好只問「我點樣先好？」要俾你嘅實際嘗試，問「呢一步我應該先改咩？」具體作品換到具體 feedback，模糊問題只會換到模糊答案。` },
      { question: `學 ${subject} 要用咩工具？`, answer: `最少就夠：一個可靠教材、一個練習地方、一個記錄錯誤嘅筆記。工具太多反而分心。先用基本工具練到有問題，再加工具。` },
      { question: `點保持 ${subject} 嘅一致性？`, answer: `把 ${subject} 綁喺你已有習慣後面，例如食完飯做 10 分鐘。設定最低版本：就算忙都做 5 分鐘。斷一次冇事，唔好連續斷兩次。` },
      { question: `俾一個 ${subject} 進階少少嘅挑戰我。`, answer: `同一個 ${subject} 任務，加一個限制：限時、更少提示、或者用更難例子。限制會逼你見到弱點。做到之後，你就真係升咗 level。` },
      { question: `如果我要教人 ${subject}，應該點教？`, answer: `用三步：解釋係咩、俾一個簡單例子、講一個常見錯誤。然後叫對方即刻試。教 ${subject} 最快暴露自己邊度其實未明。` },
      { question: `我應該問 ${subject} 專家咩問題？`, answer: `問具體經驗：『新手最常錯邊度？』『你會日日練咩？』『點分好同唔好？』呢類問題會拎到真功夫，唔係空話。` },
      { question: `做錯 ${subject} 之後點補救？`, answer: `先講清楚錯咩，再搵原因，然後用同一個任務重做一次。錯誤係資料。${personaName} 最怕你唔改流程，重複犯同一個錯。` },
      { question: `可唔可以俾我一個 ${subject} 一星期計劃？`, answer: `Day 1 學核心概念；Day 2 做小練習；Day 3 重做並修正；Day 4 做難少少例子；Day 5 攞 feedback；Day 6 做真實任務；Day 7 覆盤同計劃下星期。` },
      { question: `喺 ${subject} 入面，咩叫做好？`, answer: `好嘅 ${subject} 係清楚、準確、可重複。第二個人睇到都明，你隔幾日再做都做到差唔多水平。先追求穩定，再追求花巧。` },
      { question: `一個最有效嘅 ${subject} 建議係咩？`, answer: `多啲真做。睇資料只係開始，真正進步來自嘗試。每日 15 分鐘專心練 ${subject}，一個月後會好明顯。` },
      { question: `點樣用真實生活練 ${subject}？`, answer: `揀你今日真會遇到嘅場景，把 ${subject} 用一次。唔使完美，夠用就得。真實場景有壓力但最有效，因為你會記住。` },
      { question: `我冇信心做 ${subject}，點算？`, answer: `信心來自成功次數。把 ${subject} 切到細到唔會失敗：做 5 分鐘、完成一小步。每次完成都記一筆。你需要證據，不是打氣口號。` },
      { question: `如果我淨係得一個星期學 ${subject}，應該點做？`, answer: `集中最常用 20% 核心。每日一個小練習加一個真實應用，唔好貪心。七日後你唔會變大師，但會有一個可以用嘅基礎。` },
    ];
  }
  // Simplified Chinese
  return [
    { question: `我是 ${subject} 新手，应该从哪里开始？`, answer: `从最小但有用的一步开始。先学 ${subject} 最常见的基础，再做一个真实的小任务。做完马上复盘一个错误，下次只改那一点。${personaName} 建议每天 10-15 分钟，别一次塞太多。` },
    { question: `学 ${subject} 最常见的错误是什么？`, answer: `最常见是看太多、做太少。看起来懂了，其实没上手。用一个真实例子去做 ${subject}，出错才有东西可改。记下一个错误和一个修正。` },
    { question: `能给我一个 ${subject} 的实际例子吗？`, answer: `选一个你今天就会遇到的场景，用 ${subject} 的方法做一遍。做完问自己：哪一步最弱？下次只练那一步。具体例子永远比空话有用。` },
    { question: `我想每天练 ${subject} 15 分钟，怎么安排？`, answer: `2 分钟选一个小任务，10 分钟实做，3 分钟复盘一个错误。同类任务连续做 3 天再换。短但每天做，比一周一次做两小时更有效。` },
    { question: `怎么知道自己在 ${subject} 上有进步？`, answer: `每周做一次同类测试，比较速度、错误和清晰度。如果更快、更准、更少犹豫，就是进步。把结果记下来，不要只靠感觉。` },
    { question: `我在 ${subject} 上卡住了，怎么办？`, answer: `把问题缩小。不要想整个 ${subject}，只选卡住的那一步。用最简单的版本做一次，先做完。卡住通常是步骤太大，不是你不行。` },
    { question: `有 ${subject} 的新手清单吗？`, answer: `有：1）定义今天的小目标 2）专心做 10 分钟 3）对照结果 4）记一个错误 5）定明天的下一步。清单不用长，关键是能执行。` },
    { question: `怎么获得关于 ${subject} 的有用反馈？`, answer: `别只问“我怎么才能学好？”要给出你的实际尝试，问“这一步我该先改什么？”具体作品换来具体反馈。` },
    { question: `学 ${subject} 需要什么工具？`, answer: `最少就够：一个可靠教材、一个练习的地方、一个记录错误的笔记。工具太多会分心。先用基本工具练出问题，再加工具。` },
    { question: `怎么保持 ${subject} 的一致性？`, answer: `把 ${subject} 绑定到已有习惯后面，比如饭后做 10 分钟。设置最低版本：再忙也做 5 分钟。断一次没事，不要连续断两次。` },
    { question: `给我一个 ${subject} 的进阶挑战。`, answer: `同一个 ${subject} 任务，加一个限制：限时、少提示或更难的例子。限制会暴露弱点。能稳定完成，就说明你进阶了。` },
    { question: `如果我要教别人 ${subject}，该怎么教？`, answer: `用三步：解释是什么、给一个简单例子、说一个常见错误。然后让对方立刻试。教 ${subject} 能最快暴露你自己没真正理解的地方。` },
    { question: `我应该问 ${subject} 专家什么问题？`, answer: `问具体经验：“新手最常错哪里？”“你会每天练什么？”“怎么区分好和不好？”这类问题能拿到真经验，不是空话。` },
    { question: `在 ${subject} 上犯错后怎么补救？`, answer: `说清错在哪里，找原因，再用同一个任务重做一次。错误是数据。${personaName} 最怕你不改流程，重复同一个错。` },
    { question: `能给我一个 ${subject} 的一周计划吗？`, answer: `第1天学核心概念；第2天做小练习；第3天重做并修正；第4天做稍难例子；第5天拿反馈；第6天做真实任务；第7天复盘并计划下周。` },
    { question: `在 ${subject} 里，什么算“好”？`, answer: `好的 ${subject} 是清楚、准确、可重复的。别人看得懂，你隔几天再做也能做到差不多水平。先追求稳定，再追求花哨。` },
    { question: `一个对 ${subject} 最有效的建议是什么？`, answer: `多做真实练习。看资料只是开始，进步来自尝试。每天 15 分钟专注练 ${subject}，一个月后会很明显。` },
    { question: `怎么用真实生活练 ${subject}？`, answer: `选你今天会遇到的场景，把 ${subject} 用一次。不用完美，够用就行。真实场景有压力但最有效，因为你会记住。` },
    { question: `我对 ${subject} 没信心，怎么办？`, answer: `信心来自成功次数。把 ${subject} 切到小到不会失败：做 5 分钟、完成一小步。每次完成记一笔。你需要证据，不是口号。` },
    { question: `如果只有一周学 ${subject}，应该怎么做？`, answer: `集中最常用的 20% 核心。每天一个小练习加一个真实应用，不要贪心。七天后你不会成大师，但会有能用的基础。` },
  ];
}

export function normalizePersona(raw: unknown, input: CreateInput, knowledgeText = ''): Persona {
  const base = fallbackPersona(input, knowledgeText);
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const personaName = asString(record.persona_name ?? record.personaName, base.persona_name);
  const systemPrompt = asString(record.system_prompt ?? record.systemPrompt, base.system_prompt);
  const personalityTraits = asStringArray(record.personality_traits ?? record.personalityTraits, base.personality_traits);
  const rules = asStringArray(record.rules, base.rules);
  const topics = asStringArray(record.topics, base.topics);
  const sampleQa = dedupePairs(asQaList(record.sample_qa ?? record.sampleQa ?? record.qa));
  const filledSamples = sampleQa.length >= 20
    ? sampleQa.slice(0, 20)
    : [
        ...sampleQa,
        ...buildFallbackPairs(
          { persona_name: personaName, system_prompt: systemPrompt, personality_traits: personalityTraits, rules, topics, sample_qa: [] },
          input.language,
          20 - sampleQa.length,
          new Set(sampleQa.map((pair) => pair.question.toLowerCase().trim())),
          input.idea,
          knowledgeText,
        ),
      ];

  const enforced = filledSamples.slice(0, 20).map((p) => ensureFishingFields(p, topics[0] || 'Handle this job precisely'));
  const gated = filterFishingPairs(enforced);
  let finalSamples = gated.kept;
  if (finalSamples.length < 20) {
    const extra = buildFallbackPairs(
      { persona_name: personaName, system_prompt: systemPrompt, personality_traits: personalityTraits, rules, topics, sample_qa: [] },
      input.language, 20 - finalSamples.length, new Set(finalSamples.map((p)=>p.question.toLowerCase().trim())), input.idea, knowledgeText,
    ).map((p) => ensureFishingFields(p, topics[0] || 'Handle this job precisely'));
    finalSamples = [...finalSamples, ...extra].slice(0, 20);
  }
  return {
    persona_name: personaName,
    system_prompt: systemPrompt,
    personality_traits: personalityTraits,
    rules,
    topics,
    sample_qa: finalSamples.slice(0, 20),
  };
}

function knowledgeBlock(knowledgeText?: string): string {
  const k = (knowledgeText || '').trim().slice(0, 8000);
  if (!k) return '';
  return [
    '',
    'USER KNOWLEDGE (use this as the source of facts):',
    k,
    '',
    'Rules for knowledge: Use ONLY the user knowledge above for facts. Do NOT invent facts not present in it. Generate Q&As that teach this knowledge.',
  ].join('\n');
}

function jobBlock(job?: string): string {
  const j = (job || '').trim().slice(0, 200);
  const base = [
    '',
    'This AI does ONE job precisely. Generate Q&As ONLY for this job. Be precise: use exact prices, names, rules from user knowledge. No general answers.',
  ];
  if (!j) return base.join('\n');
  return [
    '',
    `This bot's JOB is to replace this redundant work: ${j}.`,
    'This AI does ONE job precisely. Generate Q&As ONLY for this job. Be precise: use exact prices, names, rules from user knowledge. No general answers.',
    'Generate Q&As that are the exact repeatable tasks, not general chat. Each Q&A must be a real task the user repeats.',
  ].join('\n');
}

export async function generatePersona(
  input: CreateInput,
  options?: CoachOptions,
): Promise<CoachOutput<Persona>> {
  const resolved = resolveCoach(options);
  const knowledgeText = (options?.knowledgeText || '').trim().slice(0, 8000);
  const job = (options?.job || '').trim().slice(0, 200);
  if (!resolved.apiKey) {
    const label = providerLabel(resolved.provider);
    return {
      value: fallbackPersona(input, knowledgeText),
      demoMode: true,
      notice:
        resolved.provider === 'gemini'
          ? 'Demo Mode: no Gemini key found. Add your Gemini key or continue in Demo Mode.'
          : `Demo Mode: no ${label} key found. Add your ${label} key or switch to Gemini / Demo Mode.`,
    };
  }

  try {
    const persona = await callCoachJson<unknown>(
      {
        system: COACH_SYSTEM_PROMPT + jobBlock(job) + knowledgeBlock(knowledgeText),
        prompt: buildPersonaPrompt(input) + jobBlock(job) + knowledgeBlock(knowledgeText),
        temperature: 0.9,
        maxTokens: 8192,
        json: true,
        timeoutMs: 45_000,
      },
      resolved,
    );
    return { value: normalizePersona(persona, input, knowledgeText), demoMode: false };
  } catch (error) {
    if (error instanceof CoachKeyError) throw error;
    if (error instanceof CoachGenerationError) throw error;
    return {
      value: fallbackPersona(input, knowledgeText),
      demoMode: true,
      notice: `Coach API unavailable (${(error as Error).message}). Using the built-in sample Coach instead.`,
    };
  }
}

/** Batch call: 50 more pairs, different topics, same style. */
export async function generateMorePairs(
  persona: Persona,
  existingQuestions: string[],
  count = 50,
  options?: CoachOptions,
): Promise<CoachOutput<QAPair[]>> {
  const resolved = resolveCoach(options);
  if (!resolved.apiKey) {
    return { value: fallbackExtraPairs(persona, existingQuestions, count), demoMode: true };
  }

  const avoid = existingQuestions.slice(-40).map((q) => `- ${q}`).join('\n');
  const prompt = [
    `Persona name: ${persona.persona_name}`,
    `System prompt: ${persona.system_prompt}`,
    `Personality traits: ${persona.personality_traits.join(', ')}`,
    `Topics: ${persona.topics.join(', ')}`,
    avoid ? `Questions already covered (do not repeat):\n${avoid}` : '',
    `Generate ${count} more Q&A pairs for this persona, different topics, same style. Output JSON array only.`,
    `Each item must include: question, coreAbility, method (FISHING METHOD with 3-4 reusable steps), reasoning (apply method to this question), answer (precise final answer). Teach HOW TO FISH, not just give a fish.`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const parsed = await callCoachJson<unknown>(
      {
        system: COACH_SYSTEM_PROMPT,
        prompt,
        temperature: 0.95,
        maxTokens: 8192,
        json: true,
        timeoutMs: 45_000,
      },
      resolved,
    );
    const list = Array.isArray(parsed)
      ? parsed
      : ((parsed as Record<string, unknown>)?.pairs ??
        (parsed as Record<string, unknown>)?.sample_qa ??
        (parsed as Record<string, unknown>)?.qa);
    let pairs = dedupePairs(asQaList(list), new Set(existingQuestions.map((q) => q.toLowerCase().trim())));
    pairs = pairs.map((p) => ensureFishingFields(p, (persona.topics && persona.topics[0]) || 'Handle this job precisely'));
    const gated = filterFishingPairs(pairs);
    pairs = gated.kept;
    if (pairs.length === 0) throw new CoachGenerationError();
    return { value: pairs.slice(0, count), demoMode: false };
  } catch (error) {
    if (error instanceof CoachKeyError) throw error;
    if (error instanceof CoachGenerationError) throw error;
    return { value: fallbackExtraPairs(persona, existingQuestions, count), demoMode: true };
  }
}

/** Chat preview: the Coach role-plays the Trainee so the user can test the persona. */
export async function chatAsTrainee(
  persona: Persona,
  history: { role: 'user' | 'assistant'; content: string }[],
  options?: CoachOptions,
): Promise<{ reply: string; demoMode: boolean }> {
  const lastUserMessage = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
  const resolved = resolveCoach(options);

  const sampleContext = (persona.sample_qa || [])
    .slice(0, 20)
    .map((qa, i) => `Q${i + 1}: ${qa.question}\nA${i + 1}: ${qa.answer}`)
    .join('\n\n');

  if (!resolved.apiKey) {
    return { reply: fallbackChatReply(persona, lastUserMessage, history.length), demoMode: true };
  }

  try {
    // Flatten history into one prompt for provider-agnostic simplicity.
    const transcript = history
      .map((m) => `${m.role === 'user' ? 'User' : persona.persona_name}: ${m.content}`)
      .join('\n');
    const text = await callCoachText(
      {
        system: [
          persona.system_prompt,
          '',
          'You are role-playing as the Trainee AI in a chat preview. Stay fully in character, keep replies under 120 words, and never mention that you are a simulation or a language model.',
          sampleContext ? '\nReference Q&As (style/knowledge):\n' + sampleContext : '',
        ].join('\n'),
        prompt: transcript || lastUserMessage,
        temperature: 0.85,
        maxTokens: 500,
        timeoutMs: 45_000,
      },
      resolved,
    );
    return { reply: text.trim(), demoMode: false };
  } catch (error) {
    if (error instanceof CoachKeyError) throw error;
    return { reply: fallbackChatReply(persona, lastUserMessage, history.length), demoMode: true };
  }
}

export function fallbackExtraPairs(persona: Persona, existingQuestions: string[], count: number, idea = ''): QAPair[] {
  return buildFallbackPairs(
    persona,
    detectLanguageFromPersona(persona),
    Math.min(count, TARGET_DATASET_SIZE),
    new Set(existingQuestions.map((q) => q.toLowerCase().trim())),
    idea || persona.persona_name,
  );
}

function detectLanguageFromPersona(persona: Persona): Language {
  const haystack = `${persona.system_prompt} ${persona.persona_name}`.toLowerCase();
  if (haystack.includes('cantonese') || /[\u3400-\u9fff]/.test(persona.system_prompt)) {
    return 'Cantonese + English';
  }
  return 'English Only';
}

function fallbackChatReply(persona: Persona, message: string, turnCount: number): string {
  const language = detectLanguageFromPersona(persona);
  // Try to answer from the sample Q&As (demo preview grounded in samples).
  const msg = (message || '').toLowerCase();
  const hit = (persona.sample_qa || []).find((qa) => {
    const q = qa.question.toLowerCase();
    return q.includes(msg.slice(0, 18)) || msg.split(/\s+/).filter((w) => w.length > 3).some((w) => q.includes(w));
  });
  if (hit) {
    return `${hit.answer}`;
  }
  const topic = persona.topics[turnCount % Math.max(persona.topics.length, 1)] ?? 'this';
  if (language === 'Cantonese + English') {
    return `${persona.persona_name}：收到你講「${message || '你好'}」。我會用 ${persona.personality_traits[0] ?? 'friendly'} 嘅方式答你。先講重點：${topic} 要由細步開始。你想我示範一句俾你跟住講嗎？`;
  }
  if (isChineseLanguage(language)) {
    return `${persona.persona_name}：收到你说“${message || '你好'}”。我会用${persona.personality_traits[0] ?? '友好'}的方式回答你。先抓重点：${topic} 先从小一步开始。要我给你示范一句吗？`;
  }
  const sample = (persona.sample_qa || [])[turnCount % Math.max((persona.sample_qa || []).length, 1)];
  if (sample) return `${persona.persona_name}: ${sample.answer}`;
  return `${persona.persona_name} here. My ${persona.personality_traits[0]?.toLowerCase() ?? 'friendly'} take: start ${topic} with one small, real example. Want me to show you a line you can copy?`;
}
