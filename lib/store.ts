import { Pack } from './types';

const PREFIX = 'forgemyai.pack.';

export function makePackId(): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${Date.now().toString(36)}${random}`;
}

export function savePack(pack: Pack): void {
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify(pack);
  try {
    localStorage.setItem(PREFIX + pack.id, payload);
  } catch {
    // Quota exceeded: prune oldest saved packs (excluding the current one) and retry once.
    try {
      const keys = Object.keys(localStorage)
        .filter((k) => k.startsWith(PREFIX) && k !== PREFIX + pack.id)
        .sort();
      for (const key of keys) {
        localStorage.removeItem(key);
        try {
          localStorage.setItem(PREFIX + pack.id, payload);
          return;
        } catch {
          // Keep pruning until it fits or no old packs remain.
        }
      }
    } catch {
      // Storage blocked - the result page will show a friendly error.
    }
  }
}

export function loadPack(id: string): Pack | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PREFIX + id);
    if (!raw) return null;
    const pack = JSON.parse(raw) as Pack;
    if (!pack?.persona || !Array.isArray(pack.samples)) return null;
    return {
      ...pack,
      extraPairs: Array.isArray(pack.extraPairs) ? pack.extraPairs : [],
      targetCount: pack.targetCount || 500,
    };
  } catch {
    return null;
  }
}

export function removePack(id: string): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(PREFIX + id);
}
