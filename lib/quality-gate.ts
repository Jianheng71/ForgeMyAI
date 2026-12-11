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
