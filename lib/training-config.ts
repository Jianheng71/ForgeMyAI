import { BaseModel, CreateInput, JobDifficulty, TrainingConfig } from './types';

/**
 * v6: Coach picks LoRA/training config by job difficulty.
 *
 * Simple (FAQ/Menu/Captions):  r=8,  alpha=16, epochs=2, lr=2e-4, batch=8  -> Qwen 0.6B
 * Medium (Tutor/Coaching/Reports): r=16, alpha=32, epochs=3, lr=2e-4, batch=4 -> Qwen 1.7B
 * Hard (Coding/Complex Reasoning): r=32, alpha=64, epochs=4, lr=1e-4, batch=2 -> Qwen 4B
 */

export function detectJobDifficulty(input: Pick<CreateInput, 'idea' | 'job'>): JobDifficulty {
  const t = `${input.job || ''} ${input.idea || ''}`.toLowerCase();
  if (/(finance|npv|irr|loan|tax|contract|code|coding|program|developer|react|python|javascript|typescript|sql|api|debug|algorithm|leetcode|complex reason|reasoning|math proof|engineer|amortiz|valuation|dcf|balance sheet)/.test(t) || /[=^]|[0-9]+\s*[\/*+\-]\s*[0-9]+/.test(t)) {
    return 'Hard';
  }
  if (/(tutor|teach|coach|report|summar|meeting|notes|training|gym|lesson|homework|dse|math|explain|feedback|review)/.test(t)) {
    return 'Medium';
  }
  if (/(faq|menu|price|caption|email|copy|shop|store|restaurant|cafe|hours|delivery|booking|customer question|support reply)/.test(t)) {
    return 'Simple';
  }
  // Default to Medium (safe middle): enough capacity without overfitting tiny jobs.
  return 'Medium';
}

export function recommendModel(difficulty: JobDifficulty): { model: BaseModel; reason: string } {
  switch (difficulty) {
    case 'Simple':
      return {
        model: 'Qwen3-0.6B',
        reason: 'Simple job (FAQ/menu/captions): 0.6B is fast and enough; 1.7B also works if you want more headroom.',
      };
    case 'Hard':
      return {
        model: 'Qwen3-4B',
        reason: 'Complex job (finance/code/contract/formula): 4B handles multi-step reasoning; 0.6B will fail, 1.7B is borderline.',
      };
    case 'Medium':
    default:
      return {
        model: 'Qwen3-1.7B',
        reason: 'Medium job (tutor/coaching/reports): 1.7B balances quality and speed; 0.6B would be too weak for reasoning, 4B is overkill.',
      };
  }
}

export function trainingConfigFor(input: Pick<CreateInput, 'idea' | 'job'>): TrainingConfig {
  const difficulty = detectJobDifficulty(input);
  const rec = recommendModel(difficulty);
  if (difficulty === 'Simple') {
    return {
      difficulty,
      reason: 'Your job is Simple (FAQ/menu/captions): small LoRA + 2 epochs learns the pattern fast without overfitting.',
      lora: { r: 8, alpha: 16, dropout: 0.0 },
      training: { epochs: 2, learningRate: '2e-4', batchSize: 8, gradientAccumulationSteps: 2 },
      recommendedModel: rec.model,
      modelReason: rec.reason,
    };
  }
  if (difficulty === 'Hard') {
    return {
      difficulty,
      reason: 'Your job is Complex/Hard (finance/code/contract/formula): larger LoRA + more epochs + lower LR so the model learns the full chain. 0.6B will fail, use 4B.',
      lora: { r: 32, alpha: 64, dropout: 0.0 },
      training: { epochs: 4, learningRate: '1e-4', batchSize: 2, gradientAccumulationSteps: 8 },
      recommendedModel: rec.model,
      modelReason: rec.reason,
    };
  }
  return {
    difficulty,
    reason: 'Your job is Medium (tutor/coaching/reports): balanced LoRA so the model learns reasoning without forgetting.',
    lora: { r: 16, alpha: 32, dropout: 0.0 },
    training: { epochs: 3, learningRate: '2e-4', batchSize: 4, gradientAccumulationSteps: 4 },
    recommendedModel: rec.model,
    modelReason: rec.reason,
  };
}

/** One-line summary for the /result page. */
export function trainingConfigSummary(cfg: TrainingConfig, selected: BaseModel): string {
  const modelNote = selected === cfg.recommendedModel
    ? `${selected} recommended.`
    : `${cfg.recommendedModel} recommended (you picked ${selected}).`;
  return `Coach picked: r=${cfg.lora.r}, ${cfg.training.epochs} epochs because your job is ${cfg.difficulty}. ${modelNote}`;
}
