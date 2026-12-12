import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { finalizePairs, toDatasetJsonl } from './dataset';
import { buildBotAppHtml } from './bot-app';
import { CreateInput, Persona, QAPair, TARGET_DATASET_SIZE, modelIdFor } from './types';
import { curriculumWeeks } from './adaptive';
import { trainingConfigFor } from './training-config';

export interface PackPayload {
  input: CreateInput;
  persona: Persona;
  samples: QAPair[];
  extraPairs: QAPair[];
  knowledgeText?: string;
}

const TEMPLATE_DIR = path.join(process.cwd(), 'lib', 'templates');

function readTemplate(name: string): string {
  return fs.readFileSync(path.join(TEMPLATE_DIR, name), 'utf8');
}

function render(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key: string) => values[key] ?? match);
}

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'my-ai';
}

export function buildDataset(payload: PackPayload): QAPair[] {
  return finalizePairs(payload.persona, payload.samples, payload.extraPairs, TARGET_DATASET_SIZE);
}

function templateValues(payload: PackPayload): Record<string, string> {
  return {
    PERSONA_NAME: payload.persona.persona_name,
    MODEL_ID: modelIdFor(payload.input.baseModel),
    BASE_MODEL_LABEL: payload.input.baseModel,
  };
}

export function renderTrainPy(payload: PackPayload): string {
  const cfg = payload.persona.trainingConfig || trainingConfigFor(payload.input);
  let out = render(readTemplate('train.py'), templateValues(payload));
  // Apply smart config (template defaults are r=16/alpha=32/epochs=3/lr=2e-4/batch=4).
  out = out.replace(/r=16,/, `r=${cfg.lora.r},`);
  out = out.replace(/lora_alpha=32,/, `lora_alpha=${cfg.lora.alpha},`);
  out = out.replace(/lora_dropout=0.0,/, `lora_dropout=${cfg.lora.dropout},`);
  out = out.replace(/per_device_train_batch_size=4,/, `per_device_train_batch_size=${cfg.training.batchSize},`);
  out = out.replace(/gradient_accumulation_steps=4,/, `gradient_accumulation_steps=${cfg.training.gradientAccumulationSteps},`);
  out = out.replace(/num_train_epochs=3,/, `num_train_epochs=${cfg.training.epochs},`);
  out = out.replace(/learning_rate=2e-4,/, `learning_rate=${Number(cfg.training.learningRate)},`);
  out = out.replace(
    /# 4\. Train: 3 epochs, lr 2e-4, batch size 4 \(matches training-config\.yaml\)\./,
    `# 4. Train: ${cfg.training.epochs} epochs, lr ${cfg.training.learningRate}, batch size ${cfg.training.batchSize} (matches training-config.yaml).`,
  );
  out = out.replace(
    /# 2\. Attach a LoRA adapter: r=16, alpha=32 \(matches training-config\.yaml\)\./,
    `# 2. Attach a LoRA adapter: r=${cfg.lora.r}, alpha=${cfg.lora.alpha} (matches training-config.yaml).`,
  );
  return out;
}

export function buildTrainingConfig(payload: PackPayload): string {
  const cfg = payload.persona.trainingConfig || trainingConfigFor(payload.input);
  return [
    '# ForgeMyAI LoRA training config - consumed by train.py',
    `base_model: ${modelIdFor(payload.input.baseModel)}`,
    `base_model_label: ${payload.input.baseModel}`,
    `persona: ${JSON.stringify(payload.persona.persona_name)}`,
    `dataset: dataset.jsonl`,
    `dataset_size: ${TARGET_DATASET_SIZE}`,
    `job_difficulty: ${cfg.difficulty}`,
    `recommended_model: ${cfg.recommendedModel}`,
    `recommendation_reason: ${JSON.stringify(cfg.modelReason)}`,
    `coach_reason: ${JSON.stringify(cfg.reason)}`,
    '',
    'lora:',
    `  r: ${cfg.lora.r}`,
    `  alpha: ${cfg.lora.alpha}`,
    `  dropout: ${cfg.lora.dropout}`,
    '  target_modules: [q_proj, k_proj, v_proj, o_proj, gate_proj, up_proj, down_proj]',
    '',
    'training:',
    `  epochs: ${cfg.training.epochs}`,
    `  learning_rate: ${cfg.training.learningRate}`,
    `  batch_size: ${cfg.training.batchSize}`,
    `  gradient_accumulation_steps: ${cfg.training.gradientAccumulationSteps}`,
    '  max_seq_length: 2048',
    '  warmup_steps: 5',
    '  optimizer: adamw_8bit',
    '  lr_scheduler_type: linear',
    '  seed: 3407',
    '',
    'export:',
    '  merge_adapter: true',
    '  quantization: q4_k_m',
    '  gguf_filename: model.gguf',
    '',
  ].join('\n');
}

