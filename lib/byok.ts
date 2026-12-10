/**
 * BYOK - Bring Your Own Key.
 *
 * The user's Gemini key lives ONLY in this browser's localStorage.
 * It is never written to a server, never persisted in a database and never
 * logged. It is sent per-request in the `x-gemini-key` header so the Coach
 * can call Gemini on the user's behalf, then discarded.
 */

export const GEMINI_KEY_STORAGE = 'forgemyai_gemini_key';

/** Read the saved user key. Returns '' when absent (Demo Mode / server key). */
export function readUserKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(GEMINI_KEY_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveUserKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
  } catch {
    // Private mode / storage full: the key simply will not persist.
  }
}

export function removeUserKey(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch {
    // Nothing to clean up.
  }
}

/** Cheap shape check before we ever spend a network round trip. */
export function looksLikeGeminiKey(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.startsWith('AIza') && trimmed.length > 20;
}

/** Never show the full key: only `AIza...XXXX`. */
export function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return 'AIza...';
  return `AIza...${trimmed.slice(-4)}`;
}
