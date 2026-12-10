import { NextResponse } from 'next/server';
import { chatAsTrainee } from '@/lib/coach';
import { galleryPersona } from '@/lib/gallery';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Optional real-model path: if you trained the gallery model locally and run
 * Ollama with OLLAMA_URL + OLLAMA_MODEL set, the demo uses the real GGUF.
 * Otherwise it falls back to the Coach simulation and says so.
 */
async function tryOllama(
  systemPrompt: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
): Promise<string | null> {
  const baseUrl = process.env.OLLAMA_URL?.trim();
  const model = process.env.OLLAMA_MODEL?.trim();
  if (!baseUrl || !model) return null;

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        options: { temperature: 0.7 },
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
      }),
      signal: AbortSignal.timeout(25_000),
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { message?: { content?: string } };
    const reply = data.message?.content?.trim();
    return reply || null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const slug = typeof body.slug === 'string' ? body.slug : '';
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages = rawMessages
    .filter(
      (message): message is { role: 'user' | 'assistant'; content: string } =>
        Boolean(message) &&
        typeof message === 'object' &&
        ((message as { role?: unknown }).role === 'user' ||
          (message as { role?: unknown }).role === 'assistant') &&
        typeof (message as { content?: unknown }).content === 'string' &&
        (message as { content: string }).content.trim().length > 0,
    )
    .slice(-12);

  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return NextResponse.json({ error: 'Send a user message.' }, { status: 400 });
  }
  const userTurns = messages.filter((message) => message.role === 'user').length;
  if (userTurns > 5) {
    return NextResponse.json({ error: 'The preview allows 5 messages.' }, { status: 429 });
  }

  let persona;
  try {
    persona = galleryPersona(slug);
  } catch {
    return NextResponse.json({ error: 'Unknown gallery model.' }, { status: 404 });
  }

  const trained = await tryOllama(persona.system_prompt, messages);
  if (trained) {
    return NextResponse.json({ reply: trained, mode: 'trained' });
  }

  const result = await chatAsTrainee(persona, messages);
  return NextResponse.json({ reply: result.reply, mode: 'simulation', demoMode: result.demoMode });
}
