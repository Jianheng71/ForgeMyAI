import { NextResponse } from 'next/server';
import { buildZip, packFilename } from '@/lib/packager';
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
    const zip = await buildZip(payload);
    const filename = packFilename(payload);
    return new NextResponse(new Uint8Array(zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('ZIP build failed:', error);
    return NextResponse.json({ error: 'Could not build the ZIP pack.' }, { status: 500 });
  }
}
