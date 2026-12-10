import fs from 'node:fs';
import path from 'node:path';
import { GALLERY_DEFINITIONS } from '../lib/gallery-dataset';

/**
 * Quality gate for the five checked-in gallery datasets.
 *
 * Checks per row:
 *   - parses as JSON and has system/user/assistant messages
 *   - non-empty assistant answer
 *   - answer at least 10 characters
 *   - no duplicate questions
 *   - right language: Cantonese-flavoured models must answer with Chinese
 *     characters; English-only models must answer in Latin script
 *
 * Usage: npx tsx scripts/check-data-quality.ts
 * Exits non-zero if any model fails, so it can gate CI.
 */

const DIR = path.join(process.cwd(), 'data', 'gallery');
const CJK = /[一-鿿]/;
const LATIN = /[A-Za-z]{3,}/;

/** Models whose system prompt commits to teaching Chinese/Cantonese. */
const REQUIRES_CJK = new Set(['cantocoach', 'hk-food-guide']);
/** Models that must answer in English (no stray CJK-only rows expected). */
const REQUIRES_LATIN = new Set(['anime-storyteller', 'gym-bro', 'interview-coach']);

interface Problem {
  row: number;
  kind: string;
  detail: string;
}

function check(slug: string): { rows: number; problems: Problem[] } {
  const file = path.join(DIR, `${slug}.jsonl`);
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  const problems: Problem[] = [];
  const seenQuestions = new Set<string>();

  lines.forEach((line, index) => {
    const row = index + 1;
    let parsed: { messages?: { role: string; content: string }[] };
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      problems.push({ row, kind: 'parse', detail: String(error) });
      return;
    }

    const messages = parsed.messages ?? [];
    const system = messages.find((m) => m.role === 'system')?.content ?? '';
    const user = messages.find((m) => m.role === 'user')?.content ?? '';
    const assistant = [...messages].reverse().find((m) => m.role === 'assistant')?.content ?? '';

    if (!system.trim()) problems.push({ row, kind: 'missing-system', detail: '' });
    if (!user.trim()) problems.push({ row, kind: 'empty-question', detail: '' });
    if (!assistant.trim()) {
      problems.push({ row, kind: 'empty-answer', detail: '' });
      return;
    }
    if (assistant.trim().length < 10) {
      problems.push({ row, kind: 'short-answer', detail: `${assistant.trim().length} chars` });
    }

    const key = user.trim().toLowerCase();
    if (seenQuestions.has(key)) {
      problems.push({ row, kind: 'duplicate-question', detail: user.trim().slice(0, 60) });
    }
    seenQuestions.add(key);

    const hasCjk = CJK.test(assistant);
    const hasLatin = LATIN.test(assistant);
    if (REQUIRES_CJK.has(slug) && !hasCjk) {
      problems.push({ row, kind: 'wrong-language', detail: 'expected Chinese characters' });
    }
    if (REQUIRES_LATIN.has(slug) && !hasLatin) {
      problems.push({ row, kind: 'wrong-language', detail: 'expected English answer' });
    }
    if (REQUIRES_CJK.has(slug) && !hasLatin) {
      problems.push({ row, kind: 'wrong-language', detail: 'expected Cantonese + English mix' });
    }
  });

  return { rows: lines.length, problems };
}

function main() {
  let failed = false;
  const summary: { slug: string; rows: number; problems: Problem[] }[] = [];

  for (const definition of GALLERY_DEFINITIONS) {
    const result = check(definition.slug);
    summary.push({ slug: definition.slug, ...result });
    if (result.rows !== 500) failed = true;
    if (result.problems.length > 0) failed = true;
  }

  for (const entry of summary) {
    const status = entry.rows === 500 && entry.problems.length === 0 ? 'PASS' : 'FAIL';
    console.log(`${status}  ${entry.slug.padEnd(18)} rows=${entry.rows} problems=${entry.problems.length}`);
    const byKind = new Map<string, Problem[]>();
    for (const problem of entry.problems) {
      const list = byKind.get(problem.kind) ?? [];
      list.push(problem);
      byKind.set(problem.kind, list);
    }
    for (const [kind, list] of byKind) {
      console.log(`      ${kind}: ${list.length}`);
      for (const problem of list.slice(0, 3)) {
        console.log(`        row ${problem.row} ${problem.detail}`);
      }
      if (list.length > 3) console.log(`        ... and ${list.length - 3} more`);
    }
  }

  if (failed) {
    console.error('\nData quality check FAILED.');
    process.exit(1);
  }
  console.log('\nAll 5 datasets pass: 500 rows each, no empty/duplicate/short/wrong-language rows.');
}

main();
