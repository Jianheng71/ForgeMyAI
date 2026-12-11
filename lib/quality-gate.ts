import { QAPair } from './types';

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

export function qualityGate(pair: QAPair): GateResult {
  const reasons: string[] = [];
  if (!hasMethod(pair)) reasons.push('missing method/steps');
  if (!canGeneralize(pair)) reasons.push('method not generalizable');
  return { pass: reasons.length === 0, reasons };
}

export function filterFishingPairs(pairs: QAPair[]): { kept: QAPair[]; dropped: number } {
  const kept: QAPair[] = [];
  let dropped = 0;
  for (const p of pairs) {
    const r = qualityGate(p);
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
