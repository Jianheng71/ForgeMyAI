import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 15;

const INVALID_KEY_MESSAGE = 'Invalid key';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

function model(): string {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash';
}

/**
 * BYOK probe: `POST { key }` -> `{ ok: true }` or `{ error: "Invalid key" }`.
 *
 * The key is used for exactly one tiny Gemini call ("Say OK") and is then
 * discarded. It is never logged, never written to disk and never persisted.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: INVALID_KEY_MESSAGE }, { status: 400 });
  }

  const key = typeof body.key === 'string' ? body.key.trim() : '';
  // Cheap shape check first - saves a round trip for obvious typos.
  if (!key.startsWith('AIza') || key.length <= 20) {
    return NextResponse.json({ error: INVALID_KEY_MESSAGE }, { status: 400 });
  }

  try {
    const response = await fetch(`${GEMINI_ENDPOINT}/${model()}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Say OK' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 8 },
      }),
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });

    if (!response.ok) {
      return NextResponse.json({ error: INVALID_KEY_MESSAGE }, { status: 400 });
    }

    const data = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!text) {
      return NextResponse.json({ error: INVALID_KEY_MESSAGE }, { status: 400 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    // Network / timeout - never leak the key in the message.
    return NextResponse.json({ error: 'Could not reach Gemini. Try again.' }, { status: 503 });
  }
}
