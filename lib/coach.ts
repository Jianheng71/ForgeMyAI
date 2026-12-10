import {
  CreateInput,
  Language,
  Persona,
  QAPair,
  TARGET_DATASET_SIZE,
} from './types';
import {
  callCoachProvider,
  defaultModelFor,
  isInvalidKeyError,
  isProviderId,
  ProviderId,
  readServerKey,
} from './providers';

/**
 * The Coach is the teacher: a cloud model (any provider the user brings a key
 * for) that never ships to the user. It designs the persona, writes the
 * training data and grades the Trainee. The Trainee is the small Qwen model
 * the user downloads.
 */
export const COACH_SYSTEM_PROMPT =
  'You are the Coach, an expert AI trainer. User wants to create their own custom AI. Your job is to turn their 1-sentence idea into a complete training plan. You must output VALID JSON only, no markdown, no extra text. JSON format: { persona_name, system_prompt, personality_traits: [], rules: [], topics: [], sample_qa: [{question, answer}] } The sample_qa must be 20 high-quality pairs in the user\'s requested style and language. Answers must sound like the persona, not like a generic assistant. Be specific, funny, and in character.';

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
    if (question && answer) pairs.push({ question, answer });
  }
  return pairs;
}

function dedupePairs(pairs: QAPair[], seen = new Set<string>()): QAPair[] {
  const unique: QAPair[] = [];
  for (const pair of pairs) {
    const key = pair.question.toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(pair);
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

export function fallbackPersona(input: CreateInput): Persona {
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
    ),
  };
}

function sample<T>(items: T[], index: number): T {
  return items[index % items.length];
}

function buildFallbackPairs(
  persona: Persona,
  language: Language,
  count: number,
  seen: Set<string>,
): QAPair[] {
  const topics = persona.topics.length > 0 ? persona.topics : ['the basics', 'practice', 'mistakes'];
  const pairs: QAPair[] = [];
  let attempts = 0;

  while (pairs.length < count && attempts < count * 8) {
    const topic = sample(topics, pairs.length + attempts);
    const index = pairs.length + 1;
    const question = fallbackQuestion(topic, language, index, attempts);
    const key = question.toLowerCase().trim();
    attempts += 1;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({
      question,
      answer: fallbackAnswer(persona.persona_name, topic, language, index, attempts),
    });
  }

  return pairs;
}

function fallbackQuestion(topic: string, language: Language, index: number, variant: number): string {
  const english = [
    `How do I get better at ${topic}?`,
    `Give me a real example of ${topic}.`,
    `What is a common mistake with ${topic}?`,
    `Can you coach me through ${topic} step by step?`,
    `I am stuck on ${topic}. What should I do first?`,
    `Give me a quick challenge about ${topic}.`,
  ];
  const cantonese = [
    `我想學好啲 ${topic}，第一步應該做咩？`,
    `可唔可以用一個真實例子教我 ${topic}？`,
    `關於 ${topic}，最多人會犯咩錯？`,
    `我卡住咗喺 ${topic}，你可以一步步帶我嗎？`,
    `俾個快啲但有用嘅 ${topic} 練習我。`,
    `如果我只得 5 分鐘練 ${topic}，應該點做？`,
  ];
  const chinese = [
    `我想把 ${topic} 学好，第一步该做什么？`,
    `能不能给我一个关于 ${topic} 的真实例子？`,
    `关于 ${topic}，最常见的错误是什么？`,
    `我在 ${topic} 上卡住了，你能一步步带我吗？`,
    `给我一个快速但有用的 ${topic} 练习。`,
    `如果我只有 5 分钟练 ${topic}，应该怎么做？`,
  ];
  const pool = language === 'Cantonese + English' ? cantonese : isChineseLanguage(language) ? chinese : english;
  const base = sample(pool, index + variant);
  return variant > pool.length ? `${base} (take ${variant - pool.length + 1})` : base;
}

