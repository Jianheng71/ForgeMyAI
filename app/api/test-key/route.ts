import { NextResponse } from 'next/server';
import { callCoachProvider, isInvalidKeyError, isProviderId, looksLikeKey, ProviderId, PROVIDER_CONFIG } from '@/lib/providers';

export const runtime = 'nodejs';
export const maxDuration = 20;

function invalidMsg(provider: ProviderId): string {
  return `Invalid key for ${PROVIDER_CONFIG[provider].label}`;
}

/**
 * BYOK probe: POST { key, provider?, model?, baseUrl? } -> { ok: true }
 * or { error: "Invalid key for <provider>" }.
 *
 * The key is used for exactly one tiny "Say OK" call and discarded. It is never
 * logged, never written to disk and never persisted.
 * Backward compat: missing provider defaults to Gemini.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid key' }, { status: 400 });
  }

  const providerFromHeader = request.headers.get('x-coach-provider') || request.headers.get('x-provider');
  const provider: ProviderId = isProviderId(body.provider)
    ? body.provider
    : isProviderId(providerFromHeader)
      ? (providerFromHeader as ProviderId)
      : 'gemini';
  const key =
    (typeof body.key === 'string' && body.key.trim()) ||
    request.headers.get('x-coach-key')?.trim() ||
    request.headers.get('x-api-key')?.trim() ||
    (provider === 'gemini' ? request.headers.get('x-gemini-key')?.trim() : '') ||
    '';
  const model =
    typeof body.model === 'string' && body.model.trim()
      ? body.model.trim()
      : PROVIDER_CONFIG[provider].defaultModel;
  const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';

  // Cheap shape check first - saves a round trip for obvious typos.
  if (!key || !looksLikeKey(provider, key)) {
    return NextResponse.json({ error: invalidMsg(provider) }, { status: 400 });
  }
  if (provider === 'custom' && !baseUrl) {
    return NextResponse.json({ error: 'Custom provider needs a Base URL' }, { status: 400 });
  }

  try {
    const text = await callCoachProvider({
      provider,
      apiKey: key,
      model,
      baseUrl,
      system: 'Reply with exactly: OK',
      prompt: 'Say OK',
      temperature: 0,
      maxTokens: 16,
      json: false,
      timeoutMs: 15_000,
    });
    if (!text.trim()) {
      return NextResponse.json({ error: invalidMsg(provider) }, { status: 400 });
    }
    return NextResponse.json({ ok: true, provider, model });
  } catch (error) {
    if (isInvalidKeyError(error)) {
      return NextResponse.json({ error: invalidMsg(provider) }, { status: 400 });
    }
    // Network / timeout - never leak the key.
    return NextResponse.json(
      { error: `Could not reach ${PROVIDER_CONFIG[provider].label}. Try again.` },
      { status: 503 },
    );
  }
}
