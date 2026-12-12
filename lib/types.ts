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

/** Curriculum difficulty tier for one core ability. */
export type Difficulty = 'Easy' | 'Medium' | 'Hard';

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
  /** v5: Easy / Medium / Hard tier of the core ability. */
  difficulty?: Difficulty;
  /** v5: this row asks for the first step and ends with "What is the next step?". */
  socratic?: boolean;
  /** v5: this row shows a good answer next to a bad answer. */
  goodVsBad?: boolean;
  /** v5: written by the reteach pass (kept when the dataset is trimmed). */
  retaught?: boolean;
  /** v6: intentionally hard/edge-case row. */
  hard?: boolean;
  /** v6: a negative/wrong-answer teaching row. */
  negative?: boolean;
  /** v6: the wrong answer (for negative rows). */
  wrongAnswer?: string;
  /** v6: why the wrong answer is wrong (for negative rows). */
  whyWrong?: string;
}

/** One score from the step-0 diagnosis (0-100 plus the raw x/5 count). */
export interface DiagnosisScore {
  coreAbility: string;
  score: number;
  correct: number;
  total: number;
}

/** Step 0: how strong the user is at each core ability, and where the Q&As go. */
export interface Diagnosis {
  scores: DiagnosisScore[];
  allocation: { coreAbility: string; qnaCount: number }[];
  summary: string;
  allocationSummary: string;
  /** 20 diagnostic questions (5 per core ability, Easy/Medium/Hard mix). */
  questions: string[];
  source: 'demo' | 'coach';
}

export interface CurriculumLesson {
  lesson: number;
  coreAbility: string;
  shortName: string;
  difficulty: Difficulty;
  qnaCount: number;
}

/** Ordered teaching plan: Easy -> Medium -> Hard, grouped by core ability. */
export interface Curriculum {
  lessons: CurriculumLesson[];
}

/** One good/bad contrast pair used to show what a wrong answer looks like. */
export interface GoodVsBad {
  coreAbility: string;
  question: string;
  goodAnswer: string;
  badAnswer: string;
  whyBad: string;
}

export interface EvalScore {
  coreAbility: string;
  score: number;
  correct: number;
  total: number;
  weak: boolean;
}

/** Result of "Test My Bot - 50 Tasks". */
export interface EvalResult {
  overall: number;
  tasks: number;
  scores: EvalScore[];
  retaught: boolean;
  summary: string;
}

/** How hard the user's job is (drives LoRA config + model recommendation). */
export type JobDifficulty = 'Simple' | 'Medium' | 'Hard';

/** Coach-picked LoRA/training config (also written to training-config.yaml). */
export interface TrainingConfig {
  difficulty: JobDifficulty;
  reason: string;
  lora: { r: number; alpha: number; dropout: number };
  training: { epochs: number; learningRate: string; batchSize: number; gradientAccumulationSteps: number };
  recommendedModel: BaseModel;
  modelReason: string;
}

/** A wrong-answer teaching row: show the mistake, why it's wrong, and the correct answer. */
export interface NegativeExample {
  coreAbility: string;
  question: string;
  wrongAnswer: string;
  whyWrong: string;
  correctAnswer: string;
}

/** User-reported failure from a real trained-model test (Colab/Ollama). */
export interface FailureReport {
  question: string;
  wrongAnswer?: string;
  coreAbility?: string;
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
  /** v5 step 0: strengths/weaknesses per core ability + Q&A allocation. */
  diagnosis?: Diagnosis;
  /** v5: ordered Easy -> Hard teaching plan. */
  curriculum?: Curriculum;
  /** v5: 20 good-vs-bad contrast pairs per core ability. */
  goodVsBad?: GoodVsBad[];
  /** v5: "Adaptive, Socratic, Patient". */
  coachStyle?: string;
  /** v6: Coach-picked training config for this job. */
  trainingConfig?: TrainingConfig;
  /** v6: negative/wrong-answer teaching rows. */
  negativeExamples?: NegativeExample[];
  /** v7: for complex jobs, the step chain the Coach decomposed. */
  complexChain?: string[];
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
  /** v5: last "Test My Bot - 50 Tasks" result. */
  evalResult?: EvalResult;
  /** v5: a reteach pass has been merged into this pack. */
  retaught?: boolean;
  /** v6: real-model training/test status label shown on /my-ais. */
  trainStatus?: 'Not Trained' | 'Trained v1' | `Tested ${number}%` | `Retaught v${string}` | `Retrained v${string} - ${number}%` | string;
  /** v6: last real-model test score reported by the user. */
  realTestScore?: number;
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