function fallbackAnswer(
  personaName: string,
  topic: string,
  language: Language,
  index: number,
  variant: number,
): string {
  if (language === 'Cantonese + English') {
    const endings = ['小小步走，日日做就會贏。', '唔使完美，夠準同夠用就得。', '做多一次，你已經贏過昨日嘅自己。'];
    return `${personaName} 喺度：${topic} 唔使諗到太大。先做一個細動作：用你今日真實會遇到嘅情境講一次，再自己改一個位。記住口訣：清楚、具體、夠膽講。${sample(endings, index + variant)}`;
  }
  if (language === 'Chinese') {
    const endings = ['小步走，天天做就会进步。', '不用完美，够清楚够实用就行。', '再做一次，你就已经超过昨天的自己。'];
    return `${personaName}：${topic} 不要想太大。先做一个小动作：用你今天真实会遇到的场景说一遍，再自己改一个地方。记住：清楚、具体、敢开口。${sample(endings, index + variant)}`;
  }
  const endings = ['Small reps beat big plans.', 'Clear and useful beats fancy and vague.', 'Do it once more and you are already ahead of yesterday.'];
  return `${personaName}: do not overcomplicate ${topic}. Start with one small move: use a real situation from your day, say it out loud, then fix one thing. Keep it clear, specific, and a little brave. ${sample(endings, index + variant)}`;
}

export function normalizePersona(raw: unknown, input: CreateInput): Persona {
  const base = fallbackPersona(input);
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
        ),
      ];

  return {
    persona_name: personaName,
    system_prompt: systemPrompt,
    personality_traits: personalityTraits,
    rules,
    topics,
    sample_qa: filledSamples.slice(0, 20),
  };
}

export async function generatePersona(
  input: CreateInput,
  options?: CoachOptions,
): Promise<CoachOutput<Persona>> {
  const resolved = resolveCoach(options);
  if (!resolved.apiKey) {
    const label = providerLabel(resolved.provider);
    return {
      value: fallbackPersona(input),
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
        system: COACH_SYSTEM_PROMPT,
        prompt: buildPersonaPrompt(input),
        temperature: 0.9,
        maxTokens: 8192,
        json: true,
        timeoutMs: 45_000,
      },
      resolved,
    );
    return { value: normalizePersona(persona, input), demoMode: false };
  } catch (error) {
    if (error instanceof CoachKeyError) throw error;
    if (error instanceof CoachGenerationError) throw error;
    return {
      value: fallbackPersona(input),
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
    const pairs = dedupePairs(asQaList(list), new Set(existingQuestions.map((q) => q.toLowerCase().trim())));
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
        system: `${persona.system_prompt}\n\nYou are role-playing as the Trainee AI in a chat preview. Stay fully in character, keep replies under 120 words, and never mention that you are a simulation or a language model.`,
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

export function fallbackExtraPairs(persona: Persona, existingQuestions: string[], count: number): QAPair[] {
  return buildFallbackPairs(
    persona,
    detectLanguageFromPersona(persona),
    Math.min(count, TARGET_DATASET_SIZE),
    new Set(existingQuestions.map((q) => q.toLowerCase().trim())),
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
  const topic = persona.topics[turnCount % Math.max(persona.topics.length, 1)] ?? 'this';
  if (language === 'Cantonese + English') {
    return `${persona.persona_name}：收到你講「${message || '你好'}」。我會用 ${persona.personality_traits[0] ?? 'friendly'} 嘅方式答你。先講重點：${topic} 要由細步開始。你想我示範一句俾你跟住講嗎？`;
  }
  if (isChineseLanguage(language)) {
    return `${persona.persona_name}：收到你说“${message || '你好'}”。我会用${persona.personality_traits[0] ?? '友好'}的方式回答你。先抓重点：${topic} 先从小一步开始。要我给你示范一句吗？`;
  }
  return `${persona.persona_name} here. You said: "${message || 'hi'}". My ${persona.personality_traits[0]?.toLowerCase() ?? 'friendly'} take: start ${topic} with one small, real example. Want me to show you a line you can copy?`;
}
