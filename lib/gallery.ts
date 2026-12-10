import fs from 'node:fs';
import path from 'node:path';
import { findGalleryDefinition, GALLERY_DEFINITIONS } from './gallery-dataset';
import type { PackPayload } from './packager';
import { Persona, QAPair } from './types';

/**
 * Server-side loader for the checked-in gallery datasets.
 * The gallery never calls Gemini: every ZIP is built from data/gallery/*.jsonl.
 */

const DATASET_DIR = path.join(process.cwd(), 'data', 'gallery');

interface LoadedDataset {
  systemPrompt: string;
  pairs: QAPair[];
}

const cache = new Map<string, LoadedDataset>();

export function loadGalleryDataset(slug: string): LoadedDataset {
  const cached = cache.get(slug);
  if (cached) return cached;

  const definition = findGalleryDefinition(slug);
  if (!definition) throw new Error(`Unknown gallery model: ${slug}`);

  const file = path.join(DATASET_DIR, `${slug}.jsonl`);
  const raw = fs.readFileSync(file, 'utf8');
  const pairs: QAPair[] = [];
  let systemPrompt = definition.systemPrompt;

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const row = JSON.parse(trimmed) as {
      messages?: { role: string; content: string }[];
    };
    const messages = row.messages ?? [];
    const system = messages.find((message) => message.role === 'system');
    const user = messages.find((message) => message.role === 'user');
    const assistant = messages.find((message) => message.role === 'assistant');
    if (system?.content) systemPrompt = system.content;
    if (user?.content && assistant?.content) {
      pairs.push({ question: user.content, answer: assistant.content });
    }
  }

  if (pairs.length !== 500) {
    throw new Error(`${slug}: expected 500 pairs in dataset, found ${pairs.length}`);
  }

  const dataset = { systemPrompt, pairs };
  cache.set(slug, dataset);
  return dataset;
}

export function galleryPersona(slug: string): Persona {
  const definition = findGalleryDefinition(slug);
  const dataset = loadGalleryDataset(slug);
  if (!definition) throw new Error(`Unknown gallery model: ${slug}`);

  return {
    persona_name: definition.name,
    system_prompt: dataset.systemPrompt,
    personality_traits: definition.traits,
    rules: definition.rules,
    topics: definition.topics.map((topic) => topic.name),
    sample_qa: dataset.pairs.slice(0, 20),
  };
}

export function galleryPayload(slug: string): PackPayload {
  const definition = findGalleryDefinition(slug);
  if (!definition) throw new Error(`Unknown gallery model: ${slug}`);

  const dataset = loadGalleryDataset(slug);
  return {
    input: {
      idea: definition.description,
      baseModel: definition.baseModel,
      language: 'English Only',
      personality: 'Funny',
    },
    persona: galleryPersona(slug),
    samples: dataset.pairs.slice(0, 20),
    extraPairs: dataset.pairs.slice(20),
  };
}

export interface GalleryCard {
  slug: string;
  name: string;
  emoji: string;
  tagline: string;
  description: string;
  baseModel: string;
  traits: string[];
  topics: string[];
  examples: { user: string; ai: string }[];
  pairCount: number;
}

export function galleryCards(): GalleryCard[] {
  return GALLERY_DEFINITIONS.map((definition) => ({
    slug: definition.slug,
    name: definition.name,
    emoji: definition.emoji,
    tagline: definition.tagline,
    description: definition.description,
    baseModel: definition.baseModel,
    traits: definition.traits,
    topics: definition.topics.map((topic) => topic.name),
    examples: definition.examples,
    pairCount: loadGalleryDataset(definition.slug).pairs.length,
  }));
}
