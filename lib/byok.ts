/**
 * BYOK - Bring Your Own Key (multi-provider).
 *
 * Keys live ONLY in this browser's localStorage. They are never written to a
 * server, never logged, never persisted in a database. A key is sent per-request
 * in a header so the Coach can call the provider on the user's behalf, then
 * discarded.
 *
 * Legacy compat: the original Gemini key was stored as `forgemyai_gemini_key`.
 * We still READ it as a fallback, but new writes go to `forgemyai_key_gemini`.
 */

import { ProviderId, isProviderId, maskApiKey, PROVIDER_CONFIG } from './providers';

export const LEGACY_GEMINI_KEY = 'forgemyai_gemini_key';
export const PROVIDER_STORAGE_PREFIX = 'forgemyai_key_';
export const ACTIVE_PROVIDER_STORAGE = 'forgemyai_provider';
export const ACTIVE_MODEL_STORAGE_PREFIX = 'forgemyai_model_';
export const CUSTOM_BASE_URL_STORAGE = 'forgemyai_custom_base_url';

export function storageKeyFor(provider: ProviderId): string {
  return `${PROVIDER_STORAGE_PREFIX}${provider}`;
}

export function readProviderKey(provider: ProviderId): string {
  if (typeof window === 'undefined') return '';
  try {
    const primary = window.localStorage.getItem(storageKeyFor(provider))?.trim() ?? '';
    if (primary) return primary;
    // Legacy Gemini key name.
    if (provider === 'gemini') {
      return window.localStorage.getItem(LEGACY_GEMINI_KEY)?.trim() ?? '';
    }
    return '';
  } catch {
    return '';
  }
}

export function saveProviderKey(provider: ProviderId, key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const value = key.trim();
    window.localStorage.setItem(storageKeyFor(provider), value);
    // Keep legacy in sync for Gemini so older code paths still see it.
    if (provider === 'gemini') {
      window.localStorage.setItem(LEGACY_GEMINI_KEY, value);
    }
  } catch {
    // Private mode / storage full: the key simply will not persist.
  }
}

export function removeProviderKey(provider: ProviderId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(storageKeyFor(provider));
    if (provider === 'gemini') window.localStorage.removeItem(LEGACY_GEMINI_KEY);
  } catch {
    // Nothing to clean up.
  }
}

export function readActiveProvider(): ProviderId {
  if (typeof window === 'undefined') return 'gemini';
  try {
    const v = window.localStorage.getItem(ACTIVE_PROVIDER_STORAGE);
    return isProviderId(v) ? v : 'gemini';
  } catch {
    return 'gemini';
  }
}

export function saveActiveProvider(provider: ProviderId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACTIVE_PROVIDER_STORAGE, provider);
  } catch {
    /* ignore */
  }
}

export function readProviderModel(provider: ProviderId): string {
  if (typeof window === 'undefined') return PROVIDER_CONFIG[provider].defaultModel;
  try {
    return (
      window.localStorage.getItem(`${ACTIVE_MODEL_STORAGE_PREFIX}${provider}`)?.trim() ||
      PROVIDER_CONFIG[provider].defaultModel
    );
  } catch {
    return PROVIDER_CONFIG[provider].defaultModel;
  }
}

export function saveProviderModel(provider: ProviderId, model: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${ACTIVE_MODEL_STORAGE_PREFIX}${provider}`, model.trim());
  } catch {
    /* ignore */
  }
}

export function readCustomBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(CUSTOM_BASE_URL_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveCustomBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_BASE_URL_STORAGE, url.trim());
  } catch {
    /* ignore */
  }
}

export { maskApiKey };

/* ---------- legacy Gemini-only exports (kept so existing imports compile) ---------- */
export const GEMINI_KEY_STORAGE = LEGACY_GEMINI_KEY;
export function readUserKey(): string {
  return readProviderKey('gemini');
}
export function saveUserKey(key: string): void {
  saveProviderKey('gemini', key);
}
export function removeUserKey(): void {
  removeProviderKey('gemini');
}
export function looksLikeGeminiKey(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.startsWith('AIza') && trimmed.length > 20;
}
export function maskKey(key: string): string {
  return maskApiKey(key);
}
