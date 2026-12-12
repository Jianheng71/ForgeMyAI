import {
  CreateInput,
  Language,
  Persona,
  QAPair,
  RepoKnowledge,
  TARGET_DATASET_SIZE,
} from './types';
import { filterFishingPairs, methodsAreDistinctAcrossJobs, qualityGate } from './quality-gate';
import {
  callCoachProvider,
  defaultModelFor,
  isInvalidKeyError,
  isProviderId,
  ProviderId,
  readServerKey,
} from './providers';
import {
  COACH_STYLE,
  applySocraticMix,
  buildCurriculum,
  buildGoodVsBad,
  collectAbilities,
  simulateDiagnosis,
} from './adaptive';
import { trainingConfigFor } from './training-config';
import { detectDemoDomain, DEMO_SAMPLES, buildGenericDemoPairs } from './demo-samples';
import { demoAnswer } from './bot-app';
import {
  extractPriceItems,
  formatMoney,
  fractionBreakdown,
  orderBreakdown,
  solveFraction,
} from './demo-calc';

/**
 * The Coach is the teacher: a cloud model (any provider the user brings a key
 * for) that never ships to the user. It designs the persona, writes the
 * training data and grades the Trainee. The Trainee is the small Qwen model
 * the user downloads.
 */
export const COACH_SYSTEM_PROMPT =
  'You are the Coach, an expert AI trainer. User wants to create their own custom AI. Your job is to turn their 1-sentence idea into a complete training plan. METHOD FIRST: define the Method + Knowledge for each core ability before writing Q&As, then generate Q&As that follow that Method exactly. No Q&A may break the Method. No guessing ("Around $50") - every answer must show steps and the exact result. You must output VALID JSON only, no markdown, no extra text. JSON format: { persona_name, system_prompt, personality_traits: [], rules: [], topics: [], sample_qa: [{question, coreAbility, method, reasoning, answer}] } The sample_qa must be 20 high-quality pairs in the user\'s requested style and language. Teach HOW TO FISH, not just give a fish. Do NOT just give answer. Teach METHOD first, then apply method to question. Each Q&A must include: coreAbility (name), method (FISHING METHOD: 3-4 steps the bot must follow for ANY question like this, reusable when numbers/names change), reasoning (apply method to THIS question with concrete values), answer (precise final answer with steps). For each core ability, generate Q&As that use the same method with different values. Be specific and in character. You are a patient, precise coach. You diagnose, you build curriculum, you ask Socratic questions, you show Good vs Bad, you reteach weak spots. You do NOT lecture randomly. You teach HOW TO FISH.';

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
  /** v4 PRO: real repo docs fetched for grounding. */
  repoKnowledge?: RepoKnowledge;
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
    const source = asString(record.source ?? '');
    if (question && answer) pairs.push({ question, answer, ...(coreAbility ? { coreAbility } : {}), ...(method ? { method } : {}), ...(reasoning ? { reasoning } : {}), ...(source ? { source } : {}) });
  }
  return pairs;
}

