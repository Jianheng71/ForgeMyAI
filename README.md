# ForgeMyAI

**Build your own AI in 30 minutes. No code. Own it forever.**

Describe the AI you want ("Make me a Hong Kong Cantonese tutor, funny, roasts me when I'm lazy").
The **Coach** (a big cloud model) designs the persona, writes the system prompt and generates a
500-pair training dataset. The **Trainee** (a small open-source Qwen3 model) learns from that data
with LoRA fine-tuning in Colab. You download a ZIP with everything and run your own model offline.

This is **knowledge distillation**: the Teacher generates synthetic data, the Student is fine-tuned on it.

## How it works

| Role | Who | Where it runs | Ships to you? |
| --- | --- | --- | --- |
| **Coach** (teacher) | Google Gemini | Cloud API | Never |
| **Trainee** (student) | Qwen3-0.6B / 1.7B / 4B | Colab (free T4) via Unsloth LoRA | Yes - the ZIP |

## Quick start

```bash
npm install
cp .env.example .env   # add your GEMINI_API_KEY (optional - see Demo Mode)
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Demo Mode

No `GEMINI_API_KEY`? The app still works: a built-in sample Coach generates the persona, 20 showcase
Q&As and fills the dataset to 500 rows. Add a key from [aistudio.google.com](https://aistudio.google.com/apikey)
to `.env` and restart for real Gemini generation.

## The ZIP pack

Every download contains exactly this, with `dataset.jsonl` at 500 rows:

```
dataset.jsonl          500 chat-format Q&A pairs
training-config.yaml   LoRA r=16, alpha=32, 3 epochs, lr 2e-4, batch 4
train.py               Unsloth 4-bit LoRA script for your Qwen model
colab-notebook.ipynb   One-click Colab: install, train, export GGUF Q4_K_M, download
Modelfile              FROM ./model.gguf + SYSTEM prompt + temperature 0.7
install.sh             macOS/Linux: ollama create + run
install.bat            Windows installer
README.md              Beginner guide: train, install, chat
```

Training happens in Colab, not in this app. The notebook exports a GGUF Q4_K_M you can run with
[Ollama](https://ollama.com).

## Tech stack

- Next.js 15 (App Router) + TypeScript - note: the brief said Next 14, but Astryx requires React 19,
  and Next 15 is the App Router release that supports React 19. Everything else is unchanged.
- Tailwind CSS v4
- [Astryx Design System](https://www.npmjs.com/package/@astryxdesign/core) - Button, TextArea, TextInput,
  Selector, Card, Table, Dialog, Banner, Badge
- Google Gemini API (`gemini-2.0-flash` by default, override with `GEMINI_MODEL`)
- JSZip for packaging

## API routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/generate` | POST | Persona + 20 samples, or `{mode:"batch"}` for 50 more |
| `/api/download` | POST | Builds and returns the ZIP pack |
| `/api/colab` | POST | Returns the notebook with the dataset embedded |
| `/api/chat` | POST | Coach role-plays the Trainee for the 5-message preview |

There is no database and no auth. Packs live in the browser's `localStorage`.

## Deploy

Works on Vercel out of the box:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new)

Set `GEMINI_API_KEY` in the Vercel project environment variables. The API routes run on Node.js and
declare `maxDuration = 60` for the larger Gemini batches.

## Notes and limits (V1)

- No login, payments, or database - one browser at a time.
- No GPU training inside the app - the Colab notebook does the heavy lifting.
- Qwen3 models only: 0.6B, 1.7B, 4B.
- The chat preview is the Coach simulating the Trainee, not the trained model.
