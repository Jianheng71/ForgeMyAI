import { fallbackExtraPairs } from './coach';
import {
  abilityDifficulty,
  applySocraticMix,
  buildGoodVsBad,
  collectAbilities,
  enforceDatasetMix,
  GENERAL_ABILITY,
  mergeGoodVsBadRows,
  orderPairsByCurriculum,
  weakAbilities,
} from './adaptive';
import { Persona, QAPair, TARGET_DATASET_SIZE } from './types';

function normalizeQuestion(question: string): string {
  return question.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Copy a row without losing the fields the v5/v6 pipeline depends on. */
function keepFields(pair: QAPair): QAPair {
  return {
    question: pair.question.trim(),
    answer: pair.answer.trim(),
    ...(pair.coreAbility ? { coreAbility: pair.coreAbility.trim() } : {}),
    ...(pair.method ? { method: pair.method.trim() } : {}),
    ...(pair.reasoning ? { reasoning: pair.reasoning.trim() } : {}),
    ...(pair.source ? { source: pair.source.trim() } : {}),
    ...(pair.difficulty ? { difficulty: pair.difficulty } : {}),
    ...(pair.socratic ? { socratic: true } : {}),
    ...(pair.goodVsBad ? { goodVsBad: true } : {}),
    ...(pair.retaught ? { retaught: true } : {}),
    ...(pair.hard ? { hard: true } : {}),
    ...(pair.negative ? { negative: true } : {}),
    ...(pair.wrongAnswer ? { wrongAnswer: pair.wrongAnswer } : {}),
    ...(pair.whyWrong ? { whyWrong: pair.whyWrong } : {}),
  };
}

export function dedupePairs(pairs: QAPair[]): QAPair[] {
  const seen = new Set<string>();
  const result: QAPair[] = [];
  for (const pair of pairs) {
    const key = normalizeQuestion(pair.question);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(keepFields(pair));
  }
  return result;
}

/** Rows with no core ability still need one for diagnosis/curriculum/eval. */
function withCurriculumFields(pair: QAPair): QAPair {
  const coreAbility = (pair.coreAbility || '').trim() || GENERAL_ABILITY;
  return {
    ...pair,
    coreAbility,
    difficulty: abilityDifficulty(coreAbility),
  };
}

/**
 * Over-target packs (a reteach just added 100 rows) must keep the rows that
 * matter: reteach first, then contrasts, then Socratic rows, then anything
 * belonging to a weak ability.
 */
function trimToTarget(pairs: QAPair[], persona: Persona, target: number): QAPair[] {
  if (pairs.length <= target) return pairs;
  const weak = new Set(weakAbilities(persona.diagnosis).map((ability) => ability.toLowerCase()));
  const ranked = pairs
    .map((pair, index) => {
      const isWeak = weak.has((pair.coreAbility || '').trim().toLowerCase());
      const priority =
        (pair.retaught ? 16 : 0) +
        (pair.negative ? 8 : 0) +
        (pair.hard ? 6 : 0) +
        (pair.goodVsBad ? 4 : 0) +
        (pair.socratic ? 2 : 0) +
        (isWeak ? 1 : 0);
      return { pair, index, priority };
    })
    .sort((a, b) => b.priority - a.priority || a.index - b.index)
    .slice(0, target);
  ranked.sort((a, b) => a.index - b.index);
  return ranked.map((entry) => entry.pair);
}

/**
 * Merge the editable samples with the background batches and guarantee exactly
 * `target` rows: short datasets are topped up from the persona's topic space,
 * long ones are trimmed. The ZIP always ships a complete training set.
 *
 * v5 also runs the adaptive pass over those rows: good-vs-bad contrasts are
 * merged in, the set is ordered Easy -> Hard by the curriculum, 30% of the
 * rows become Socratic, and the dataset-level Quality Gate minimums are
 * enforced before the final trim.
 */
export function finalizePairs(
  persona: Persona,
  samples: QAPair[],
  extraPairs: QAPair[],
  target: number = TARGET_DATASET_SIZE,
): QAPair[] {
  let pairs = dedupePairs([...samples, ...extraPairs]).map(withCurriculumFields);

  if (pairs.length < target) {
    const filler = fallbackExtraPairs(
      persona,
      pairs.map((pair) => pair.question),
      target - pairs.length,
    );
    pairs = dedupePairs([...pairs, ...filler]).map(withCurriculumFields);
  }

  // Final guarantee if dedupe ate into the filler: cycle with a variation tag.
  let variation = 1;
  while (pairs.length < target) {
    const source = pairs[pairs.length % Math.max(1, pairs.length)] ?? persona.sample_qa[0];
    pairs.push({
      question: `${source.question} (practice variation ${variation})`,
      answer: source.answer,
      ...(source.coreAbility ? { coreAbility: source.coreAbility } : {}),
      ...(source.method ? { method: source.method } : {}),
      ...(source.reasoning ? { reasoning: source.reasoning } : {}),
      ...(source.source ? { source: source.source } : {}),
      difficulty: source.difficulty ?? abilityDifficulty(source.coreAbility || ''),
    });
    variation += 1;
  }
  pairs = pairs.map(withCurriculumFields);

  // Good-vs-bad contrast rows (20 per core ability), same row count as before.
  const contrasts = persona.goodVsBad && persona.goodVsBad.length > 0
    ? persona.goodVsBad
    : buildGoodVsBad(pairs);
  pairs = mergeGoodVsBadRows(pairs, contrasts);

  // Curriculum order: Easy -> Medium -> Hard, grouped by core ability.
  pairs = orderPairsByCurriculum(pairs);

  // 30% Socratic; the row after each one continues the same task.
  pairs = applySocraticMix(pairs);

  // Dataset-level Quality Gate: >= 20 Socratic + >= 20 Good vs Bad rows.
  pairs = enforceDatasetMix(pairs);

  // A reteach can push the pack past `target`: keep the rows that matter.
  pairs = trimToTarget(pairs, persona, target);

  return pairs.slice(0, target);
}

/** One JSONL row per pair: the Qwen chat format Unsloth trains on. */
export function toDatasetJsonl(pairs: QAPair[], systemPrompt: string): string {
  if (pairs.length === 0) return '';
  return (
    pairs
      .map((pair) => {
        const method = (pair.method || '').trim();
        const reasoning = (pair.reasoning || '').trim();
        const answer = pair.answer.trim();
        const assistant = method
          ? `Method: ${method}\nReasoning: ${reasoning || 'Apply the method to this question.'}\nAnswer: ${answer}`
          : answer;
        return JSON.stringify({
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: pair.question },
            { role: 'assistant', content: assistant },
          ],
          difficulty: pair.difficulty ?? abilityDifficulty(pair.coreAbility || ''),
          coreAbility: (pair.coreAbility || '').trim(),
          socratic: Boolean(pair.socratic),
          goodVsBad: Boolean(pair.goodVsBad),
          hard: Boolean(pair.hard),
          negative: Boolean(pair.negative),
          ...(pair.whyWrong ? { whyWrong: pair.whyWrong } : {}),
          ...(pair.wrongAnswer ? { wrongAnswer: pair.wrongAnswer } : {}),
        });
      })
      .join('\n') + '\n'
  );
}

export function datasetStats(pairs: QAPair[]) {
  const averageAnswerLength =
    pairs.length === 0
      ? 0
      : Math.round(pairs.reduce((total, pair) => total + pair.answer.length, 0) / pairs.length);
  return { count: pairs.length, averageAnswerLength };
}

/** Abilities present in a finished dataset, in curriculum order. */
export function datasetAbilities(pairs: QAPair[]): string[] {
  return collectAbilities(pairs);
}