export function buildModelfile(payload: PackPayload): string {
  const calcRule = ' Calculator Tool: when you need arithmetic, output a line "CALC: <expression>" and the Bot App / Python runner will compute it exactly. Never calculate in your head for finance/math.';
  const safePrompt = (payload.persona.system_prompt + calcRule).replace(/"""/g, '" " "');
  return render(readTemplate('Modelfile.template'), { SYSTEM_PROMPT: safePrompt });
}

function buildInstallSh(): string {
  return `#!/usr/bin/env bash
# ForgeMyAI installer - builds your AI in Ollama and starts a chat.
set -e

cd "$(dirname "$0")"

# 1. Unzip the pack (skip if you already extracted it).
#    unzip ForgeMyAI-*.zip -d my-ai
#    cd my-ai

# 2. Ollama must be installed: https://ollama.com/download
if ! command -v ollama >/dev/null 2>&1; then
  echo "Ollama is not installed. Get it at https://ollama.com/download"
  exit 1
fi

if [ ! -f model.gguf ]; then
  echo "model.gguf is missing. Train your model in Colab first (see README.md), then put model.gguf here."
  exit 1
fi

# 3. Build the model from the Modelfile.
ollama create my-ai -f Modelfile

# 4. Chat with your AI.
# Calculator Tool: if the model outputs "CALC: <expression>", evaluate with: python -c "print(<expression>)"
ollama run my-ai
`;
}

function buildInstallBat(): string {
  return `@echo off
REM ForgeMyAI installer for Windows - builds your AI in Ollama and starts a chat.
cd /d "%~dp0"

REM 1. Unzip the pack first (right-click -> Extract All) if you have not already.

REM 2. Ollama must be installed: https://ollama.com/download
where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama is not installed. Get it at https://ollama.com/download
  pause
  exit /b 1
)

if not exist model.gguf (
  echo model.gguf is missing. Train your model in Colab first - see README.md.
  pause
  exit /b 1
)

REM 3. Build the model from the Modelfile.
ollama create my-ai -f Modelfile
if errorlevel 1 exit /b 1

REM 4. Chat with your AI.
ollama run my-ai
`;
}

function buildPackReadme(payload: PackPayload): string {
  const name = payload.persona.persona_name;
  return `# ${name} - your own AI

Built with **ForgeMyAI**. This pack contains everything you need to train and run your own small AI on your own computer.

## What is inside

| File | What it is |
| --- | --- |
| \`dataset.jsonl\` | 500 Q&A training pairs, written by the Coach in your persona's style. |
| \`curriculum.json\` | The lesson order (Easy -> Medium -> Hard) the dataset follows. |
| \`training-config.yaml\` | The LoRA settings (r=16, alpha=32, 3 epochs, lr 2e-4, batch size 4). |
| \`train.py\` | The Unsloth training script for **${payload.input.baseModel}**. |
| \`colab-notebook.ipynb\` | A one-click notebook: install, train, export GGUF, download. |
| \`Modelfile\` | Tells Ollama how to run your model (system prompt + temperature 0.7). |
| \`install.sh\` | macOS/Linux installer: builds the model and starts a chat. |
| \`install.bat\` | Windows installer: same thing. |
| \`README.md\` | This file. |

## Step 1 - Train in Colab (about 30 minutes)

1. Go to [colab.research.google.com](https://colab.research.google.com) and sign in.
2. Click **Runtime -> Change runtime type -> T4 GPU** (free).
3. Upload \`colab-notebook.ipynb\` (**File -> Upload notebook**).
4. Your dataset is already inside the notebook - no extra upload needed.
5. Click **Runtime -> Run all**. Wait for the last cell to download \`model.gguf\`.

> Prefer to do it by hand? \`!pip install unsloth\`, upload \`dataset.jsonl\` and \`train.py\`, then run \`!python train.py\`.

## Step 2 - Install the ZIP

1. Unzip this pack into a folder.
2. Put the \`model.gguf\` you downloaded from Colab in that same folder.
3. Install [Ollama](https://ollama.com/download) if you have not already.
4. Run the installer:
   - **macOS / Linux:** \`./install.sh\`
   - **Windows:** double-click \`install.bat\`

The installer runs \`ollama create my-ai -f Modelfile\` and then starts your AI.

## Step 3 - Chat

\`\`\`bash
ollama run my-ai
\`\`\`

Type a message, press Enter. That is it - your AI runs offline on your machine.

Want to rebuild it later? \`ollama create my-ai -f Modelfile\` again after changing the Modelfile.

## Troubleshooting

- **"Ollama is not installed"** - install it from https://ollama.com/download and reopen the terminal.
- **"model.gguf is missing"** - finish the Colab notebook and move the downloaded file next to \`Modelfile\`.
- **Training runs out of memory** - use the smaller base model, or make \`per_device_train_batch_size\` 2 in \`train.py\`.
- **Colab says no GPU** - Runtime -> Change runtime type -> T4 GPU, then reconnect.

## Calculator Tool (v7)

When the model outputs \`CALC: <expression>\`, the Bot App evaluates it with a real calculator (JS). For Python/Colab testing you can do the same with \`python -c "print(<expression>)"\`. The model should never calculate in its head for finance/math.

Made with ForgeMyAI. Your model, your machine, your rules.
`;
}

function splitLines(text: string): string[] {
  const lines = text.match(/[^\n]*\n|[^\n]+/g);
  return lines ?? [''];
}

export function buildNotebook(payload: PackPayload): string {
  const pairs = buildDataset(payload);
  const jsonl = toDatasetJsonl(pairs, payload.persona.system_prompt);
  const datasetB64 = Buffer.from(jsonl, 'utf8').toString('base64');
  const notebook = JSON.parse(readTemplate('colab-notebook.ipynb')) as {
    cells: { source: string | string[] }[];
  };

  const values = {
    ...templateValues(payload),
    DATASET_B64: datasetB64,
    TRAIN_CODE: renderTrainPy(payload),
  };

  for (const cell of notebook.cells) {
    const source = Array.isArray(cell.source) ? cell.source.join('') : cell.source;
    cell.source = splitLines(render(source, values));
  }

  return JSON.stringify(notebook, null, 2);
}

function buildCurriculumJson(payload: PackPayload, pairs: QAPair[]): string {
  const weeks = curriculumWeeks(payload.persona.curriculum, pairs);
  return JSON.stringify(weeks, null, 2) + '\n';
}

export async function buildZip(payload: PackPayload): Promise<Buffer> {
  const pairs = buildDataset(payload);
  const jsonl = toDatasetJsonl(pairs, payload.persona.system_prompt);
  const curriculum = buildCurriculumJson(payload, pairs);

  const zip = new JSZip();
  zip.file('bot-app.html', buildBotAppHtml(payload));
  zip.file('dataset.jsonl', jsonl);
  zip.file('curriculum.json', curriculum);
  zip.file('training-config.yaml', buildTrainingConfig(payload));
  zip.file('train.py', renderTrainPy(payload));
  zip.file('colab-notebook.ipynb', buildNotebook(payload));
  zip.file('Modelfile', buildModelfile(payload));
  zip.file('install.sh', buildInstallSh(), { unixPermissions: '755' });
  zip.file('install.bat', buildInstallBat());
  zip.file('README.md', buildPackReadme(payload));

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX' });
}

export function packFilename(payload: PackPayload): string {
  return `ForgeMyAI-${slugify(payload.persona.persona_name)}.zip`;
}
