import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { finalizePairs, toDatasetJsonl } from './dataset';
import { CreateInput, Persona, QAPair, TARGET_DATASET_SIZE, modelIdFor } from './types';

export interface PackPayload {
  input: CreateInput;
  persona: Persona;
  samples: QAPair[];
  extraPairs: QAPair[];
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

function escHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function buildBotAppHtml(payload: PackPayload): string {
  const name = payload.persona.persona_name;
  const job = payload.input.job || 'Replace a redundant job';
  const times = payload.input.timesPerDay || 0;
  const mins = payload.input.minsPerTask || 0;
  const hrs = ((times * mins * 7) / 60).toFixed(1);
  const samples = [...(payload.samples || []), ...(payload.extraPairs || [])].slice(0, 60);
  const tasks = samples.slice(0, 3).map((p, i) => ({ label: p.question.length > 42 ? p.question.slice(0, 42) + '…' : p.question, q: p.question, a: p.answer, method: p.method || '', coreAbility: p.coreAbility || '', i }));
  while (tasks.length < 3) {
    const fallback = ['Do the main task','Handle a common question','Give the standard answer'][tasks.length];
    tasks.push({ label: fallback, q: fallback, a: `I am ${name}. ${fallback} based on my training.`, method: 'FISHING METHOD: Step 1: Identify the request. Step 2: Look up the exact fact/rule. Step 3: Apply it to this case. Step 4: Give the precise answer.', coreAbility: 'Handle this job precisely', i: tasks.length });
  }
  const methodCards = [];
  const seen = new Set();
  for (const p of samples) {
    const m = (p.method || '').trim();
    const k = m.toLowerCase().slice(0, 80);
    if (m && !seen.has(k)) { seen.add(k); methodCards.push({ coreAbility: p.coreAbility || 'Core ability', method: m }); }
  }
  const data = JSON.stringify({ name, job, hrs, times, mins, system: payload.persona.system_prompt, samples, tasks, methodCards }).replace(/</g,'\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(name)} - Bot App</title>
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#fafafa;color:#111}
  .wrap{max-width:900px;margin:0 auto;padding:24px}
  .card{background:#fff;border:1px solid #e5e5e5;border-radius:14px;padding:20px;margin-bottom:16px}
  h1{margin:0 0 6px;font-size:28px} h2{margin:0 0 10px;font-size:18px}
  .muted{color:#555;font-size:14px}
  .pill{display:inline-block;background:#f2f2f2;border-radius:999px;padding:6px 10px;font-size:12px;margin:4px 6px 0 0}
  .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  button{border:1px solid #ddd;background:#fff;border-radius:10px;padding:10px 14px;cursor:pointer;font-size:14px}
  button.primary{background:#111;color:#fff;border-color:#111}
  button.big{padding:16px 18px;font-size:15px;font-weight:600;min-width:220px;text-align:left}
  .hidden{display:none}
  .chat{height:280px;overflow:auto;border:1px solid #eee;border-radius:10px;padding:12px;background:#fcfcfc;margin-bottom:10px}
  .msg{margin:8px 0;padding:10px 12px;border-radius:10px;max-width:85%}
  .me{background:#111;color:#fff;margin-left:auto}
  .bot{background:#f1f1f1}
  input[type=text]{flex:1;padding:12px;border:1px solid #ddd;border-radius:10px;font-size:14px}
  .answer{white-space:pre-wrap;background:#f7f7f7;border:1px solid #eee;border-radius:10px;padding:14px;margin-top:12px}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>${escHtml(name)}</h1>
    <div class="muted">ONE JOB: ${escHtml(job)} • LOCAL • PRECISE</div>
    <div class="muted" style="margin-top:4px">Saves ${escHtml(hrs)} hrs/week • On your computer • Offline</div>
    <div style="margin-top:10px">
      <span class="pill">Local bot app</span><span class="pill">Offline</span><span class="pill">Yours forever</span>
    </div>
  </div>

  <div class="card">
    <div class="row" style="margin-bottom:14px">
      <button id="tabChat" class="primary" onclick="showMode('chat')">Chat Mode</button>
      <button id="tabJob" onclick="showMode('job')">Do My Job Mode</button>
      <button id="tabMethod" onclick="showMode('method')">Method Cards</button>
      <button id="toggleMethod" onclick="toggleMethod()">Show Method: ON</button>
    </div>

    <div id="chatMode">
      <h2>Chat with ${escHtml(name)}</h2>
      <div class="muted" style="margin-bottom:10px">Local preview chat. This bot answers from your training tasks.</div>
      <div id="chat" class="chat"></div>
      <div class="row">
        <input id="msg" type="text" placeholder="Type a message..." onkeydown="if(event.key==='Enter') send()"/>
        <button class="primary" onclick="send()">Send</button>
      </div>
    </div>

    <div id="jobMode" class="hidden">
      <h2>Do My Job Mode</h2>
      <div class="muted" style="margin-bottom:12px">Click a repeatable task. The bot does it instantly.</div>
      <div class="row" id="taskButtons"></div>
      <div id="jobMethod" class="answer hidden" style="background:#eef7ff;border-color:#d6e8ff"></div>
      <div id="jobAnswer" class="answer hidden"></div>
      <div style="margin-top:10px"><button id="copyBtn" class="hidden" onclick="copyAnswer()">Copy answer</button></div>
    </div>

    <div id="methodMode" class="hidden">
      <h2>Fishing Method Cards</h2>
      <div class="muted" style="margin-bottom:12px">This bot learned reusable fishing methods (not just memorized answers).</div>
      <div id="methodCards"></div>
    </div>
  </div>

  <div class="card">
    <h2>How to use</h2>
    <div class="muted">This is your local bot app. Open this file anytime. For the full trained model, use the ZIP's README + Colab notebook to train and run with Ollama.</div>
    <div class="muted" style="margin-top:10px;font-weight:600">One Local AI. One Job. Precisely. No monthly subscription fee.</div>
  </div>
</div>
<script>
const DATA = ${data};
let showMethod = true;
function toggleMethod(){ showMethod=!showMethod; document.getElementById('toggleMethod').textContent = 'Show Method: ' + (showMethod?'ON':'OFF'); renderMethodCards(); }
function showMode(m){
  document.getElementById('chatMode').classList.toggle('hidden', m!=='chat');
  document.getElementById('jobMode').classList.toggle('hidden', m!=='job');
  document.getElementById('methodMode').classList.toggle('hidden', m!=='method');
  document.getElementById('tabChat').className = m==='chat'?'primary':'';
  document.getElementById('tabJob').className = m==='job'?'primary':'';
  document.getElementById('tabMethod').className = m==='method'?'primary':'';
}
function addMsg(text, who, method){
  const d=document.createElement('div'); d.className='msg '+who;
  if(who==='bot' && showMethod && method){
    const m=document.createElement('div'); m.style.fontSize='12px'; m.style.marginBottom='6px'; m.style.opacity='0.85'; m.textContent='Method: ' + method; d.appendChild(m);
  }
  const t=document.createElement('div'); t.textContent=text; d.appendChild(t);
  const c=document.getElementById('chat'); c.appendChild(d); c.scrollTop=c.scrollHeight;
}
function findAnswer(text){
  const t=text.toLowerCase();
  let best=null, score=0;
  for(const qa of DATA.samples){
    const q=(qa.question||'').toLowerCase();
    let s=0; for(const w of t.split(/\s+/).filter(x=>x.length>2)){ if(q.includes(w)) s++; }
    if(t && q.includes(t.slice(0,20))) s+=2;
    if(s>score){score=s; best=qa;}
  }
  if(best && score>0) return {answer: best.answer, method: best.method || ''};
  const fb = DATA.samples[0] || {answer: "I'm "+DATA.name+". I handle: "+DATA.job, method:''};
  return {answer: fb.answer, method: fb.method || ''};
}
function send(){
  const inp=document.getElementById('msg'); const text=inp.value.trim(); if(!text) return;
  inp.value=''; addMsg(text,'me');
  setTimeout(()=>{ const r=findAnswer(text); addMsg(r.answer,'bot', r.method); }, 200);
}
function renderTasks(){
  const wrap=document.getElementById('taskButtons');
  wrap.innerHTML='';
  DATA.tasks.forEach((t,idx)=>{
    const b=document.createElement('button'); b.className='big'; b.textContent=t.label;
    b.onclick=()=>{
      const ans=document.getElementById('jobAnswer'); ans.classList.remove('hidden'); ans.textContent=t.a;
      const m=document.getElementById('jobMethod');
      if(showMethod && t.method){ m.classList.remove('hidden'); m.textContent='Method: ' + t.method; } else { m.classList.add('hidden'); m.textContent=''; }
      document.getElementById('copyBtn').classList.remove('hidden'); window._lastAnswer=t.a;
    };
    wrap.appendChild(b);
  });
}
function renderMethodCards(){
  const wrap=document.getElementById('methodCards');
  const cards = (DATA.methodCards && DATA.methodCards.length ? DATA.methodCards : DATA.tasks.map(t=>({coreAbility:t.coreAbility||'Core ability', method:t.method||''})).filter(x=>x.method));
  wrap.innerHTML = '<div class="muted" style="margin-bottom:10px">This bot learned ' + cards.length + ' fishing method' + (cards.length===1?'':'s') + ':</div>' +
    cards.map((c,i)=>'<div class="answer" style="margin-top:8px"><strong>'+(i+1)+'. '+(c.coreAbility||'Core ability')+'</strong><div style="margin-top:6px" class="muted">'+c.method+'</div></div>').join('');
}
function copyAnswer(){ navigator.clipboard.writeText(window._lastAnswer||''); const b=document.getElementById('copyBtn'); b.textContent='Copied!'; setTimeout(()=>b.textContent='Copy answer',1200); }
addMsg("Hi. I'm "+DATA.name+". Tell me what you need and I'll do this job: "+DATA.job+".", 'bot');
renderTasks(); renderMethodCards();
</script>
</body>
</html>`;
}

export function renderTrainPy(payload: PackPayload): string {
  return render(readTemplate('train.py'), templateValues(payload));
}

export function buildTrainingConfig(payload: PackPayload): string {
  return [
    '# ForgeMyAI LoRA training config - consumed by train.py',
    `base_model: ${modelIdFor(payload.input.baseModel)}`,
    `base_model_label: ${payload.input.baseModel}`,
    `persona: ${JSON.stringify(payload.persona.persona_name)}`,
    `dataset: dataset.jsonl`,
    `dataset_size: ${TARGET_DATASET_SIZE}`,
    '',
    'lora:',
    '  r: 16',
    '  alpha: 32',
    '  dropout: 0.0',
    '  target_modules: [q_proj, k_proj, v_proj, o_proj, gate_proj, up_proj, down_proj]',
    '',
    'training:',
    '  epochs: 3',
    '  learning_rate: 2.0e-4',
    '  batch_size: 4',
    '  gradient_accumulation_steps: 4',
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
  const safePrompt = payload.persona.system_prompt.replace(/"""/g, '" " "');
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

export async function buildZip(payload: PackPayload): Promise<Buffer> {
  const pairs = buildDataset(payload);
  const jsonl = toDatasetJsonl(pairs, payload.persona.system_prompt);

  const zip = new JSZip();
  zip.file('bot-app.html', buildBotAppHtml(payload));
  zip.file('dataset.jsonl', jsonl);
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
