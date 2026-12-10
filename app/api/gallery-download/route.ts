import { NextResponse } from 'next/server';
import { buildZip, packFilename } from '@/lib/packager';
import { galleryPayload } from '@/lib/gallery';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * GET /api/gallery-download?slug=cantocoach
 * Builds the ZIP from the checked-in dataset. No Gemini, no localStorage.
 */
export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get('slug') ?? '';

  try {
    const payload = galleryPayload(slug);
    const zip = await buildZip(payload);
    const filename = packFilename(payload);
    return new NextResponse(new Uint8Array(zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(zip.length),
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (error) {
    console.error('Gallery ZIP failed:', error);
    return NextResponse.json({ error: 'Unknown gallery model.' }, { status: 404 });
  }
}
