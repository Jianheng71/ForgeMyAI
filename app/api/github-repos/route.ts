import { NextResponse } from 'next/server';
import { searchRepos } from '@/lib/github-repos';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const jobText = typeof body.jobText === 'string' ? body.jobText.trim().slice(0, 500) : '';
  if (!jobText) {
    return NextResponse.json({ error: 'Describe the job first.' }, { status: 400 });
  }

  const result = await searchRepos(jobText);
  return NextResponse.json(result);
}
