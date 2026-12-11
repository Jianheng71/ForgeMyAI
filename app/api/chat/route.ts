import { NextResponse } from 'next/server';
import { chatAsTrainee, CoachGenerationError, CoachKeyError } from '@/lib/coach';
import { readCoachOptions, validateCustomBaseUrl } from '@/lib/providers';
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

  const { provider, userKey, model, baseUrl } = readCoachOptions(request, body);
  if (provider === 'custom' && baseUrl && !validateCustomBaseUrl(baseUrl)) {
    return NextResponse.json({ error: 'Invalid or disallowed Custom Base URL' }, { status: 400 });
  }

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
    const knowledgeText = typeof body.knowledgeText === 'string' ? body.knowledgeText.slice(0, 8000) : '';
    const result = await chatAsTrainee(persona, messages, { userKey, provider, model, baseUrl, knowledgeText });
    return NextResponse.json({ reply: result.reply, demoMode: result.demoMode });
  } catch (caught) {
    if (caught instanceof CoachKeyError) {
      return NextResponse.json({ error: caught.message }, { status: 400 });
    }
    if (caught instanceof CoachGenerationError) {
      return NextResponse.json({ error: 'Chat failed, try again.' }, { status: 500 });
    }
    return NextResponse.json({ error: 'Could not reach the AI provider. Try again.' }, { status: 503 });
  }
}
