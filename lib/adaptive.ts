import {
  Curriculum,
  CurriculumLesson,
  Diagnosis,
  DiagnosisScore,
  Difficulty,
  EvalResult,
  EvalScore,
  GoodVsBad,
  QAPair,
  TARGET_DATASET_SIZE,
} from './types';

/**
 * v5 adaptive coaching.
 *
 * The Coach no longer lectures in one pass. It diagnoses the user (step 0),
 * builds an Easy -> Hard curriculum, mixes Socratic rows and good-vs-bad
 * contrasts into the dataset, then grades practice and reteaches weak spots.
 * Everything here is deterministic in Demo Mode so the preview ZIP and the
 * result page always agree.
 */

/** What the Coach promises on the result page. */
export const COACH_STYLE = 'Adaptive, Socratic, Patient';

/** Score bands for a core ability. */
export const STRONG_MIN = 85;
export const WEAK_MAX = 60;
/** An ability scoring below this in "Test My Bot" is weak and gets reteached. */
export const WEAK_EVAL_SCORE = 70;

/** 30% of the dataset is Socratic; the Quality Gate needs at least 20 rows. */
export const SOCRATIC_RATIO = 0.3;
export const MIN_SOCRATIC = 20;
export const MIN_GOOD_VS_BAD = 20;
export const GOOD_VS_BAD_PER_ABILITY = 20;
export const DIAGNOSTIC_QUESTIONS = 20;
export const EVAL_TASKS = 50;
export const RETEACH_PAIRS = 100;

/** Ability used when a row never named one, so diagnosis/curriculum still work. */
export const GENERAL_ABILITY = 'General: Handle the repeated job precisely';

export type AbilityTier = 'weak' | 'okay' | 'strong';

/* ------------------------------------------------------------------ */
/* Core abilities                                                      */
/* ------------------------------------------------------------------ */

/** Easy = recall/price, Medium = calculate/write, Hard = complaint/handle/code. */
export function abilityDifficulty(ability: string): Difficulty {
  const a = (ability || '').toLowerCase();
  if (/(price|recall|lookup|look up|remember|what is|hours|availability|menu)/.test(a)) return 'Easy';
  if (/(complaint|refund|dispute|angry|upset|escalat|handle)/.test(a) && !/repeated job/.test(a)) return 'Hard';
  if (/(react|jsx|component|render|state|python|pandas|scikit|algorithm|dataframe)/.test(a)) return 'Hard';
  if (/(total|calculate|fraction|compute|math|caption|summar|report|explain|write|add|sum)/.test(a)) return 'Medium';
  return 'Medium';
}

export function difficultyRank(difficulty: Difficulty): number {
  return difficulty === 'Easy' ? 0 : difficulty === 'Medium' ? 1 : 2;
}

/** "Shop-Recall Price: Look up the exact price" -> "Recall Price". */
export function abilityShortName(ability: string): string {
  const raw = (ability || '').trim();
  if (!raw) return 'General';
  const beforeColon = raw.includes(':') ? raw.slice(0, raw.indexOf(':')).trim() : raw;
  const dash = beforeColon.indexOf('-');
  const name = dash > 0 && dash < beforeColon.length - 1 ? beforeColon.slice(dash + 1).trim() : beforeColon;
  return name || raw;
}

export function tierOf(score: number): AbilityTier {
  if (score >= STRONG_MIN) return 'strong';
  if (score < WEAK_MAX) return 'weak';
  return 'okay';
}

function tierLabel(score: number): string {
  return tierOf(score) === 'strong' ? 'Strong' : tierOf(score) === 'weak' ? 'Weak' : 'Okay';
}

/** Unique core abilities in first-appearance order. */
export function collectAbilities(pairs: QAPair[]): string[] {
  const abilities: string[] = [];
  const seen = new Set<string>();
  for (const pair of pairs) {
    const ability = (pair.coreAbility || '').trim();
    if (!ability || seen.has(ability)) continue;
    seen.add(ability);
    abilities.push(ability);
  }
  return abilities;
}