function ensureFishingFields(pair: QAPair, fallbackAbility = 'Handle this job precisely', idea = ''): QAPair {
  if (pair.method && pair.method.trim().length > 20) return pair;
  const kind = detectJobKind(`${idea} ${pair.question} ${fallbackAbility}`);
  const specific = buildSpecificMethod(kind, '', idea);
  const reasoning = pair.reasoning?.trim() || `Apply method: identify the request "${pair.question.slice(0, 60)}", use the relevant fact/rule, then give the precise answer.`;
  const coreAbility = pair.coreAbility?.trim() || specific.coreAbility || fallbackAbility;
  return { ...pair, coreAbility, method: specific.method, reasoning };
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

export function fallbackPersona(input: CreateInput, knowledgeText = '', repoKnowledge?: RepoKnowledge): Persona {
  const seed = personaSeed(input);
  const languageInstruction = languageLine(input.language);
  const topicLine = seed.topics.join(', ');
  const repoPairs = repoKnowledge && repoKnowledge.repos.length > 0
    ? buildRepoDemoPairs(repoKnowledge, seed.name, knowledgeText, 40)
        .filter((pair) => qualityGate(pair, repoKnowledge).pass)
        .slice(0, 20)
    : [];
  const hasRepoGrounding = repoPairs.length > 0;
  const sampleQa = hasRepoGrounding
    ? repoPairs
    : buildFallbackPairs(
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
        `${input.idea}${input.job ? ` ${input.job}` : ''}`,
        knowledgeText,
      );

  return {
    persona_name: seed.name,
    system_prompt: [
      `You are ${seed.name}.`,
      `Your job: ${input.idea}.`,
      `Personality: ${seed.traits.join(', ')}.`,
      languageInstruction,
      `Focus on: ${topicLine}.`,
      'Stay in character. Be specific. Avoid generic chatbot filler.',
      ...(hasRepoGrounding
        ? [
            `PRO repo grounding: use ONLY facts and code from ${repoKnowledge!.repos.map((repo) => repo.name).join(', ')} plus user knowledge. Never invent code. Cite the repo name when answering.`,
          ]
        : []),
      ...seed.rules.map((rule) => `Rule: ${rule}`),
    ].join(' '),
    personality_traits: seed.traits,
    rules: seed.rules,
    topics: seed.topics,
    sample_qa: sampleQa,
    ...(hasRepoGrounding ? { repoKnowledge } : {}),
  };
}

function sample<T>(items: T[], index: number): T {
  return items[index % items.length];
}

/**
 * Demo Mode samples. These are hand-written (not template-swapped) so the
 * preview ZIP is honest and usable. Real training still needs a real provider key.
 */
type JobKind = 'shop' | 'tutor' | 'creator' | 'office' | 'coach' | 'finance' | 'generic';

type MethodSpec = { coreAbility: string; method: string };

type MethodRegistry = {
  total: MethodSpec;
  price: MethodSpec;
  complaint: MethodSpec;
  fraction: MethodSpec;
  explain: MethodSpec;
  caption: MethodSpec;
  office: MethodSpec;
  coach: MethodSpec;
  generic: MethodSpec;
};

function detectJobKind(text: string): JobKind {
  const t = text.toLowerCase();
  if (/(npv|irr|loan|mortgage|amortiz|finance|tax|valuation|dcf|cash flow|monthly payment)/.test(t)) return 'finance' as JobKind;
  // Writing jobs win over venue words: "cafe captions" is a caption job, not a shop job.
  if (/(caption|ig\b|instagram|social post|email|copywrit|write|creator|content)/.test(t)) return 'creator';
  if (/(tutor|student|fraction|math|dse|homework|school|teach)/.test(t)) return 'tutor';
  if (/(report|summar|meeting|notes|office|weekly)/.test(t)) return 'office';
  if (/(gym|coach|form|squat|workout|training)/.test(t)) return 'coach';
  if (/(shop|cafe|bubble tea|menu|price|delivery|customer|order|restaurant|store)/.test(t)) return 'shop';
  return 'generic';
}

function extractPrices(text: string): { name: string; price: number; each: boolean }[] {
  return extractPriceItems(text);
}

function shortItemName(value: string): string {
  return value
    .replace(/\s+(?:base|topping|fee|price|cost)$/i, '')
    .replace(/^(?:menu|price|cost|and|with|plus|for|item|items)\s+/i, '')
    .trim();
}

function pluralize(value: string, count: number): string {
  if (count === 1 || /s$/i.test(value)) return value;
  return `${value}s`;
}

function findPriceItemBy(items: { name: string; price: number }[], pattern: RegExp): { name: string; price: number } | undefined {
  return items.find((item) => pattern.test(item.name));
}

function buildMethodRegistry(kind: JobKind, knowledgeText: string, idea: string): MethodRegistry {
  const prices = extractPrices(`${knowledgeText}\n${idea}`);
  const base = findPriceItemBy(prices, /bubble|tea|base|main|drink|coffee|latte/i) || prices[0];
  const topping = findPriceItemBy(prices, /pearl|boba|topping|extra|add/i) || prices.find((item) => item !== base) || prices[1];
  const delivery = findPriceItemBy(prices, /deliver|shipping|fee/i) || prices.find((item) => item !== base && item !== topping) || prices[2];
  const baseText = base ? `${shortItemName(base.name)} $${base.price}` : 'base item price';
  const toppingText = topping ? `${shortItemName(topping.name)} $${topping.price} each` : 'topping price';
  const deliveryText = delivery ? `${shortItemName(delivery.name)} $${delivery.price}` : 'delivery fee';

  return {
    total: {
      coreAbility: 'Shop-Calculate Total: Calculate the order total',
      method: `FISHING METHOD: Step 1: Base price from menu (${baseText}). Step 2: Topping price x count (${toppingText} x how many the user asks for). Step 3: Delivery fee (${deliveryText} if delivery is requested). Step 4: Add all: Base + Topping*count + Delivery = Total. Show the breakdown line by line.`,
    },
    price: {
      coreAbility: 'Shop-Recall Price: Look up the exact price',
      method: `FISHING METHOD: Step 1: Find the exact item in the menu knowledge (for example ${baseText}). Step 2: Read the price next to that item. Step 3: If the price says each, multiply by the quantity asked. Step 4: State the price and the exact menu fact you used.`,
    },
    complaint: {
      coreAbility: 'Shop-Handle Complaint: Handle a customer complaint',
      method: `FISHING METHOD: Step 1: Listen and restate the complaint without arguing. Step 2: Check the exact rule in the knowledge (refund, remake, delivery). Step 3: Offer the fix that rule allows (remake, refund or credit). Step 4: Confirm the customer is satisfied and note what went wrong.`,
    },
    fraction: {
      coreAbility: 'Tutor-Fractions: Add fractions with different denominators',
      method: `FISHING METHOD: Step 1: Find common denominator (LCM) of the denominators. Step 2: Convert both fractions to that denominator. Step 3: Add numerators. Step 4: Keep the denominator, simplify if possible. Example: 3/4 + 2/3 -> LCM 12 -> 9/12 + 8/12 = 17/12.`,
    },
    explain: {
      coreAbility: 'Tutor-Explain: Explain a concept step by step',
      method: `FISHING METHOD: Step 1: Say the idea in one plain sentence. Step 2: Show one small numeric example. Step 3: Name the most common mistake. Step 4: Give one quick check question so the student proves they understood.`,
    },
    caption: {
      coreAbility: 'Creator-Caption: Write on-brand captions',
      method: `FISHING METHOD: Step 1: Read the brand voice and audience from the knowledge. Step 2: Pick one product or moment as the hook. Step 3: Write 2-3 short lines in that voice. Step 4: End with one clear call to action and check the tone against the brand rules.`,
    },
    office: {
      coreAbility: 'Summarize notes into a report',
      method: `FISHING METHOD: Step 1: Extract decisions, action items, and owners from the notes. Step 2: Group related points under clear headings. Step 3: Write one-line summaries with dates and numbers. Step 4: End with next actions and deadlines.`,
    },
    coach: {
      coreAbility: 'Coach repeatable form corrections',
      method: `FISHING METHOD: Step 1: Identify the movement and the user's current form issue. Step 2: Give one cue that fixes the root cause. Step 3: Prescribe sets and reps plus a check for next session. Step 4: Ask for a video or feedback and adjust one variable.`,
    },
    generic: {
      coreAbility: 'Handle the repeated job precisely',
      method: `FISHING METHOD: Step 1: Identify the exact request from the user's words. Step 2: Look up the matching fact or rule in the knowledge. Step 3: Apply that rule to the specific values in the question. Step 4: Give the precise answer with a short breakdown.`,
    },
  };
}

function buildSpecificMethod(kind: JobKind, knowledgeText: string, idea: string): MethodSpec {
  const registry = buildMethodRegistry(kind, knowledgeText, idea);
  switch (kind) {
    case 'shop':
      return registry.total;
    case 'tutor':
      return registry.fraction;
    case 'creator':
      return registry.caption;
    case 'office':
      return registry.office;
    case 'coach':
      return registry.coach;
    default:
      return registry.generic;
  }
}

function methodForQuestion(kind: JobKind, question: string, registry: MethodRegistry): MethodSpec {
  const q = question.toLowerCase();
  if (kind === 'shop') {
    if (/(complaint|refund|late|missing|spoil|cold|spill|angry|unhappy|dissatisf|not happy|upset|escalat|wrong)/.test(q)) {
      return registry.complaint;
    }
    const isTotal = /(total|order|deliver|shipping|with\s+\d+\s*(?:pearl|boba|topping|extra)|plus|\+\s*\$)/.test(q);
    return isTotal ? registry.total : registry.price;
  }
  if (kind === 'tutor') {
    const isFraction = /(\d+\s*\/\s*\d+)|fraction|denominator|numerator/.test(q);
    return isFraction ? registry.fraction : registry.explain;
  }
  if (kind === 'creator') return registry.caption;
  if (kind === 'office') return registry.office;
  if (kind === 'coach') return registry.coach;
  return registry.generic;
}

function fillWithRecall(
  pairs: QAPair[],
  items: string[],
  kind: JobKind,
  registry: MethodRegistry,
  personaName: string,
  all: string,
): QAPair[] {
  const templates = [
    (it: string) => ({
      question: `What can you tell me about ${it}?`,
      answer: `Based on the knowledge I was given: ${it}. ${personaName} here — I only answer from the info you uploaded, so if you need more detail, add it to the knowledge.`,
    }),
    (it: string) => ({
      question: `Do you have ${it}?`,
      answer: `Yes — from the uploaded knowledge: ${it}. If you want exact options or prices, I can only confirm what is in that knowledge.`,
    }),
    (it: string) => ({
      question: `How much is ${it}?`,
      answer: `From the uploaded knowledge: ${it}. I’m using the facts you provided, not guessing.`,
    }),
    (it: string) => ({
      question: `Give me details about ${it}.`,
      answer: `Here is what the knowledge says: ${it}. If something is missing, upload more details and I’ll use them.`,
    }),
    (it: string) => ({
      question: `A customer asks about ${it}. What should I say?`,
      answer: `You can say: "${it}." That answer comes directly from your uploaded knowledge, so it stays accurate.`,
    }),
    (it: string) => ({
      question: `Is ${it} available?`,
      answer: `According to the uploaded knowledge: ${it}. I won’t invent availability beyond what the knowledge says.`,
    }),
    (it: string) => ({
      question: `What should I know about ${it}?`,
      answer: `Key fact from your knowledge: ${it}. ${personaName} can answer follow-up questions based on the same uploaded info.`,
    }),
    (it: string) => ({
      question: `Can you recommend something related to ${it}?`,
      answer: `From what I know: ${it}. I can only recommend items or facts that appear in your uploaded knowledge.`,
    }),
  ];
  let i = 0;
  while (pairs.length < 20 && i < 160) {
    const item = items[Math.max(items.length - 1, 0)] ? items[i % Math.max(items.length, 1)] : all.slice(0, 60);
    const template = templates[i % templates.length];
    i += 1;
    const basePair = template(item);
    if (pairs.some((pair) => pair.question === basePair.question)) continue;
    const spec = methodForQuestion(kind, basePair.question, registry);
    pairs.push({
      question: basePair.question,
      coreAbility: spec.coreAbility,
      method: spec.method,
      reasoning: `Apply method to "${basePair.question.slice(0, 70)}" using only the uploaded knowledge.`,
      answer: basePair.answer,
    });
  }
  return pairs;
}

function buildShopDemoPairs(
  knowledgeText: string,
  idea: string,
  registry: MethodRegistry,
  personaName: string,
  items: string[],
): QAPair[] {
  const prices = extractPrices(`${knowledgeText}\n${idea}`);
  const base = findPriceItemBy(prices, /bubble|tea|base|main|drink|coffee|latte/i) || prices[0];
  const topping = findPriceItemBy(prices, /pearl|boba|topping|extra|add/i) || prices.find((item) => item !== base) || prices[1];
  const delivery = findPriceItemBy(prices, /deliver|shipping|fee/i) || prices.find((item) => item !== base && item !== topping) || prices[2];
  const pairs: QAPair[] = [];

  if (base && topping) {
    const count = 2;
    const deliveryPrice = delivery?.price ?? 0;
    const total = base.price + topping.price * count + deliveryPrice;
    const baseName = shortItemName(base.name);
    const toppingName = shortItemName(topping.name);
    const toppingPlural = pluralize(toppingName, count);
    const breakdown = orderBreakdown({
      baseName,
      basePrice: base.price,
      toppingName,
      toppingPrice: topping.price,
      toppingCount: count,
      delivery: deliveryPrice,
      total,
    }).join('\n');
    const reasoning = `Apply the total method: base ${baseName} $${base.price}; topping ${toppingName} $${topping.price} x ${count}; delivery $${deliveryPrice}. Then add them.`;

    pairs.push({
      question: `How much is ${baseName} with ${count} ${toppingPlural.toLowerCase()} + delivery ${formatMoney(deliveryPrice)}?`,
      coreAbility: registry.total.coreAbility,
      method: registry.total.method,
      reasoning,
      answer: breakdown,
    });
    pairs.push({
      question: `How much is ${baseName} with ${count} ${toppingPlural.toLowerCase()} + delivery?`,
      coreAbility: registry.total.coreAbility,
      method: registry.total.method,
      reasoning,
      answer: breakdown,
    });
    pairs.push({
      question: `Customer orders ${baseName} with ${count} ${toppingPlural.toLowerCase()} and delivery. What is the total?`,
      coreAbility: registry.total.coreAbility,
      method: registry.total.method,
      reasoning,
      answer: breakdown,
    });
    pairs.push({
      question: `How much is ${baseName}?`,
      coreAbility: registry.price.coreAbility,
      method: registry.price.method,
      reasoning: `Apply the price method: find ${baseName} in the menu, read the price, and do not add anything the customer did not ask for.`,
      answer: `Step 1: Find ${baseName} in the menu knowledge.\nStep 2: The price is ${formatMoney(base.price)}.\nStep 3: No quantity was requested, so no multiplication is needed.\nAnswer: ${formatMoney(base.price)}`,
    });
    pairs.push({
      question: `How much are ${toppingPlural.toLowerCase()}?`,
      coreAbility: registry.price.coreAbility,
      method: registry.price.method,
      reasoning: `Apply the price method: find ${toppingName} in the menu and read the per-item price.`,
      answer: `From the menu knowledge: ${toppingName} is ${formatMoney(topping.price)} each. Multiply by the quantity only if the customer asks for more than one.`,
    });
  }

  if (delivery) {
    pairs.push({
      question: 'How much is delivery?',
      coreAbility: registry.price.coreAbility,
      method: registry.price.method,
      reasoning: 'Apply the price method: find the delivery line in the knowledge and read the fee.',
      answer: `From the menu knowledge: delivery is ${formatMoney(delivery.price)}.`,
    });
  }

  if (base) {
    pairs.push({
      question: `What is the base price of ${shortItemName(base.name)}?`,
      coreAbility: registry.price.coreAbility,
      method: registry.price.method,
      reasoning: `Apply the price method: find ${shortItemName(base.name)} in the menu and read the base price.`,
      answer: `The base price is ${formatMoney(base.price)}. This is the price before toppings and delivery.`,
    });
  }

  // The Hard core ability: complaints are what the Coach reteaches later.
  const complaints: QAPair[] = [
    {
      question: 'A customer says their drink arrived late and wants a refund. How do you handle it?',
      coreAbility: registry.complaint.coreAbility,
      method: registry.complaint.method,
      reasoning: 'Apply the complaint method: restate the problem, check the refund rule in the knowledge, offer only the fix that rule allows, then confirm.',
      answer: [
        'Step 1: Restate it: "Your drink arrived late and you want a refund."',
        'Step 2: Check the delivery and refund rule in the knowledge before promising anything.',
        'Step 3: Offer only the fix that rule allows (refund, remake or credit) and state the exact amount.',
        'Step 4: Confirm the customer is satisfied and note what went wrong.',
        'Answer: Acknowledge the delay, apply your knowledge refund rule exactly, and confirm the fix.',
      ].join('\n'),
    },
    {
      question: 'A customer says the wrong topping was added to their order. What do you do?',
      coreAbility: registry.complaint.coreAbility,
      method: registry.complaint.method,
      reasoning: 'Apply the complaint method: restate the mistake, check the remake rule in the knowledge, offer the allowed fix, then confirm.',
      answer: [
        'Step 1: Restate it: "The wrong topping was added to your order."',
        'Step 2: Check the knowledge for the remake rule for wrong toppings.',
        'Step 3: Offer the remake or the topping refund that the rule allows, and say the exact price of the topping.',
        'Step 4: Confirm the customer is happy and note the mistake for next time.',
        'Answer: Apologise for the wrong topping, apply your knowledge remake rule, and confirm the fix.',
      ].join('\n'),
    },
    {
      question: 'A customer is unhappy because their order arrived cold. How do you respond?',
      coreAbility: registry.complaint.coreAbility,
      method: registry.complaint.method,
      reasoning: 'Apply the complaint method: restate the complaint, check the delivery rule in the knowledge, offer the allowed fix, then confirm.',
      answer: [
        'Step 1: Restate it: "Your order arrived cold."',
        'Step 2: Check the knowledge for the delivery temperature or remake rule.',
        'Step 3: Offer the remake, refund or credit that the rule allows - never invent a policy.',
        'Step 4: Confirm the customer is satisfied and note what went wrong.',
        'Answer: Acknowledge the cold order, apply your knowledge rule exactly, and confirm the fix.',
      ].join('\n'),
    },
  ];
  for (const pair of complaints) {
    if (pairs.some((existing) => existing.question === pair.question)) continue;
    pairs.push(pair);
  }

  return fillWithRecall(pairs, items, 'shop', registry, personaName, items.join(', '));
}

function buildTutorDemoPairs(
  registry: MethodRegistry,
  personaName: string,
  items: string[],
): QAPair[] {
  const pairs: QAPair[] = [];
  const fractionExample = solveFraction('3/4 + 2/3');
  const fractionExample2 = solveFraction('1/2 + 1/3');
  if (fractionExample) {
    pairs.push({
      question: 'What is 3/4 + 2/3?',
      coreAbility: registry.fraction.coreAbility,
      method: registry.fraction.method,
      reasoning: 'Apply the fraction method: LCM 12, convert to 9/12 and 8/12, add numerators, keep denominator.',
      answer: fractionBreakdown(fractionExample).join('\n'),
    });
  }
  if (fractionExample2) {
    pairs.push({
      question: 'What is 1/2 + 1/3?',
      coreAbility: registry.fraction.coreAbility,
      method: registry.fraction.method,
      reasoning: 'Apply the fraction method: LCM 6, convert to 3/6 and 2/6, add numerators, keep denominator.',
      answer: fractionBreakdown(fractionExample2).join('\n'),
    });
  }
  pairs.push(
    {
      question: 'How do I add fractions with different denominators?',
      coreAbility: registry.fraction.coreAbility,
      method: registry.fraction.method,
      reasoning: 'Explain the method steps, then show the 3/4 + 2/3 example with concrete numbers.',
      answer: 'Step 1: Find the common denominator (LCM).\nStep 2: Convert both fractions to that denominator.\nStep 3: Add the numerators.\nStep 4: Keep the denominator and simplify if possible.\nExample: 3/4 + 2/3 -> LCM 12 -> 9/12 + 8/12 = 17/12.',
    },
    {
      question: 'Explain fractions to a beginner.',
      coreAbility: registry.explain.coreAbility,
      method: registry.explain.method,
      reasoning: 'Apply the explanation method: one plain sentence, one small example, one common mistake, one check question.',
      answer: 'A fraction shows part of a whole: the bottom number is how many equal pieces, and the top number is how many you have.\nExample: 3/4 means 3 out of 4 equal pieces.\nCommon mistake: adding the bottom numbers, like 1/2 + 1/3 = 2/5. That is wrong because the piece sizes are different.\nCheck question: What does 2/5 mean in plain words?',
    },
    {
      question: 'Why do we need a common denominator?',
      coreAbility: registry.explain.coreAbility,
      method: registry.explain.method,
      reasoning: 'Apply the explanation method: one plain sentence, a small numeric example, the common mistake, and a quick check.',
      answer: 'You need a common denominator because you can only add pieces that are the same size.\nExample: 1/2 and 1/3 are different-sized pieces, but 3/6 and 2/6 are both sixths, so 3/6 + 2/6 = 5/6.\nCommon mistake: adding tops and bottoms separately.\nCheck question: What common denominator would you use for 1/4 + 1/6?',
    },
    {
      question: 'What is the most common mistake when adding fractions?',
      coreAbility: registry.explain.coreAbility,
      method: registry.explain.method,
      reasoning: 'Apply the explanation method: name the mistake, show the wrong versus right example, and give a check question.',
      answer: 'The most common mistake is adding the denominators: 1/2 + 1/3 is not 2/5.\nThe right way is to convert first: 3/6 + 2/6 = 5/6.\nCheck question: What is wrong with 2/4 + 1/4 = 3/8?',
    },
  );
  return fillWithRecall(pairs, items, 'tutor', registry, personaName, items.join(', '));
}

function buildCreatorDemoPairs(
  knowledgeText: string,
  registry: MethodRegistry,
  personaName: string,
  items: string[],
): QAPair[] {
  const productMatch = knowledgeText.match(/(?:product|item|drink|dish|offer)\s*[:=-]\s*([^.\n]{2,60})/i);
  const product =
    productMatch?.[1]?.trim() ||
    items.find((item) => !/voice|audience|brand|tone|style/i.test(item)) ||
    'the product';
  const voice = knowledgeText.slice(0, 220).replace(/\s+/g, ' ').trim();
  return fillWithRecall(
    [
      {
        question: `Write an IG caption for ${product}.`,
        coreAbility: registry.caption.coreAbility,
        method: registry.caption.method,
        reasoning: `Apply the caption method to ${product}: use the brand voice, one hook, 2-3 short lines, and a clear call to action.`,
        answer: `${product}, made for the moment you need it.\nSmall batch. Big flavour. No fuss.\nTap the link to grab yours today.`,
      },
      {
        question: 'Write a caption in my brand voice.',
        coreAbility: registry.caption.coreAbility,
        method: registry.caption.method,
        reasoning: 'Apply the caption method: read the voice notes, pick one hook, write 2-3 short lines, end with a call to action.',
        answer: voice
          ? `Voice notes I am using: ${voice}.\n\nCaption: Slow down. Sip something good. Made fresh for your everyday break.\nOrder today and make the next one yours.`
          : 'Caption: Slow down. Sip something good. Made fresh for your everyday break.\nOrder today and make the next one yours.',
      },
      {
        question: 'Write a short email about this product.',
        coreAbility: registry.caption.coreAbility,
        method: registry.caption.method,
        reasoning: 'Apply the caption method in email form: keep the brand voice, one hook, short lines, and one call to action.',
        answer: `Subject: A small upgrade to your day\n\nHi,\n\nWe made ${product} for the moments when you want something simple and good. No long wait, no complicated choice.\n\nTap the link to see it.\n\n${personaName}`,
      },
    ],
    items,
    'creator',
    registry,
    personaName,
    items.join(', '),
  );
}


function financeChain(kind: 'npv'|'loan'): string[] {
  if (kind === 'loan') return ['Step 1 List Inputs', 'Step 2 Formula', 'Step 3 CALC monthly rate', 'Step 4 CALC (1+r)^n', 'Step 5 CALC payment', 'Step 6 Verify'];
  return ['Step 1 List Inputs', 'Step 2 Formula', 'Step 3 Calculate Each Part (CALC)', 'Step 4 Verify', 'Step 5 Final Answer'];
}

function buildFinanceDemoPairs(idea: string): QAPair[] {
  const t = (idea||'').toLowerCase();
  const isLoan = /loan|monthly payment|mortgage|amortiz/.test(t) && !/npv/.test(t);
  if (isLoan) {
    const m = 'FISHING METHOD: Step 1: List inputs (P, annual rate, n). Step 2: Write formula M = P*r(1+r)^n/((1+r)^n-1), r=annual/12. Step 3: CALC monthly rate r. Step 4: CALC (1+r)^n. Step 5: CALC M using calculator. Step 6: Verify total paid >= principal.';
    const base = (q:string,a:string):QAPair => ({question:q, coreAbility:'Finance-Loan: Calculate monthly payment', method:m, reasoning:'Apply loan chain: list inputs, formula, CALC each step, verify total.', answer:a});
    const cases = [
      {p:100000, rate:6, n:12}, {p:50000, rate:12, n:24}, {p:20000, rate:5, n:10},
      {p:80000, rate:9, n:36}, {p:150000, rate:7, n:60}, {p:10000, rate:6, n:12}, {p:30000, rate:8, n:18},
      {p:120000, rate:5.5, n:48}, {p:25000, rate:10, n:12}, {p:60000, rate:4, n:24}, {p:90000, rate:6.5, n:36},
      {p:45000, rate:3, n:12}, {p:70000, rate:11, n:24}, {p:110000, rate:5, n:60}, {p:15000, rate:7.5, n:6},
      {p:200000, rate:6, n:120}, {p:35000, rate:9, n:18}, {p:55000, rate:4.5, n:24}, {p:5000, rate:12, n:6}, {p:75000, rate:8, n:36}
    ];
    return cases.slice(0,20).map((t0,i)=>{
      const r=t0.rate/100/12; const pow=Math.pow(1+r,t0.n); const mPay=t0.p*(r*pow)/(pow-1);
      const ans = [
        'Step 1 (List Inputs): P = '+t0.p+', annual rate = '+t0.rate+'%, n = '+t0.n+' months.',
        'Step 2 (Formula): M = P * r(1+r)^n / ((1+r)^n - 1), r = annual/12.',
        'Step 3 (CALC): CALC: r = '+t0.rate+'/100/12 = '+r.toFixed(6),
        'Step 4 (CALC): CALC: (1+r)^n = (1+'+r.toFixed(6)+')^'+t0.n+' = '+pow.toFixed(6),
        'Step 5 (CALC): CALC: M = '+t0.p+' * '+r.toFixed(6)+'*'+pow.toFixed(6)+' / ('+pow.toFixed(6)+' - 1) = '+mPay.toFixed(2),
        'Step 6 (Verify): Payment '+mPay.toFixed(2)+' * '+t0.n+' = '+(mPay*t0.n).toFixed(2)+' >= '+t0.p+'. OK.',
        'Answer: Monthly payment M = '+mPay.toFixed(2)
      ].join('\n');
      const q = i===0 ? 'Loan: P=100000, annual rate 6%, n=12 months. What is the monthly payment M? Show CALC steps.' : 'Loan P='+t0.p+', annual rate '+t0.rate+'%, n='+t0.n+' months. Calculate monthly payment (CALC steps).';
      return base(q,ans);
    });
  }
  const m = 'FISHING METHOD: Step 1: List inputs (cash flows, rate, initial). Step 2: Write formula NPV = Σ CF_t/(1+r)^t - Initial. Step 3: CALC each discounted cash flow. Step 4: CALC sum of PVs minus initial. Step 5: Verify signs and totals.';
  const mk = (cfs:number[], rate:number, initial:number):QAPair => {
    const pvs=cfs.map((cf,i)=>cf/Math.pow(1+rate/100,i+1)); const sum=pvs.reduce((a,b)=>a+b,0); const npv=sum-initial;
    const lines:string[]=[];
    lines.push('Step 1 (List Inputs): Cash flows = ['+cfs.join(', ')+'], rate = '+rate+'%, initial investment = '+initial+'.');
    lines.push('Step 2 (Formula): NPV = Σ CF_t / (1+r)^t - Initial. Use CALC for each term.');
    pvs.forEach((pv,i)=>{ const t=i+1; lines.push('Step 3.'+t+' (CALC): CALC: '+cfs[i]+' / (1+'+(rate/100)+')^'+t+' = '+pv.toFixed(2)); });
    lines.push('Step 4 (CALC): CALC: '+pvs.map(v=>v.toFixed(2)).join(' + ')+' - '+initial+' = '+npv.toFixed(2));
    lines.push('Step 5 (Verify): Sum PVs = '+sum.toFixed(2)+'. '+sum.toFixed(2)+' - '+initial+' = '+npv.toFixed(2)+'. Signs/discounting checked.');
    lines.push('Answer: NPV = '+npv.toFixed(2));
    return { question:'Calculate NPV: cash flows '+cfs.join(', ')+', rate '+rate+'%, initial investment '+initial+'. Show CALC steps and verify.', coreAbility:'Finance-NPV: Calculate net present value', method:m, reasoning:'Apply NPV chain: list inputs, formula, CALC each discounted cash flow, sum, verify.', answer:lines.join('\n') };
  };
  const cases:[number[],number,number][] = [
    [[100,200,300],10,400], [[100,200,300],10,500], [[200,200,200],8,450], [[150,250,350],12,500], [[300,300,100],10,550],
    [[100,100,100,100],10,300], [[500,400,300],15,800], [[250,250,250],5,650], [[120,180,240],10,400], [[80,120,160],10,250],
    [[400,300,200,100],10,700], [[50,150,250,350],9,550], [[1000,500,250],10,1400], [[200,400,600],12,800], [[300,200,100],10,480],
    [[110,220,330],10,450], [[90,180,270],10,380], [[130,260,390],8,600], [[75,150,225],10,320], [[500,500],10,800]
  ];
  return cases.map(c=>mk(c[0],c[1],c[2]));
}
function buildKnowledgeDemoPairs(knowledgeText: string, personaName: string, idea = ''): QAPair[] {
  const raw = knowledgeText.replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
  const facts = raw.filter((line) => line.length >= 3 && line.length <= 160);
  const chunks: string[] = [];
  for (const line of facts) {
    const parts = line.split(/[;,]/).map((part) => part.trim()).filter((part) => part.length >= 2);
    for (const part of parts) chunks.push(part);
  }
  const items = (chunks.length > 0 ? chunks : facts).slice(0, 40);
  const kind = detectJobKind(`${idea} ${knowledgeText} ${personaName}`);
  const registry = buildMethodRegistry(kind, knowledgeText, idea);

  let pairs: QAPair[];
  if (kind === 'finance') {
    pairs = buildFinanceDemoPairs(idea);
  } else if (kind === 'shop') {
    pairs = buildShopDemoPairs(knowledgeText, idea, registry, personaName, items);
  } else if (kind === 'tutor') {
    pairs = buildTutorDemoPairs(registry, personaName, items);
  } else if (kind === 'creator') {
    pairs = buildCreatorDemoPairs(knowledgeText, registry, personaName, items);
  } else {
    pairs = fillWithRecall([], items, kind, registry, personaName, items.join(', '));
  }

  // Guarantee a full 20-row demo set even when the uploaded knowledge is tiny.
  const fallbackSpec =
    kind === 'tutor'
      ? registry.explain
      : kind === 'creator'
        ? registry.caption
        : kind === 'shop'
          ? registry.price
          : kind === 'office'
            ? registry.office
            : kind === 'coach'
              ? registry.coach
              : registry.generic;
  let n = 1;
  while (pairs.length < 20) {
    pairs.push({
      question: `Summarize the key info (${n}).`,
      coreAbility: fallbackSpec.coreAbility,
      method: fallbackSpec.method,
      reasoning: 'Apply the method: combine the facts above into a concise summary, keeping exact prices and names.',
      answer: `Key facts from your uploaded knowledge: ${items.join(', ').slice(0, 500)}`,
    });
    n += 1;
  }
  return pairs.slice(0, 20);
}

type RepoPairInput = {
  question: string;
  coreAbility: string;
  method: string;
  reasoning: string;
  answer: string;
  source: string;
};

function pickRepo(knowledge: RepoKnowledge, pattern: RegExp, fallbackIndex = 0) {
  const byName = knowledge.repos.find((repo) => pattern.test(repo.name));
  if (byName) return byName;
  const byDescription = knowledge.repos.find((repo) => pattern.test(repo.description));
  return byDescription ?? knowledge.repos[fallbackIndex];
}

function repoMethod(coreAbility: string, steps: string[]): MethodSpec {
  return {
    coreAbility,
    method: `FISHING METHOD: ${steps.map((step, index) => `Step ${index + 1}: ${step}`).join(' ')}`,
  };
}

function firstReadmeFact(knowledge: RepoKnowledge): string {
  const lines = knowledge.repoText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 40 && !line.startsWith('===') && !line.startsWith('URL:') && !line.startsWith('LICENSE:') && !line.startsWith('README') && !line.startsWith('EXAMPLE'));
  return (lines[0] || 'the repository README explains what it does and how to use it.').slice(0, 240);
}

