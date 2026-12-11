import { Pack } from './types';

const PREFIX = 'forgemyai.pack.';

export function makePackId(): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${Date.now().toString(36)}${random}`;
}

export function normalizePack(pack: Pack): Pack {
  return {
    ...pack,
    version: typeof pack.version === 'number' && pack.version > 0 ? pack.version : 1,
    updatedAt: pack.updatedAt || pack.createdAt,
    extraPairs: Array.isArray(pack.extraPairs) ? pack.extraPairs : [],
    history: Array.isArray(pack.history) ? pack.history : [],
    changelog: Array.isArray(pack.changelog) ? pack.changelog : [],
    knowledgeText: typeof pack.knowledgeText === 'string' ? pack.knowledgeText : '',
    targetCount: pack.targetCount || 500,
  };
}

export function savePack(pack: Pack): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizePack(pack);
  const payload = JSON.stringify(normalized);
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
    return normalizePack(pack);
  } catch {
    return null;
  }
}

export function listPacks(): Pack[] {
  if (typeof window === 'undefined') return [];
  const packs: Pack[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(PREFIX)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const pack = JSON.parse(raw) as Pack;
        if (pack?.id && pack?.persona && Array.isArray(pack.samples)) {
          packs.push(normalizePack(pack));
        }
      } catch {
        // ignore broken entry
      }
    }
  } catch {
    return [];
  }
  return packs.sort((a, b) => {
    const da = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    const db = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    return da - db;
  });
}

export function removePack(id: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PREFIX + id);
  } catch {
    // ignore
  }
}

export function duplicatePack(pack: Pack): Pack {
  const now = new Date().toISOString();
  const copy: Pack = normalizePack({
    ...pack,
    id: makePackId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    history: [],
    changelog: [`Duplicated from ${pack.persona.persona_name} v${pack.version ?? 1}`],
    persona: {
      ...pack.persona,
      persona_name: `${pack.persona.persona_name} - Copy`,
    },
  });
  savePack(copy);
  return copy;
}