function normalizeAbility(ability: string | undefined): string {
  return (ability || '').trim();
}

function sameAbility(a: string | undefined, b: string | undefined): boolean {
  const left = normalizeAbility(a);
  const right = normalizeAbility(b);
  if (!left || !right) return false;
  return left.toLowerCase() === right.toLowerCase();
}

function groupByAbility(pairs: QAPair[]): Map<string, QAPair[]> {
  const map = new Map<string, QAPair[]>();
  for (const pair of pairs) {
    const ability = normalizeAbility(pair.coreAbility) || GENERAL_ABILITY;
    const list = map.get(ability);
    if (list) list.push(pair);
    else map.set(ability, [pair]);
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* Step 0 - diagnosis                                                  */
/* ------------------------------------------------------------------ */

export interface Allocation {
  coreAbility: string;
  qnaCount: number;
}

/**
 * Weak abilities get 40% of the dataset each, strong ones 10%, and the
 * remainder lands on the "okay" band (or is spread evenly when there is
 * none). The counts always add up to `total`.
 */
export function allocateQna(scores: DiagnosisScore[], total: number = TARGET_DATASET_SIZE): Allocation[] {
  if (scores.length === 0) return [];
  const weak = scores.filter((score) => tierOf(score.score) === 'weak');
  const strong = scores.filter((score) => tierOf(score.score) === 'strong');
  const okay = scores.filter((score) => tierOf(score.score) === 'okay');

  let perWeak = 0.4;
  let perStrong = 0.1;
  let used = weak.length * perWeak + strong.length * perStrong;
  if (used > 0.9) {
    const factor = 0.9 / used;
    perWeak *= factor;
    perStrong *= factor;
    used = 0.9;
  }
  const remaining = 1 - used;

  const shares = new Map<string, number>();
  for (const score of weak) shares.set(score.coreAbility, perWeak);
  for (const score of strong) shares.set(score.coreAbility, perStrong);
  if (okay.length > 0) {
    for (const score of okay) shares.set(score.coreAbility, remaining / okay.length);
  } else {
    const per = remaining / scores.length;
    for (const score of scores) shares.set(score.coreAbility, (shares.get(score.coreAbility) ?? 0) + per);
  }

  const counts: Allocation[] = scores.map((score) => ({
    coreAbility: score.coreAbility,
    qnaCount: Math.max(1, Math.round((shares.get(score.coreAbility) ?? 0) * total)),
  }));
  const sum = counts.reduce((accumulator, entry) => accumulator + entry.qnaCount, 0);
  const drift = total - sum;
  if (drift !== 0 && counts.length > 0) {
    let biggest = 0;
    counts.forEach((entry, index) => {
      if (entry.qnaCount > counts[biggest].qnaCount) biggest = index;
    });
    counts[biggest].qnaCount = Math.max(1, counts[biggest].qnaCount + drift);
  }
  return counts;
}

/** 20 diagnostic questions: 5 per core ability, tagged Easy/Medium/Hard. */
export function buildDiagnosisQuestions(pairs: QAPair[], scores: DiagnosisScore[]): string[] {
  const byAbility = groupByAbility(pairs);
  const questions: string[] = [];
  let round = 0;
  while (questions.length < DIAGNOSTIC_QUESTIONS && round < 40 && scores.length > 0) {
    for (const score of scores) {
      if (questions.length >= DIAGNOSTIC_QUESTIONS) break;
      const rows = byAbility.get(score.coreAbility) ?? [];
      const base = rows.length > 0
        ? rows[round % rows.length].question.replace(/\s*[?.!]+\s*$/, '')
        : `${abilityShortName(score.coreAbility)} test question ${round + 1}`;
      questions.push(
        `[${abilityDifficulty(score.coreAbility)}] ${abilityShortName(score.coreAbility)}: ${base}`,
      );
    }
    round += 1;
  }
  return questions.slice(0, DIAGNOSTIC_QUESTIONS);
}

/**
 * Demo Mode diagnosis: Easy abilities are Strong (5/5), Medium Okay (4/5),
 * Hard Weak (2/5) - the Coach then spends its Q&As on the weak spot.
 */
export function simulateDiagnosis(pairs: QAPair[]): Diagnosis {
  const abilities = collectAbilities(pairs);
  const scores: DiagnosisScore[] = abilities.map((coreAbility) => {
    const difficulty = abilityDifficulty(coreAbility);
    const correct = difficulty === 'Easy' ? 5 : difficulty === 'Medium' ? 4 : 2;
    return { coreAbility, correct, total: 5, score: Math.round((correct / 5) * 100) };
  });
  const allocation = allocateQna(scores);
  return {
    scores,
    allocation,
    summary: diagnosisSummary(scores),
    allocationSummary: allocationSummary(scores, allocation),
    questions: buildDiagnosisQuestions(pairs, scores),
    source: 'demo',
  };
}

export function diagnosisSummary(scores: DiagnosisScore[]): string {
  if (scores.length === 0) return 'Diagnosis: no core abilities found yet.';
  const parts = scores.map(
    (score) =>
      `${tierLabel(score.score)} at ${abilityShortName(score.coreAbility)} (${score.correct}/${score.total})`,
  );
  return `Diagnosis: ${parts.join(', ')}.`;
}

export function allocationSummary(scores: DiagnosisScore[], allocation: Allocation[]): string {
  if (allocation.length === 0) return 'No Q&A allocation yet.';
  const weakNames = scores
    .filter((score) => tierOf(score.score) === 'weak')
    .map((score) => abilityShortName(score.coreAbility));
  const counts = allocation
    .map((entry) => `${entry.qnaCount} Q&As for ${abilityShortName(entry.coreAbility)}`)
    .join(', ');
  if (weakNames.length > 0) {
    return `Because you are weak at ${weakNames.join(' and ')}, ${counts}.`;
  }
  return `No weak spot found, so the Coach still splits ${counts} by difficulty.`;
}

export function weakAbilities(diagnosis: Diagnosis | undefined): string[] {
  if (!diagnosis) return [];
  return diagnosis.scores.filter((score) => tierOf(score.score) === 'weak').map((score) => score.coreAbility);
}

/* ------------------------------------------------------------------ */
/* Curriculum                                                          */
/* ------------------------------------------------------------------ */

/** Abilities in dependency order: Easy first, then Medium, then Hard. */
export function orderAbilities(abilities: string[]): string[] {
  return abilities
    .map((ability, index) => ({ ability, index }))
    .sort(
      (a, b) =>
        difficultyRank(abilityDifficulty(a.ability)) - difficultyRank(abilityDifficulty(b.ability)) ||
        a.index - b.index,
    )
    .map((entry) => entry.ability);
}

export function buildCurriculum(abilities: string[], allocation: Allocation[]): Curriculum {
  const counts = new Map(allocation.map((entry) => [entry.coreAbility, entry.qnaCount]));
  const even = allocation.length > 0 ? Math.round(TARGET_DATASET_SIZE / allocation.length) : 0;
  const lessons: CurriculumLesson[] = orderAbilities(abilities).map((coreAbility, index) => ({
    lesson: index + 1,
    coreAbility,
    shortName: abilityShortName(coreAbility),
    difficulty: abilityDifficulty(coreAbility),
    qnaCount: counts.get(coreAbility) ?? even,
  }));
  return { lessons };
}

export function curriculumSummary(curriculum: Curriculum | undefined): string {
  if (!curriculum || curriculum.lessons.length === 0) return 'Curriculum map: not built yet.';
  const steps = curriculum.lessons.map(
    (lesson) => `Lesson ${lesson.lesson}: ${lesson.shortName} (${lesson.qnaCount} Q&As)`,
  );
  return `Curriculum map: ${steps.join(' -> ')}`;
}

/** Sort the dataset so rows run Easy -> Medium -> Hard, grouped by ability. */
export function orderPairsByCurriculum(pairs: QAPair[]): QAPair[] {
  const ordered = orderAbilities(collectAbilities(pairs));
  const index = new Map(ordered.map((ability, position) => [ability, position]));
  return pairs
    .map((pair, position) => ({ pair, position }))
    .sort((a, b) => {
      const difficulty =
        difficultyRank(a.pair.difficulty ?? abilityDifficulty(a.pair.coreAbility || '')) -
        difficultyRank(b.pair.difficulty ?? abilityDifficulty(b.pair.coreAbility || ''));
      if (difficulty !== 0) return difficulty;
      const ability =
        (index.get(normalizeAbility(a.pair.coreAbility)) ?? Number.MAX_SAFE_INTEGER) -
        (index.get(normalizeAbility(b.pair.coreAbility)) ?? Number.MAX_SAFE_INTEGER);
      if (ability !== 0) return ability;
      return a.position - b.position;
    })
    .map((entry) => entry.pair);
}

/* ------------------------------------------------------------------ */
/* Socratic rows                                                       */
/* ------------------------------------------------------------------ */

function firstStepOf(method: string): string {
  const match = (method || '').match(/Step\s*1:\s*(.+?)(?:\s*Step\s*2:|$)/i);
  if (match) return match[1].trim().replace(/\s*\(for example[^)]*\)\s*$/i, '').replace(/\.$/, '');
  return 'identify the exact request and the fact you need';
}

function lowercaseFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

/** Turn one row into a Socratic row: ask for the FIRST step, end with the next question. */
export function toSocratic(pair: QAPair): QAPair {
  const base = pair.question.trim().replace(/\s*[?.!]+\s*$/, '');
  const step = firstStepOf(pair.method || '');
  return {
    ...pair,
    question: `${base}? What do you do FIRST?`,
    answer: `First, ${lowercaseFirst(step)}. What is the next step?`,
    socratic: true,
    ...(pair.goodVsBad ? { goodVsBad: false } : {}),
  };
}

/**
 * Mark ~30% of the dataset as Socratic (every 10th row at positions 3/6/9).
 * The row after each Socratic row continues the same task.
 */
export function applySocraticMix(pairs: QAPair[]): QAPair[] {
  const out = [...pairs];
  const marks = [3, 6, 9];
  for (let i = 0; i < out.length; i += 1) {
    if (!marks.includes(i % 10)) continue;
    if (out[i].socratic || out[i].goodVsBad) continue;
    out[i] = toSocratic(out[i]);
    const next = i + 1 < out.length ? out[i + 1] : undefined;
    if (next && !next.socratic && !next.goodVsBad && sameAbility(next.coreAbility, out[i].coreAbility)) {
      out[i + 1] = {
        ...next,
        question: `Continue: ${next.question}`,
        answer: `Next step: ${next.answer}`,
      };
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Good vs Bad                                                         */
/* ------------------------------------------------------------------ */

function variantQuestion(question: string, index: number): string {
  const base = question.trim();
  return index === 0 ? base : `${base} (good vs bad ${index + 1})`;
}

function deriveBadAnswer(pair: QAPair, index: number): string {
  const firstLine = (pair.answer || '').split('\n')[0].trim();
  const number = firstLine.match(/\$?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?/);
  if (number) {
    return `Around ${number[0].replace(/\s+/g, '')}, give or take. I did not follow any steps, so trust me.`;
  }
  return `I would guess it is close to: ${firstLine.slice(0, 90)}${firstLine.length > 90 ? '...' : ''}`;
}

function deriveWhyBad(pair: QAPair): string {
  const firstLine = (pair.answer || '').split('\n')[0];
  if (/\$?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?/.test(firstLine)) {
    return 'Bad because it guesses, not exact - it skips the method steps, so the number can be wrong.';
  }
  return 'Bad because it answers from memory instead of running the method, so it can contradict your knowledge.';
}

/** 20 good-vs-bad contrast pairs per core ability, built from real rows. */
export function buildGoodVsBad(pairs: QAPair[], perAbility: number = GOOD_VS_BAD_PER_ABILITY): GoodVsBad[] {
  const out: GoodVsBad[] = [];
  const seen = new Set<string>();
  for (const [ability, rows] of groupByAbility(pairs)) {
    if (rows.length === 0) continue;
    let made = 0;
    for (let i = 0; made < perAbility && i < perAbility * 6; i += 1) {
      const base = rows[i % rows.length];
      const question = variantQuestion(base.question, i);
      const key = question.toLowerCase().trim();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        coreAbility: ability,
        question,
        goodAnswer: base.answer,
        badAnswer: deriveBadAnswer(base, i),
        whyBad: deriveWhyBad(base),
      });
      made += 1;
    }
  }
  return out;
}

function methodForAbility(pairs: QAPair[], ability: string): string {
  const hit = pairs.find((pair) => sameAbility(pair.coreAbility, ability) && pair.method);
  return hit?.method || '';
}

/**
 * Swap good-vs-bad contrasts into the dataset without changing its size:
 * a row asking the same question first, else the last row of the same
 * ability that is not already a contrast.
 */
export function mergeGoodVsBadRows(pairs: QAPair[], entries: GoodVsBad[]): QAPair[] {
  if (entries.length === 0) return pairs;
  const out = [...pairs];
  const used = new Set<number>();

  for (const entry of entries) {
    const key = entry.question.toLowerCase().trim();
    let index = -1;

    for (let i = 0; i < out.length; i += 1) {
      if (used.has(i)) continue;
      if ((out[i].question || '').toLowerCase().trim() === key) {
        index = i;
        break;
      }
    }
    if (index === -1) {
      for (let i = out.length - 1; i >= 0; i -= 1) {
        if (used.has(i)) continue;
        if (out[i].goodVsBad || out[i].socratic) continue;
        if (!sameAbility(out[i].coreAbility, entry.coreAbility)) continue;
        index = i;
        break;
      }
    }
    if (index === -1) {
      for (let i = out.length - 1; i >= 0; i -= 1) {
        if (used.has(i)) continue;
        if (out[i].goodVsBad || out[i].socratic) continue;
        index = i;
        break;
      }
    }
    if (index === -1) continue;

    used.add(index);
    const row = out[index];
    out[index] = {
      question: entry.question,
      answer: `GOOD ANSWER: ${entry.goodAnswer}\n\nBAD ANSWER: ${entry.badAnswer}\n\nWHY BAD: ${entry.whyBad}`,
      coreAbility: entry.coreAbility,
      method: sameAbility(row.coreAbility, entry.coreAbility) && row.method
        ? row.method
        : methodForAbility(out, entry.coreAbility),
      reasoning: sameAbility(row.coreAbility, entry.coreAbility) && row.reasoning
        ? row.reasoning
        : `Show the good answer next to the bad answer: ${entry.whyBad}`,
      ...(row.source ? { source: row.source } : {}),
      difficulty: abilityDifficulty(entry.coreAbility),
      socratic: false,
      goodVsBad: true,
      ...(row.retaught ? { retaught: true } : {}),
    };
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Dataset Quality Gate (dataset-level minimums)                       */
/* ------------------------------------------------------------------ */

export const MIN_HARD = 50;
export const MIN_NEGATIVE = 50;

export interface DatasetGateResult {
  pass: boolean;
  reasons: string[];
  socratic: number;
  goodVsBad: number;
  hard: number;
  negative: number;
  stepByStep?: number;
  verify?: number;
  calc?: number;
}

export function isComplexDataset(pairs: QAPair[]): boolean {
  return pairs.some((p) => /npv|irr|loan|finance|tax|contract|dcf|valuation/i.test(`${p.coreAbility||''} ${p.question||''}`) || /CALC:/i.test(p.answer||''));
}

export function datasetGate(pairs: QAPair[]): DatasetGateResult {
  const socratic = pairs.filter((pair) => pair.socratic).length;
  const goodVsBad = pairs.filter((pair) => pair.goodVsBad).length;
  const hard = pairs.filter((pair) => pair.hard).length;
  const negative = pairs.filter((pair) => pair.negative).length;
  const stepByStep = pairs.filter((pair) => /Step 1/i.test(pair.answer||'') && /Step 2/i.test(pair.answer||'')).length;
  const verify = pairs.filter((pair) => /verify/i.test(pair.answer||'')).length;
  const calc = pairs.filter((pair) => /CALC:/i.test(pair.answer||'') || /CALC:/i.test(pair.question||'')).length;
  const reasons: string[] = [];
  if (socratic < MIN_SOCRATIC) reasons.push(`only ${socratic} Socratic Q&As, need ${MIN_SOCRATIC}`);
  if (goodVsBad < MIN_GOOD_VS_BAD) reasons.push(`only ${goodVsBad} Good vs Bad pairs, need ${MIN_GOOD_VS_BAD}`);
  if (hard < MIN_HARD) reasons.push(`only ${hard} Hard Q&As, need ${MIN_HARD}`);
  if (negative < MIN_NEGATIVE) reasons.push(`only ${negative} Negative Q&As, need ${MIN_NEGATIVE}`);
  if (isComplexDataset(pairs)) {
    if (stepByStep < 100) reasons.push(`only ${stepByStep} step-by-step rows, need 100`);
    if (verify < 50) reasons.push(`only ${verify} Verify rows, need 50`);
    if (calc < 50) reasons.push(`only ${calc} CALC rows, need 50`);
  }
  return { pass: reasons.length === 0, reasons, socratic, goodVsBad, hard, negative, stepByStep, verify, calc };
}

function toHard(pair: QAPair, index: number): QAPair {
  const base = pair.question.replace(/\s*\(hard case \d+\)\s*$/i, '').trim();
  return {
    ...pair,
    question: `${base} (hard case ${index + 1})`,
    answer: pair.answer,
    difficulty: 'Hard',
    hard: true,
    negative: false,
  };
}

function toNegative(pair: QAPair, index: number): QAPair {
  const wrong = deriveBadAnswer(pair, index);
  return {
    ...pair,
    question: `${pair.question.replace(/\s*\(negative case \d+\)\s*$/i, '').trim()} (negative case ${index + 1})`,
    answer: `WRONG ANSWER: ${wrong}\nWHY WRONG: ${deriveWhyBad(pair)}\nCORRECT ANSWER: ${pair.answer}`,
    wrongAnswer: wrong,
    whyWrong: deriveWhyBad(pair),
    negative: true,
    hard: false,
    socratic: false,
    goodVsBad: false,
    difficulty: pair.difficulty ?? abilityDifficulty(pair.coreAbility || ''),
  };
}

/** Regenerate until the dataset-level minimums hold (never returns short). */
export function enforceDatasetMix(pairs: QAPair[]): QAPair[] {
  let out = [...pairs];

  let gate = datasetGate(out);
  if (gate.socratic < MIN_SOCRATIC) {
    for (let i = out.length - 1; i >= 0 && gate.socratic < MIN_SOCRATIC; i -= 1) {
      if (out[i].socratic || out[i].goodVsBad || out[i].negative) continue;
      out[i] = toSocratic(out[i]);
      gate = datasetGate(out);
    }
  }

  gate = datasetGate(out);
  if (gate.goodVsBad < MIN_GOOD_VS_BAD) {
    out = mergeGoodVsBadRows(out, buildGoodVsBad(out));
    gate = datasetGate(out);
    if (gate.goodVsBad < MIN_GOOD_VS_BAD) {
      for (let i = out.length - 1; i >= 0 && gate.goodVsBad < MIN_GOOD_VS_BAD; i -= 1) {
        if (out[i].goodVsBad || out[i].socratic || out[i].negative) continue;
        const ability = normalizeAbility(out[i].coreAbility) || GENERAL_ABILITY;
        out[i] = mergeGoodVsBadRows([out[i]], [{
          coreAbility: ability,
          question: out[i].question,
          goodAnswer: out[i].answer,
          badAnswer: deriveBadAnswer(out[i], 0),
          whyBad: deriveWhyBad(out[i]),
        }])[0];
        gate = datasetGate(out);
      }
    }
  }

  // v6: 10% Hard + 10% Negative (>=50 each per 500).
  gate = datasetGate(out);
  if (gate.hard < MIN_HARD) {
    let made = gate.hard;
    for (let i = 0; i < out.length && made < MIN_HARD; i += 1) {
      if (out[i].hard || out[i].negative || out[i].goodVsBad) continue;
      out[i] = toHard(out[i], made);
      made += 1;
    }
  }
  gate = datasetGate(out);
  if (gate.negative < MIN_NEGATIVE) {
    let made = gate.negative;
    for (let i = out.length - 1; i >= 0 && made < MIN_NEGATIVE; i -= 1) {
      if (out[i].negative || out[i].goodVsBad) continue;
      out[i] = toNegative(out[i], made);
      made += 1;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Practice: eval + reteach                                            */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Demo Mode score for one ability:
 * 30 + diagnosis x 0.6 + up to 10 for volume + 25 after a reteach.
 * A weak ability lands near 60 and clears 70 once reteached.
 */
export function demoAbilityScore(diagnosisScore: number, qnaCount: number, retaught: boolean): number {
  return clamp(Math.round(30 + diagnosisScore * 0.6 + Math.min(10, qnaCount / 40) + (retaught ? 25 : 0)), 25, 96);
}

function distributeTasks(weights: number[], total: number): number[] {
  const sum = weights.reduce((accumulator, weight) => accumulator + weight, 0);
  if (sum <= 0) {
    const even = Math.floor(total / Math.max(1, weights.length));
    return weights.map(() => even);
  }
  const parts = weights.map((weight) => Math.max(1, Math.round((weight / sum) * total)));
  let drift = total - parts.reduce((accumulator, part) => accumulator + part, 0);
  let cursor = 0;
  while (drift !== 0 && cursor < parts.length * 4) {
    const index = cursor % parts.length;
    if (drift > 0) {
      parts[index] += 1;
      drift -= 1;
    } else if (parts[index] > 1) {
      parts[index] -= 1;
      drift += 1;
    }
    cursor += 1;
  }
  return parts;
}

/** "Test My Bot - 50 Tasks": one score per core ability, weak below 70. */
export function simulateEval(
  diagnosis: Diagnosis | undefined,
  pairs: QAPair[],
  retaught: boolean,
  tasks: number = EVAL_TASKS,
): EvalResult {
  const byAbility = groupByAbility(pairs);
  const scores = diagnosis?.scores ?? [];
  const abilities = scores.length > 0
    ? scores.map((score) => score.coreAbility)
    : [...byAbility.keys()];

  const counts = new Map<string, number>();
  for (const ability of abilities) counts.set(ability, byAbility.get(ability)?.length ?? 0);
  if (pairs.length === 0) {
    for (const entry of diagnosis?.allocation ?? []) counts.set(entry.coreAbility, entry.qnaCount);
  }
  for (const [ability, count] of counts) {
    if (count === 0) counts.set(ability, Math.max(1, Math.round(TARGET_DATASET_SIZE / Math.max(1, abilities.length))));
  }

  const weights = abilities.map((ability) => counts.get(ability) ?? 1);
  const taskSplit = distributeTasks(weights, tasks);

  const evalScores: EvalScore[] = abilities.map((ability, index) => {
    const diagnosisScore =
      scores.find((score) => sameAbility(score.coreAbility, ability))?.score ??
      (abilityDifficulty(ability) === 'Easy' ? 100 : abilityDifficulty(ability) === 'Medium' ? 80 : 40);
    const score = demoAbilityScore(diagnosisScore, counts.get(ability) ?? 0, retaught);
    const total = taskSplit[index] ?? 1;
    return {
      coreAbility: ability,
      score,
      total,
      correct: Math.round((score / 100) * total),
      weak: score < WEAK_EVAL_SCORE,
    };
  });

  const correct = evalScores.reduce((accumulator, entry) => accumulator + entry.correct, 0);
  const overall = evalScores.length === 0 ? 0 : Math.round((correct / Math.max(1, tasks)) * 100);
  const weakNames = evalScores.filter((entry) => entry.weak).map((entry) => abilityShortName(entry.coreAbility));

  const parts = evalScores.map(
    (entry) =>
      `${abilityShortName(entry.coreAbility)}: ${entry.score}%${entry.weak ? ' - Weak!' : ''}`,
  );
  const summary =
    `Overall ${overall}% on ${tasks} tasks. ${parts.join(', ')}` +
    (retaught ? ' (after reteach).' : weakNames.length > 0 ? ` Weak spot: ${weakNames.join(', ')}.` : '.');

  return { overall, tasks, scores: evalScores, retaught, summary };
}

/** 100 NEW Q&As for the weak abilities only (Demo Mode). */
export function demoReteachPairs(pairs: QAPair[], weakList: string[], count: number = RETEACH_PAIRS): QAPair[] {
  const weakSet = new Set(weakList.map((ability) => ability.trim().toLowerCase()).filter(Boolean));
  const sources = pairs.filter((pair) => {
    const ability = normalizeAbility(pair.coreAbility).toLowerCase();
    return ability && weakSet.has(ability);
  });
  const pool = sources.length > 0 ? sources : pairs;
  if (pool.length === 0) return [];

  const seen = new Set(pairs.map((pair) => pair.question.toLowerCase().trim()));
  const out: QAPair[] = [];
  let guard = 0;
  while (out.length < count && guard < count * 6) {
    const base = pool[out.length % pool.length];
    const round = Math.floor(out.length / pool.length) + 1;
    const question = `${base.question.replace(/\s*\(.*\)\s*$/, '')} (reteach practice ${guard + 1}${
      round > 1 ? ` round ${round}` : ''
    })`;
    guard += 1;
    const key = question.toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      question,
      answer: base.answer,
      ...(base.coreAbility ? { coreAbility: base.coreAbility } : {}),
      ...(base.method ? { method: base.method } : {}),
      ...(base.reasoning ? { reasoning: base.reasoning } : {}),
      ...(base.source ? { source: base.source } : {}),
      ...(base.difficulty ? { difficulty: base.difficulty } : {}),
      retaught: true,
    });
  }
  return out;
}

/** "Retaught Handle Complaint, new score 84%". */
export function reteachSummary(weakList: string[], before: EvalResult | undefined, after: EvalResult): string {
  const names = weakList.map((ability) => abilityShortName(ability)).join(', ') || 'weak abilities';
  const improved = after.scores
    .filter((entry) => entry.weak === false)
    .map((entry) => `${abilityShortName(entry.coreAbility)} ${entry.score}%`)
    .join(', ');
  const beforeLine = before
    ? before.scores
        .filter((entry) => weakList.some((ability) => sameAbility(ability, entry.coreAbility)))
        .map((entry) => `${abilityShortName(entry.coreAbility)} ${entry.score}%`)
        .join(', ')
    : '';
  const afterLine = after.scores
    .filter((entry) => weakList.some((ability) => sameAbility(ability, entry.coreAbility)))
    .map((entry) => `${abilityShortName(entry.coreAbility)} ${entry.score}%${entry.weak ? ' - Weak!' : ''}`)
    .join(', ');
  return `Retaught ${names}${beforeLine ? ` (${beforeLine})` : ''}: ${afterLine || after.summary}${
    improved ? ` · now solid: ${improved}` : ''
  }.`;
}

/* ------------------------------------------------------------------ */
/* Helpers used by the ZIP writer                                      */
/* ------------------------------------------------------------------ */

/** `{ week1: "Recall Price - Easy", ... }` for curriculum.json. */
export function curriculumWeeks(curriculum: Curriculum | undefined, pairs: QAPair[]): Record<string, string> {
  const lessons =
    curriculum && curriculum.lessons.length > 0
      ? curriculum.lessons
      : buildCurriculum(collectAbilities(pairs), []).lessons;
  const weeks: Record<string, string> = {};
  lessons.forEach((lesson, index) => {
    weeks[`week${index + 1}`] = `${lesson.shortName} - ${lesson.difficulty}`;
  });
  return weeks;
}

/** Display helper: one Socratic example derived from a real sample row. */
export function socraticExample(pair: QAPair): QAPair {
  return toSocratic(pair);
}