function buildRepoDemoPairs(repoKnowledge: RepoKnowledge, personaName: string, knowledgeText = '', count = 20): QAPair[] {
  const repos = repoKnowledge.repos;
  if (repos.length === 0) return [];
  const haystack = `${repos.map((repo) => `${repo.name} ${repo.description}`).join(' ')} ${repoKnowledge.repoText}`.toLowerCase();
  const isReact = /(facebook\/react|react\/react|react|next\.js)/.test(haystack);
  const isPython = /(pandas|scikit-learn|python data|dataframe)/.test(haystack);
  const pairs: QAPair[] = [];

  function push(input: RepoPairInput): void {
    if (pairs.some((pair) => pair.question.toLowerCase() === input.question.toLowerCase())) return;
    pairs.push({
      question: input.question,
      coreAbility: input.coreAbility,
      method: input.method,
      reasoning: input.reasoning,
      answer: input.answer,
      source: input.source,
    });
  }

  if (isReact) {
    const reactRepo = pickRepo(repoKnowledge, /facebook\/react|react\/react|\breact\b/i, 0);
    const nextRepo = pickRepo(repoKnowledge, /next\.js|vercel\/next/i, 0);
    const source = reactRepo?.name ?? repos[0].name;
    const stateMethod = repoMethod('React-State', [
      'Find the component that needs state.',
      'Import useState from React.',
      'Declare `const [value, setValue] = useState(initialValue)`.',
      'Render value and update it through setValue; never mutate it directly.',
    ]).method;
    const componentMethod = repoMethod('React-Components', [
      'Read the component name and its props from the repo example.',
      'Keep the component as one function that returns JSX.',
      'Pass data in through props, not global variables.',
      'Check that the component renders without inventing missing APIs.',
    ]).method;
    const renderMethod = repoMethod('React-Render', [
      'Find the root container in the HTML.',
      'Create a React root with createRoot(container).',
      'Call root.render(<Component />).',
      'Confirm the JSX component name matches the code you defined.',
    ]).method;
    const jsxMethod = repoMethod('React-JSX', [
      'Write the UI as an HTML-like JSX block.',
      'Put JavaScript values in braces, such as {name}.',
      'Return one parent element from the component.',
      'Compile or run it through the repo toolchain before claiming it works.',
    ]).method;

    push({
      question: 'How do I manage state in a React component?',
      coreAbility: 'React-State',
      method: stateMethod,
      reasoning: `From ${source} README + ReactHooks.js example: React components manage their own state, and useState is the hook for local state.`,
      answer: 'Use the useState hook inside the component:\n\n`import { useState } from "react";`\n\n`function Counter() {`\n`  const [count, setCount] = useState(0);`\n`  return <button onClick={() => setCount(count + 1)}>{count}</button>;`\n`}`\n\n`useState(0)` stores the current value, and `setCount` updates it. The component re-renders when state changes.',
      source,
    });
    push({
      question: 'What is React?',
      coreAbility: 'React-Components',
      method: componentMethod,
      reasoning: `From ${source} README: React is described as a JavaScript library for building user interfaces, built from components.`,
      answer: 'React is a JavaScript library for building user interfaces. It is declarative and component-based: you build small components that manage their own state and compose them into a UI.',
      source,
    });
    push({
      question: 'How do I render a React component into the page?',
      coreAbility: 'React-Render',
      method: renderMethod,
      reasoning: `From ${source} README example: the README shows createRoot and root.render with a HelloMessage component.`,
      answer: 'Create a root and render the component:\n\n`import { createRoot } from "react-dom/client";`\n\n`function HelloMessage({ name }) {`\n`  return <div>Hello {name}</div>;`\n`}`\n\n`const root = createRoot(document.getElementById("container"));`\n`root.render(<HelloMessage name="Taylor" />);`',
      source,
    });
    push({
      question: 'What is JSX?',
      coreAbility: 'React-JSX',
      method: jsxMethod,
      reasoning: `From ${source} README: JSX is the HTML-like syntax used in the example; it is not required, but it makes components easier to read.`,
      answer: 'JSX is an HTML-like syntax used inside JavaScript. It makes UI code easier to read. JSX is not required to use React, but the official README example uses it.',
      source,
    });
    push({
      question: 'How do components pass data to each other?',
      coreAbility: 'React-Components',
      method: componentMethod,
      reasoning: `From ${source} README: components compose and state stays out of the DOM, with data passed through the component tree.`,
      answer: 'Pass data down as props. A parent renders a child with attributes, and the child reads them as a props object. Keep shared state in the closest common parent and pass values down.',
      source,
    });
    push({
      question: 'Why is React called declarative?',
      coreAbility: 'React-JSX',
      method: jsxMethod,
      reasoning: `From ${source} README: React is described as declarative, so you describe the UI for a given state and React updates the DOM.`,
      answer: 'React is declarative because you describe what the UI should look like for the current state. React updates the DOM when the data changes instead of you editing each DOM node manually.',
      source,
    });
    push({
      question: 'How do I update state when a button is clicked?',
      coreAbility: 'React-State',
      method: stateMethod,
      reasoning: `From ${source} README + ReactHooks.js example: useState returns the current value and a setter; the setter triggers a re-render.`,
      answer: 'Use the setter from useState in the event handler:\n\n`const [count, setCount] = useState(0);`\n\n`<button onClick={() => setCount(count + 1)}>{count}</button>`\n\nDo not mutate count directly; call setCount.',
      source,
    });
    push({
      question: 'What is a React component?',
      coreAbility: 'React-Components',
      method: componentMethod,
      reasoning: `From ${source} README: React is component-based, and component logic is written in JavaScript.`,
      answer: 'A React component is a reusable function or class that returns UI. Components can manage their own state, receive props, and compose with other components.',
      source,
    });
    push({
      question: 'How do I start a new React project?',
      coreAbility: 'React-Render',
      method: renderMethod,
      reasoning: `From ${source} README: the README links to Create a New React App for a full toolchain.`,
      answer: 'Use the official Create a New React App path linked from the React README. For a quick test, load React from a CDN and render one component; for a real project, use the recommended framework/toolchain.',
      source,
    });
    if (nextRepo) {
      push({
        question: 'What is Next.js used for?',
        coreAbility: 'React-Next',
        method: repoMethod('React-Next', [
          'Read the Next.js README purpose and setup instructions.',
          'Identify the app router or pages entry point used by the example.',
          'Add the route or component in the documented folder.',
          'Run the documented dev command and check the page.',
        ]).method,
        reasoning: `From ${nextRepo.name} README: Next.js is the React framework selected as a high-star repo for this job.`,
        answer: 'Next.js is a React framework for building web applications. Start from its README setup instructions, then add routes/components using the documented app structure.',
        source: nextRepo.name,
      });
    }
  } else if (isPython) {
    const pandasRepo = pickRepo(repoKnowledge, /pandas/i, 0);
    const sklearnRepo = pickRepo(repoKnowledge, /scikit-learn|sklearn/i, 0);
    const pandasSource = pandasRepo?.name ?? repos[0].name;
    const sklearnSource = sklearnRepo?.name ?? repos[0].name;
    const pandasMethod = repoMethod('Python-Pandas', [
      'Import pandas as pd.',
      'Load the data with `pd.read_csv("file.csv")`.',
      'Inspect the DataFrame with `df.head()` and `df.shape`.',
      'Select or clean columns before analysis; keep the original file unchanged.',
    ]).method;
    const sklearnMethod = repoMethod('Python-Scikit', [
      'Import the model class from sklearn.',
      'Split features X and target y.',
      'Call `model.fit(X, y)` on the training data.',
      'Evaluate with `model.predict(X_test)` and report a metric.',
    ]).method;
    const dataMethod = repoMethod('Python-Data', [
      'Read the repo README to identify the data library.',
      'Load the dataset into a table or array.',
      'Inspect shape and types before transforming anything.',
      'Apply one documented operation and check the result.',
    ]).method;

    push({
      question: 'How do I load a CSV into a pandas DataFrame?',
      coreAbility: 'Python-Pandas',
      method: pandasMethod,
      reasoning: `From ${pandasSource} README: pandas provides fast, flexible data structures including DataFrame; the repo example shows read_csv parsing.`,
      answer: 'Use pandas:\n\n`import pandas as pd`\n\n`df = pd.read_csv("data.csv")`\n\n`print(df.head())`\n\n`read_csv` returns a DataFrame, and `head()` shows the first rows so you can check the load.',
      source: pandasSource,
    });
    push({
      question: 'What is pandas used for?',
      coreAbility: 'Python-Pandas',
      method: pandasMethod,
      reasoning: `From ${pandasSource} README: pandas is described as a Python package for fast, flexible, expressive data analysis.`,
      answer: 'pandas is a Python data analysis library. It gives you the DataFrame and Series structures for loading, cleaning, filtering, grouping, and summarizing tabular data.',
      source: pandasSource,
    });
    push({
      question: 'How do I inspect a DataFrame after loading it?',
      coreAbility: 'Python-Pandas',
      method: pandasMethod,
      reasoning: `From ${pandasSource} README: pandas is built around DataFrame operations for data analysis.`,
      answer: 'Start with `df.head()` to see rows, `df.shape` for rows and columns, `df.info()` for column types and null counts, and `df.describe()` for numeric summaries. Do this before cleaning so you know what changed.',
      source: pandasSource,
    });
    push({
      question: 'How do I train a model with scikit-learn?',
      coreAbility: 'Python-Scikit',
      method: sklearnMethod,
      reasoning: `From ${sklearnSource} README + example code: scikit-learn models expose fit and predict methods.`,
      answer: 'Use the standard fit/predict flow:\n\n`from sklearn.linear_model import LinearRegression`\n\n`model = LinearRegression()`\n`model.fit(X_train, y_train)`\n`predictions = model.predict(X_test)`\n\nFit on training data, then predict on unseen data.',
      source: sklearnSource,
    });
    push({
      question: 'What is scikit-learn?',
      coreAbility: 'Python-Scikit',
      method: sklearnMethod,
      reasoning: `From ${sklearnSource} README: scikit-learn is a Python machine-learning library with a consistent estimator API.`,
      answer: 'scikit-learn is a Python machine-learning library. It provides models and tools for classification, regression, clustering, and preprocessing with a consistent fit/predict API.',
      source: sklearnSource,
    });
    push({
      question: 'How do I split data before training?',
      coreAbility: 'Python-Scikit',
      method: sklearnMethod,
      reasoning: `From ${sklearnSource} README: scikit-learn provides model selection utilities including train/test splitting.`,
      answer: 'Use `train_test_split`:\n\n`from sklearn.model_selection import train_test_split`\n\n`X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42)`\n\nThen fit on X_train/y_train and evaluate on X_test/y_test.',
      source: sklearnSource,
    });
    push({
      question: 'How do I select one column from a pandas DataFrame?',
      coreAbility: 'Python-Data',
      method: dataMethod,
      reasoning: `From ${pandasSource} README: pandas is built for working with DataFrame columns and rows.`,
      answer: 'Use bracket notation: `df["column_name"]`. For several columns use `df[["a", "b"]]`. Check `df.columns` first so the name is exact.',
      source: pandasSource,
    });
  }

  const overview = repoMethod('Repo-Overview', [
    'Find the matching repo section in the fetched README.',
    'Read the exact fact or code example.',
    'Apply it to the user question without inventing missing APIs.',
    'Cite the repo name in the answer.',
  ]).method;

  let n = 1;
  while (pairs.length < count && n <= count * 3) {
    const repo = repos[(n - 1) % repos.length];
    const fact = firstReadmeFact(repoKnowledge);
    push({
      question: `What does ${repo.name} teach about this job? (${n})`,
      coreAbility: 'Repo-Overview',
      method: overview,
      reasoning: `From ${repo.name} README: ${repo.description || 'the README explains the project.'}`,
      answer: `From ${repo.name} README: ${repo.description || fact}\n\nUse the README setup and examples as the source of truth. If a detail is missing, say it is missing instead of inventing it.`,
      source: repo.name,
    });
    n += 1;
  }

  return pairs.slice(0, count);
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
    const knowledgePairs = buildKnowledgeDemoPairs(knowledgeText, persona.persona_name, idea);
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
  // Finance/complex jobs get deterministic step-by-step CALC demos.
  const jobKind = detectJobKind(idea || persona.persona_name);
  if (jobKind === 'finance') {
    const fin = buildFinanceDemoPairs(idea || persona.persona_name);
    const pairs: QAPair[] = [];
    for (const pair of fin) {
      const key = pair.question.toLowerCase().trim();
      if (seen.has(key)) continue; seen.add(key); pairs.push(pair);
      if (pairs.length >= count) return pairs;
    }
    return pairs.slice(0, count);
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

export function normalizePersona(raw: unknown, input: CreateInput, knowledgeText = '', repoKnowledge?: RepoKnowledge): Persona {
  const base = fallbackPersona(input, knowledgeText, repoKnowledge);
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const personaName = asString(record.persona_name ?? record.personaName, base.persona_name);
  const systemPrompt = asString(record.system_prompt ?? record.systemPrompt, base.system_prompt);
  const personalityTraits = asStringArray(record.personality_traits ?? record.personalityTraits, base.personality_traits);
  const rules = asStringArray(record.rules, base.rules);
  const topics = asStringArray(record.topics, base.topics);
  const sampleQa = dedupePairs(asQaList(record.sample_qa ?? record.sampleQa ?? record.qa));

  const fill = (needed: number, seen: Set<string>): QAPair[] => {
    if (needed <= 0) return [];
    if (repoKnowledge && repoKnowledge.repos.length > 0) {
      const repoPairs = buildRepoDemoPairs(repoKnowledge, personaName, knowledgeText, Math.max(needed, 20));
      const out: QAPair[] = [];
      for (const pair of repoPairs) {
        const key = pair.question.toLowerCase().trim();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(pair);
        if (out.length >= needed) break;
      }
      return out;
    }
    return buildFallbackPairs(
      { persona_name: personaName, system_prompt: systemPrompt, personality_traits: personalityTraits, rules, topics, sample_qa: [] },
      input.language,
      needed,
      seen,
      input.idea,
      knowledgeText,
    );
  };

  const filledSamples = sampleQa.length >= 20
    ? sampleQa.slice(0, 20)
    : [...sampleQa, ...fill(20 - sampleQa.length, new Set(sampleQa.map((pair) => pair.question.toLowerCase().trim())))];

  const enforced = filledSamples.slice(0, 20).map((p) => ensureFishingFields(p, topics[0] || 'Handle this job precisely', input.idea));
  const gated = filterFishingPairs(enforced, repoKnowledge);
  let finalSamples = gated.kept;
  if (finalSamples.length < 20) {
    const extra = fill(20 - finalSamples.length, new Set(finalSamples.map((p) => p.question.toLowerCase().trim())))
      .map((p) => ensureFishingFields(p, topics[0] || 'Handle this job precisely', input.idea))
      .filter((p) => qualityGate(p, repoKnowledge).pass);
    finalSamples = [...finalSamples, ...extra].slice(0, 20);
  }
  return {
    persona_name: personaName,
    system_prompt: systemPrompt,
    personality_traits: personalityTraits,
    rules,
    topics,
    sample_qa: finalSamples.slice(0, 20),
    ...(repoKnowledge && repoKnowledge.repos.length > 0 ? { repoKnowledge } : {}),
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

function repoBlock(repoKnowledge?: RepoKnowledge): string {
  if (!repoKnowledge || repoKnowledge.repos.length === 0 || !repoKnowledge.repoText.trim()) return '';
  return [
    '',
    'REAL GITHUB REPOS (PRO):',
    repoKnowledge.repoText.slice(0, 20000),
    '',
    'You are teaching CORE ABILITY using REAL GitHub repos. Use ONLY facts/code from these repos + user knowledge. Do NOT invent code. If repo says React uses useState for state, teach that. If repo code shows example, use that example. Cite repo name in reasoning: "From facebook/react README..."',
    `Every Q&A MUST include source set to one of these exact repo names: ${repoKnowledge.repos.map((repo) => repo.name).join(', ')}.`,
    'If a fact is not in the repo text or user knowledge, say it is missing. Do not guess.',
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

function attachAdaptivePlan(persona: Persona, source: 'demo' | 'coach' = 'demo', input?: CreateInput): Persona {
  const abilities = collectAbilities(persona.sample_qa);
  const diagnosis = simulateDiagnosis(persona.sample_qa);
  // Real-mode hook: we keep a deterministic diagnosis when the Coach call is not
  // available, but mark the source so the UI can say "Coach generated".
  const diagnosisWithSource = { ...diagnosis, source };
  const curriculum = buildCurriculum(abilities, diagnosisWithSource.allocation);
  const goodVsBad = buildGoodVsBad(persona.sample_qa);
  // Make the 20 showcase rows carry the adaptive flavour too (socratic 30%).
  const sample_qa = applySocraticMix(persona.sample_qa.map((pair) => ({
    ...pair,
    difficulty: pair.difficulty ?? (pair.coreAbility ? (abilityDifficultySafe(pair.coreAbility)) : undefined),
  })));
  const coachRule = 'You are a patient, precise coach: diagnose, build a curriculum, ask Socratic questions, show Good vs Bad, and reteach weak spots. Teach how to fish.';
  const rules = persona.rules.some((r) => /patient, precise coach/i.test(r))
    ? persona.rules
    : [...persona.rules, coachRule];
  const trainingConfig = input ? trainingConfigFor(input) : persona.trainingConfig;
  const isComplex = trainingConfig?.difficulty === 'Hard' || /npv|loan|finance|irr|tax|contract/i.test(`${input?.idea||''} ${input?.job||''}`);
  const complexChain = isComplex
    ? (/loan|monthly payment|mortgage|amortiz/i.test(`${input?.idea||''} ${persona.persona_name}`)
        ? ['Step 1 List Inputs', 'Step 2 Formula', 'Step 3 CALC monthly rate', 'Step 4 CALC (1+r)^n', 'Step 5 CALC payment', 'Step 6 Verify']
        : ['Step 1 List Inputs', 'Step 2 Formula', 'Step 3 Calculate Each Part (CALC)', 'Step 4 Verify', 'Step 5 Final Answer'])
    : undefined;
  return {
    ...persona,
    rules,
    sample_qa,
    diagnosis: diagnosisWithSource,
    curriculum,
    goodVsBad,
    coachStyle: COACH_STYLE,
    ...(trainingConfig ? { trainingConfig } : {}),
    ...(complexChain ? { complexChain } : {}),
  };
}

function abilityDifficultySafe(ability: string): 'Easy' | 'Medium' | 'Hard' {
  const a = (ability || '').toLowerCase();
  if (/(price|recall|lookup|look up|remember|hours|availability|menu)/.test(a)) return 'Easy';
  if (/(complaint|refund|dispute|angry|upset|escalat|handle)/.test(a) && !/repeated job/.test(a)) return 'Hard';
  if (/(react|jsx|component|render|state|python|pandas|scikit|algorithm|dataframe)/.test(a)) return 'Hard';
  return 'Medium';
}

export async function generatePersona(
  input: CreateInput,
  options?: CoachOptions,
): Promise<CoachOutput<Persona>> {
  const resolved = resolveCoach(options);
  const knowledgeText = (options?.knowledgeText || '').trim().slice(0, 8000);
  const job = (options?.job || '').trim().slice(0, 200);
  const repoKnowledge = options?.repoKnowledge;
  if (!resolved.apiKey) {
    const label = providerLabel(resolved.provider);
    const persona = attachAdaptivePlan(fallbackPersona(input, knowledgeText, repoKnowledge), 'demo', input);
    return {
      value: persona,
      demoMode: true,
      notice:
        resolved.provider === 'gemini'
          ? 'Demo Mode: no Gemini key found. Add your Gemini key or continue in Demo Mode.'
          : `Demo Mode: no ${label} key found. Add your ${label} key or switch to Gemini / Demo Mode.`,
    };
  }

  try {
    let lastPersona: Persona | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const strictRule =
        attempt === 0
          ? ''
          : '\nSTRICT QUALITY GATE: every different coreAbility MUST have different method text. Do not reuse one generic method across different jobs. Regenerate the methods so they are specific to each job.';
      const persona = await callCoachJson<unknown>(
        {
          system: COACH_SYSTEM_PROMPT + jobBlock(job) + knowledgeBlock(knowledgeText) + repoBlock(repoKnowledge) + strictRule,
          prompt: buildPersonaPrompt(input) + jobBlock(job) + knowledgeBlock(knowledgeText) + repoBlock(repoKnowledge) + strictRule,
          temperature: attempt === 0 ? 0.9 : 0.6,
          maxTokens: 8192,
          json: true,
          timeoutMs: 45_000,
        },
        resolved,
      );
      const normalized = normalizePersona(persona, input, knowledgeText, repoKnowledge);
      if (methodsAreDistinctAcrossJobs(normalized.sample_qa)) {
        const plan = attachAdaptivePlan(normalized, 'coach', input);
        return { value: plan, demoMode: false };
      }
      lastPersona = normalized;
    }
    if (lastPersona) {
      // Keep the best persona but still attach an adaptive plan so the product
      // works; the method-distinctness check is a quality hint, not a hard stop.
      const plan = attachAdaptivePlan(lastPersona, 'coach', input);
      return { value: plan, demoMode: false };
    }
    throw new CoachGenerationError();
  } catch (error) {
    if (error instanceof CoachKeyError) throw error;
    if (error instanceof CoachGenerationError) throw error;
    return {
      value: attachAdaptivePlan(fallbackPersona(input, knowledgeText, repoKnowledge), 'demo', input),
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
    `Each item must include: question, coreAbility, method (FISHING METHOD with 3-4 reusable steps), reasoning (apply method to this question), answer (precise final answer). Teach HOW TO FISH, not just give a fish. Mix in some Socratic questions that ask "What do you do FIRST?" and end with "What is the next step?".`,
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
    pairs = pairs.map((p) => ensureFishingFields(p, (persona.topics && persona.topics[0]) || 'Handle this job precisely', persona.persona_name + ' ' + persona.topics.join(' ')));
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
    return { reply: fallbackChatReply(persona, lastUserMessage, history.length, options?.knowledgeText), demoMode: true };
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
    return { reply: fallbackChatReply(persona, lastUserMessage, history.length, options?.knowledgeText), demoMode: true };
  }
}

/**
 * Demo Mode batches must keep teaching the diagnosed core abilities instead of
 * drifting into generic rows: every generated row is a fresh practice case of
 * one of the persona's own samples, weighted like the Q&A allocation.
 */
function buildAbilityVariations(
  persona: Persona,
  rows: QAPair[],
  count: number,
  seen: Set<string>,
): QAPair[] {
  const byAbility = new Map<string, QAPair[]>();
  for (const row of rows) {
    const ability = (row.coreAbility || '').trim();
    if (!ability) continue;
    const list = byAbility.get(ability);
    if (list) list.push(row);
    else byAbility.set(ability, [row]);
  }
  if (byAbility.size === 0) return [];

  const allocation = new Map(
    (persona.diagnosis?.allocation ?? []).map((entry) => [entry.coreAbility, entry.qnaCount]),
  );
  const groups = [...byAbility.entries()].map(([ability, list]) => ({
    ability,
    list,
    weight: allocation.get(ability) ?? list.length,
    made: 0,
    target: 0,
  }));
  const totalWeight = groups.reduce((sum, group) => sum + group.weight, 0) || 1;
  for (const group of groups) {
    group.target = Math.max(1, Math.round((group.weight / totalWeight) * count));
  }

  const out: QAPair[] = [];
  let sequence = seen.size + 1;

  const pushVariation = (group: (typeof groups)[number]): void => {
    const base = group.list[group.made % group.list.length];
    const round = Math.floor(group.made / group.list.length) + 1;
    const stem = base.question.replace(/\s*\(practice case \d+(?: round \d+)?\)\s*$/i, '').replace(/\s*[?.!]+\s*$/, '');
    const question = `${stem}? (practice case ${sequence}${round > 1 ? ` round ${round}` : ''})`;
    sequence += 1;
    group.made += 1;
    if (seen.has(question.toLowerCase().trim())) return;
    seen.add(question.toLowerCase().trim());
    out.push({
      question,
      answer: base.answer,
      ...(base.coreAbility ? { coreAbility: base.coreAbility } : {}),
      ...(base.method ? { method: base.method } : {}),
      ...(base.reasoning ? { reasoning: base.reasoning } : {}),
      ...(base.source ? { source: base.source } : {}),
      ...(base.difficulty ? { difficulty: base.difficulty } : {}),
    });
  };

  let progressed = true;
  while (out.length < count && progressed) {
    progressed = false;
    for (const group of groups) {
      if (out.length >= count) break;
      if (group.made >= group.target) continue;
      pushVariation(group);
      progressed = true;
    }
  }
  // Rounding can leave the batch short: keep cycling every ability.
  let guard = 0;
  while (out.length < count && guard < count * 6) {
    let pushed = false;
    for (const group of groups) {
      if (out.length >= count) break;
      pushVariation(group);
      pushed = true;
    }
    guard += 1;
    if (!pushed) break;
  }
  return out;
}

export function fallbackExtraPairs(persona: Persona, existingQuestions: string[], count: number, idea = ''): QAPair[] {
  const seen = new Set(existingQuestions.map((q) => q.toLowerCase().trim()));
  const abilityRows = persona.sample_qa.filter(
    (pair) => (pair.coreAbility || '').trim() && (pair.method || '').trim() && (pair.answer || '').trim(),
  );
  if (abilityRows.length > 0) {
    const variations = buildAbilityVariations(persona, abilityRows, count, seen);
    if (variations.length > 0) return variations;
  }
  return buildFallbackPairs(
    persona,
    detectLanguageFromPersona(persona),
    Math.min(count, TARGET_DATASET_SIZE),
    seen,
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

function fallbackChatReply(persona: Persona, message: string, turnCount: number, knowledgeText = ''): string {
  const language = detectLanguageFromPersona(persona);
  // Execute the demo methods (totals/fractions) before falling back to sample text.
  const demo = demoAnswer(message || '', persona.sample_qa || [], [knowledgeText, persona.system_prompt].filter(Boolean).join('\n'));
  if (demo.kind === 'fraction' || demo.kind === 'total' || demo.kind === 'price') {
    return `${demo.answer}`;
  }
  const msg = (message || '').toLowerCase();
  const hit = (persona.sample_qa || []).find((qa) => {
    const q = qa.question.toLowerCase();
    return q.includes(msg.slice(0, 18)) || msg.split(/\s+/).filter((w) => w.length > 3).some((w) => q.includes(w));
  });
  if (hit) {
    return `${demo.answer}`;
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
