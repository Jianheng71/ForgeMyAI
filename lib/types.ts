export const BASE_MODELS = ['Qwen3-0.6B', 'Qwen3-1.7B', 'Qwen3-4B'] as const;
export type BaseModel = (typeof BASE_MODELS)[number];

export const LANGUAGES = ['Cantonese + English', 'English Only', 'Chinese'] as const;
export type Language = (typeof LANGUAGES)[number];

export const PERSONALITIES = ['Funny', 'Strict', 'Friendly', 'Professional'] as const;
export type Personality = (typeof PERSONALITIES)[number];

export interface CreateInput {
  idea: string;
  baseModel: BaseModel;
  language: Language;
  personality: Personality;
  /** Redundant-work job label (v2 reframe). */
  job?: string;
  /** How many times per day the user does this job. */
  timesPerDay?: number;
  /** Minutes per task. */
  minsPerTask?: number;
  /** v4 PRO: train on selected high-star GitHub repos. */
  pro?: boolean;
}

/** A public GitHub repo selected for PRO training. */
export interface RepoInfo {
  name: string;
  stars: number;
  description: string;
  html_url: string;
  readme_url: string;
  license: string;
  /** Default branch from GitHub search (used to fetch README). */
  defaultBranch?: string;
  /** Fork count from GitHub (used by the spam filter). */
  forks?: number;
  /** Last push date from GitHub (ISO string). */
  pushedAt?: string;
  /** PRO trust score 0-100 (computed during search). */
  trustScore?: number;
}

/** Repo docs actually pulled for this pack. */
export interface RepoKnowledge {
  repos: RepoInfo[];
  repoText: string;
  /** Repo names rejected as spam/untrusted during PRO search. */
  filteredRepos?: string[];
}

export interface QAPair {
  question: string;
  answer: string;
  /** Core ability this Q&A trains (e.g. "Calculate total"). */
  coreAbility?: string;
  /** Fishing method: steps the bot should follow for any question like this. */
  method?: string;
  /** Apply the method to this specific question. */
  reasoning?: string;
  /** Repo this answer is grounded in, e.g. "facebook/react". */
  source?: string;
}

export interface MethodCard {
  coreAbility: string;
  method: string;
}

export interface Persona {
  persona_name: string;
  system_prompt: string;
  personality_traits: string[];
  rules: string[];
  topics: string[];
  sample_qa: QAPair[];
  /** v4 PRO repo knowledge used to ground this persona. */
  repoKnowledge?: RepoKnowledge;
}

export interface PackVersionSnapshot {
  version: number;
  createdAt: string;
  persona: Persona;
  samples: QAPair[];
  extraPairs: QAPair[];
  note?: string;
}

export interface Pack {
  id: string;
  createdAt: string;
  updatedAt?: string;
  version?: number; // defaults to 1
  input: CreateInput;
  persona: Persona;
  /** The 20 editable showcase pairs. */
  samples: QAPair[];
  /** Extra pairs generated in the background. */
  extraPairs: QAPair[];
  targetCount: number;
  demoMode: boolean;
  notice?: string;
  /** Optional user knowledge uploaded at creation/update. */
  knowledgeText?: string;
  /** Version history (old snapshots) for download/changelog. */
  history?: PackVersionSnapshot[];
  changelog?: string[];
}

export const TARGET_DATASET_SIZE = 500;

export function modelIdFor(baseModel: BaseModel): string {
  switch (baseModel) {
    case 'Qwen3-0.6B':
      return 'Qwen/Qwen3-0.6B';
    case 'Qwen3-4B':
      return 'Qwen/Qwen3-4B';
    case 'Qwen3-1.7B':
    default:
      return 'Qwen/Qwen3-1.7B';
  }
}
