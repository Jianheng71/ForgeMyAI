import { isBlacklistedRepoName } from './repo-trust';
import { QAPair, RepoKnowledge } from './types';
import { datasetGate } from './adaptive';

export interface GateResult {
  pass: boolean;
  reasons: string[];
}

export function hasMethod(pair: QAPair): boolean {
  const m = (pair.method || '').trim();
  if (m.length < 30) return false;
  const hasSteps = /step\s*1|step\s*2|1\.|2\./i.test(m);
  return hasSteps;
}

export function canGeneralize(pair: QAPair): boolean {
  const m = (pair.method || '').trim().toLowerCase();
  if (!m) return false;
  // Method should describe a reusable procedure, not only a fixed answer.
  const hasAction = /(look up|find|add|calculate|compare|check|extract|identify|apply|use|give|return|confirm|list|breakdown|step)/i.test(m);
  // Fail if method is just the answer repeated.
  const answer = (pair.answer || '').trim().toLowerCase();
  if (answer && m === answer) return false;
  return hasAction;
}

function repoNameMatches(source: string, repoName: string): boolean {
  const a = source.toLowerCase().trim();
  const b = repoName.toLowerCase().trim();
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

function codeTokens(text: string): string[] {
  const tokens = new Set<string>();
  const backticks = text.match(/`([^`]{2,80})`/g) ?? [];
  for (const block of backticks) {
    for (const token of block.replace(/`/g, '').match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
      if (token.length > 3) tokens.add(token);
    }
  }
  for (const token of text.match(/\b(?:use[A-Z][A-Za-z0-9]*|[a-z]+[A-Z][A-Za-z0-9]*)\b/g) ?? []) {
    tokens.add(token);
  }
  for (const token of text.match(/\b[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*\b/gi) ?? []) {
    tokens.add(token);
  }
  return [...tokens].filter((token) => !/^(From|README|GitHub|Step|Answer|Method|Reasoning)$/.test(token));
}

/**
 * A source is trusted only when it is one of the selected repos and is not a
 * spam repo (blacklisted name or rejected by the PRO spam filter).
 */
export function isTrustedRepoSource(source: string, repoKnowledge: RepoKnowledge): boolean {
  const clean = (source || '').trim();
  if (!clean) return false;
  if (isBlacklistedRepoName(clean)) return false;
  if ((repoKnowledge.filteredRepos || []).some((name) => repoNameMatches(clean, name))) return false;
  return repoKnowledge.repos.some((repo) => repoNameMatches(clean, repo.name));
}

/**
 * PRO grounding gate. When repo knowledge exists, every pair must:
 * - cite a trusted selected repo in `source` (never a filtered spam repo),
 * - name that repo in `reasoning` ("From facebook/react README..."),
 * - avoid invented code. If the answer shows code-like tokens, at least one
 *   must appear in the fetched repo text.
 */
export function hasRepoGrounding(pair: QAPair, repoKnowledge?: RepoKnowledge): boolean {
  if (!repoKnowledge || repoKnowledge.repos.length === 0) return true;
  const source = (pair.source || '').trim();
  if (!isTrustedRepoSource(source, repoKnowledge)) return false;
  const repo = repoKnowledge.repos.find((candidate) => repoNameMatches(source, candidate.name));
  if (!repo) return false;
  const reasoning = (pair.reasoning || '').toLowerCase();
  if (!reasoning.includes('/from') && !reasoning.includes('from ')) return false;
  if (!reasoning.includes(repo.name.toLowerCase())) return false;

  const tokens = codeTokens(`${pair.answer} ${pair.reasoning}`);
  if (tokens.length === 0) return true;
  const repoText = repoKnowledge.repoText.toLowerCase();
  return tokens.some((token) => {
    const lower = token.toLowerCase();
    if (repoText.includes(lower)) return true;
    const last = lower.split('.').pop() || lower;
    return last.length > 2 && repoText.includes(last);
  });
}

function looksLikeGuessWithoutSteps(pair: QAPair): boolean {
  const answer = (pair.answer || '').trim();
  const hasSteps = /step\s*1|step\s*2|1\.|2\.|=|\n/.test(answer) || hasMethod(pair);
  const isGuess = /^(around|about|roughly|maybe|probably|usually)\b/i.test(answer) || /around\s*\$?\d/i.test(answer);
  return isGuess && !hasSteps;
}

export function qualityGate(pair: QAPair, repoKnowledge?: RepoKnowledge): GateResult {
  const reasons: string[] = [];
  if (!hasMethod(pair)) reasons.push('missing method/steps');
  if (!canGeneralize(pair)) reasons.push('method not generalizable');
  if (looksLikeGuessWithoutSteps(pair)) reasons.push('guess answer without steps');
  if (repoKnowledge && repoKnowledge.repos.length > 0 && pair.source && !isTrustedRepoSource(pair.source, repoKnowledge)) {
    reasons.push('source is not a trusted repo');
  }
  if (!hasRepoGrounding(pair, repoKnowledge)) reasons.push('answer not grounded in selected repo');
  return { pass: reasons.length === 0, reasons };
}

export function filterFishingPairs(pairs: QAPair[], repoKnowledge?: RepoKnowledge): { kept: QAPair[]; dropped: number } {
  const kept: QAPair[] = [];
  let dropped = 0;
  for (const p of pairs) {
    const r = qualityGate(p, repoKnowledge);
    if (r.pass) kept.push(p);
    else dropped++;
  }
  return { kept, dropped };
}

export function countMethodCards(pairs: QAPair[]): number {
  const methods = new Set<string>();
  for (const p of pairs) {
    const m = (p.method || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (m) methods.add(m.slice(0, 80));
  }
  return methods.size;
}

export function methodSignature(method: string): string {
  return (method || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 140);
}

/** Different jobs must not share the exact same method text. */
export function methodsDiffer(a: QAPair | string, b: QAPair | string): boolean {
  const ma = typeof a === 'string' ? a : a.method || '';
  const mb = typeof b === 'string' ? b : b.method || '';
  return methodSignature(ma) !== methodSignature(mb);
}

/**
 * Quality-gate rule: a method is reusable *within* one job, but two different
 * jobs may not ship the same method text. If they do, the Coach must
 * regenerate instead of pretending the method is specific.
 */
export function methodsAreDistinctAcrossJobs(pairs: QAPair[]): boolean {
  const signatureToAbility = new Map<string, string>();
  for (const pair of pairs) {
    const method = methodSignature(pair.method || '');
    if (!method) continue;
    const ability = (pair.coreAbility || '').trim().toLowerCase();
    if (!ability) continue;
    const previousAbility = signatureToAbility.get(method);
    if (previousAbility !== undefined && previousAbility !== ability) return false;
    if (previousAbility === undefined) signatureToAbility.set(method, ability);
  }
  return true;
}
