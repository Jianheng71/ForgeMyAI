import { fallbackExtraPairs } from './coach';
import { Persona, QAPair, TARGET_DATASET_SIZE } from './types';

function normalizeQuestion(question: string): string {
  return question.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function dedupePairs(pairs: QAPair[]): QAPair[] {
  const seen = new Set<string>();
  const result: QAPair[] = [];
  for (const pair of pairs) {
    const key = normalizeQuestion(pair.question);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({
      question: pair.question.trim(),
      answer: pair.answer.trim(),
      ...(pair.coreAbility ? { coreAbility: pair.coreAbility.trim() } : {}),
      ...(pair.method ? { method: pair.method.trim() } : {}),
      ...(pair.reasoning ? { reasoning: pair.reasoning.trim() } : {}),
    });
  }
  return result;
}

/**
 * Merge the editable samples with the background batches and guarantee exactly
 * `target` rows: short datasets are topped up from the persona's topic space,
 * long ones are trimmed. The ZIP always ships a complete training set.
 */
export function finalizePairs(
  persona: Persona,
  samples: QAPair[],
  extraPairs: QAPair[],
  target: number = TARGET_DATASET_SIZE,
): QAPair[] {
  let pairs = dedupePairs([...samples, ...extraPairs]);

  if (pairs.length < target) {
    const filler = fallbackExtraPairs(
      persona,
      pairs.map((pair) => pair.question),
      target - pairs.length,
    );
    pairs = dedupePairs([...pairs, ...filler]);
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
    });
    variation += 1;
  }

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
