import fs from 'node:fs';
import path from 'node:path';
import { GALLERY_DEFINITIONS, buildGalleryPairs } from '../lib/gallery-dataset';
import { toDatasetJsonl } from '../lib/dataset';

const OUT_DIR = path.join(process.cwd(), 'data', 'gallery');

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const definition of GALLERY_DEFINITIONS) {
    const pairs = buildGalleryPairs(definition);
    const jsonl = toDatasetJsonl(pairs, definition.systemPrompt);
    const file = path.join(OUT_DIR, `${definition.slug}.jsonl`);
    fs.writeFileSync(file, jsonl, 'utf8');
    const rows = jsonl.trimEnd().split('\n').length;
    const duplicates = pairs.length - new Set(pairs.map((pair) => pair.question.toLowerCase())).size;
    console.log(
      `${definition.slug.padEnd(18)} rows=${rows} duplicates=${duplicates} bytes=${fs.statSync(file).size}`,
    );
    if (rows !== 500) throw new Error(`${definition.slug}: expected 500 rows, wrote ${rows}`);
  }
}

main();
