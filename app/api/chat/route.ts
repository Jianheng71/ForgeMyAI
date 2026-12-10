import { NextResponse } from 'next/server';
import { chatAsTrainee, CoachKeyError } from '@/lib/coach';
import { isProviderId, ProviderId } from '@/lib/providers';
import { asPersona } from '@/lib/payload';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const provider: ProviderId = isProviderId(request.headers.get('x-coach-provider'))
    ? (request.headers.get('x-coach-provider') as ProviderId)
    : request.headers.get('x-gemini-key')?.trim()
      ? 'gemini'
      : 'gemini';
  const userKey =
    request.headers.get('x-coach-key')?.trim() ||
    request.headers.get('x-gemini-key')?.trim() ||
    undefined;
  const model = request.headers.get('x-coach-model')?.trim() || undefined;
  const baseUrl = request.headers.get('x-coach-base-url')?.trim() || undefined;

  const persona = asPersona(body.persona);
  if (!persona) {
    return NextResponse.json({ error: 'Missing or invalid persona' }, { status: 400 });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages = rawMessages
    .filter(
      (message): message is { role: 'user' | 'assistant'; content: string } =>
        Boolean(message) &&
        typeof message === 'object' &&
        ((message as { role?: unknown }).role === 'user' ||
          (message as { role?: unknown }).role === 'assistant') &&
        typeof (message as { content?: unknown }).content === 'string',
    )
    .slice(-12);

  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return NextResponse.json({ error: 'Send a user message.' }, { status: 400 });
  }

  const userTurns = messages.filter((message) => message.role === 'user').length;
  if (userTurns > 5) {
    return NextResponse.json({ error: 'The preview allows 5 messages. Create a new pack to keep chatting.' }, { status: 429 });
  }

  try {
    const result = await chatAsTrainee(persona, messages, { userKey, provider, model, baseUrl });
    return NextResponse.json({ reply: result.reply, demoMode: result.demoMode });
  } catch (caught) {
    if (caught instanceof CoachKeyError) {
      return NextResponse.json({ error: caught.message }, { status: 400 });
    }
    throw caught;
  }
}
