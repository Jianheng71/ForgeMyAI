import { NextResponse } from 'next/server';
import { buildNotebook, slugify } from '@/lib/packager';
import { parsePackPayload } from '@/lib/payload';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  let payload;
  try {
    payload = parsePackPayload(await request.json());
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }

  try {
    const notebook = buildNotebook(payload);
    return new NextResponse(notebook, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ipynb+json',
        'Content-Disposition': `attachment; filename="ForgeMyAI-${slugify(payload.persona.persona_name)}.ipynb"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Notebook build failed:', error);
    return NextResponse.json({ error: 'Could not build the notebook.' }, { status: 500 });
  }
}
