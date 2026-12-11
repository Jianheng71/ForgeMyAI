# ForgeMyAI

**Replace Your Redundant Work With Your Own Local Bot App.** Every bot does ONE boring job for you. On your computer. Offline. Yours forever.

> Grok replaces redundant work on their cloud. ForgeMyAI replaces redundant work on your computer, with a bot app you own.

> **Honest note:** 1-epoch proof on M4: style shifts, Cantonese still imperfect. Full 3-epoch Colab run = better quality. See [TRAINING-TEST.md](./TRAINING-TEST.md) for BEFORE/AFTER.

Describe the redundant work you want to replace - e.g. answering bubble tea shop questions, writing cafe IG captions, summarizing meeting notes, coaching gym form. (Cantonese tutor is just one example.)
The **Coach** (a big cloud model) designs the worker persona, writes the system prompt and generates a 500-pair task dataset. The **Trainee** (a small open-source Qwen3 model) learns from that data with LoRA fine-tuning in Colab. You download a Bot App ZIP and run it offline.

This is **knowledge distillation**: the Teacher generates synthetic task data, the Student is fine-tuned on it.

## What redundant work can it replace?

- **Customer questions** (Shop Bot) — same price/menu/delivery questions, 24/7
- **Student questions** (Tutor Bot) — same explanations and practice feedback
- **Captions / emails** (Creator Bot) — same writing tasks in your style
- **Reports / notes** (Office Bot) — same summaries and weekly reports
- **Coaching** (Gym / Skill Bot) — same corrections and routines
- **Onboarding / FAQs** — same internal answers for new staff or users

## Live demo

- **App:** https://forgemyai.vercel.app
- **Gallery (ready-made models):** https://forgemyai.vercel.app/gallery
- **GitHub:** https://github.com/Jianheng71/ForgeMyAI
- **Training test (real run):** [TRAINING-TEST.md](./TRAINING-TEST.md)

> Replace `https://forgemyai.vercel.app` with your Vercel production domain if it differs.

## Screenshots

![Landing page](./docs/screenshots/landing.jpg)

![Create page](./docs/screenshots/create.jpg)

![Gallery page](./docs/screenshots/gallery.jpg)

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

No API key at all? The app still works: a built-in sample Coach generates the persona, 20 showcase
Q&As and fills the dataset to 500 rows. Add a key for any supported provider to get real generation.
Demo Mode uses hand-written sample data for preview. Real training needs a real provider key.

## BYOK - Any Provider, Any Model

Bring your own key for the Coach (the teacher model that writes your training data). Keys stay in
your browser (`localStorage`), are sent per-request only, never stored on the server, never logged.
The UI shows only the last 4 chars.

| Provider | Env var (server fallback) | Get a key | Default model (editable) |
|---|---|---|---|
| Gemini | `GEMINI_API_KEY` | https://aistudio.google.com/apikey | `gemini-3.5-flash` |
| OpenAI | `OPENAI_API_KEY` | https://platform.openai.com/api-keys | `gpt-4o-mini` |
| Claude | `ANTHROPIC_API_KEY` | https://console.anthropic.com/settings/keys | `claude-sonnet-4-20250514` |
| DeepSeek | `DEEPSEEK_API_KEY` | https://platform.deepseek.com/api_keys | `deepseek-chat` |
| OpenRouter | `OPENROUTER_API_KEY` | https://openrouter.ai/keys | `openai/gpt-4o-mini` (any model) |
| Custom (OpenAI-compatible) | — | your endpoint | you set base URL + model |

- Pick a provider on **Create**, paste a key, **Test Key**, then generate. You can switch provider without losing your prompt.
- Fallback order: **your key** (selected provider) → **server env key** for that provider → **Demo Mode**.
- No key at all? **Demo Mode** still works end to end - no login, no backend required.

If Gemini rejects your key (401/403) the app shows *"Your key is invalid. Check AI Studio or
remove key to use Demo Mode."* instead of crashing. **Remove Key** clears `localStorage` and drops
straight back to Demo Mode.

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

## Gallery

`/gallery` ships 5 ready-made models (no Gemini key, no generation wait), each with a 500-row checked-in dataset and instant ZIP download:

1. **CantoCoach** — Hong Kong Cantonese tutor who roasts you (Qwen3-0.6B)
2. **Interview Coach** — Coding interview coach, strict, gives hints (Qwen3-0.6B)
3. **Anime Storyteller** — Short anime stories with cliffhangers (Qwen3-0.6B)
4. **HK Food Guide** — Cha chaan teng / dai pai dong recommendations (Qwen3-0.6B)
5. **Gym Bro** — Motivational gym coach, funny (Qwen3-0.6B)

CantoCoach also includes a labeled live demo: it uses a real trained model only when a local Ollama model is connected; otherwise it shows a **Coach simulation** and labels it clearly.

## What this is NOT

- **Not a perfect tutor.** CantoCoach after 1 local epoch still produces imperfect Cantonese and sometimes off phrasing. The full 3-epoch Colab run is the supported quality bar.
- **Not a ChatGPT replacement.** This fine-tunes small Qwen3 models (0.6B / 1.7B / 4B) for specific personas. It does not run general reasoning workloads.
- **Not GPU training in the browser.** Training happens in Google Colab (free T4) via the shipped notebook. This app only builds the dataset and packages the files.

## Training test results

Real local proof run (Apple M4, MPS, PyTorch 2.15, 1 epoch, 450 train / 50 eval, Qwen3-0.6B + LoRA r=16):

- **Training time:** 12.61 minutes (756.7s)
- **Train loss:** 1.239
- **Merged model size:** 1.204 GB (fp16 safetensors); GGUF Q4_K_M actually produced at **378.3 MB** (396,704,608 bytes, verified to load in Ollama)
- **Result:** base model gave generic/wrong/degenerate answers; trained CantoCoach shifted to persona-style Cantonese coaching with concrete drills and roasts (see full BEFORE/AFTER in [TRAINING-TEST.md](./TRAINING-TEST.md)).

Colab notebook path (supported): 3 epochs on a free T4 GPU, ~20–30 min for Qwen3-0.6B, exports `model.gguf` for Ollama.

## Tech stack

- Next.js 15 (App Router) + TypeScript — Astryx requires React 19; Next 15 is the App Router release that supports it.
- Tailwind CSS v4
- [Astryx Design System](https://www.npmjs.com/package/@astryxdesign/core)
- Google Gemini API (`gemini-3.5-flash` by default, override with `GEMINI_MODEL`)
- JSZip for packaging

## API routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/generate` | POST | Persona + 20 samples, or `{mode:"batch"}` for 50 more |
| `/api/download` | POST | Builds and returns the ZIP pack |
| `/api/colab` | POST | Returns the notebook with the dataset embedded |
| `/api/chat` | POST | Coach role-plays the Trainee for the 5-message preview |
| `/api/gallery-download` | GET | Downloads a ready-made gallery ZIP (no Gemini) |
| `/api/gallery-chat` | POST | CantoCoach demo (real Ollama model if configured, else labeled simulation) |
| `/api/test-key` | POST | BYOK probe: verifies a user-supplied Gemini key with one tiny call |

There is no database and no auth. Packs live in the browser's `localStorage`.

## Deploy

Works on Vercel out of the box:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new)

Set `GEMINI_API_KEY` in the Vercel project environment variables. The API routes run on Node.js and
declare `maxDuration = 60` for the larger Gemini batches.

## Notes and limits

- No login, payments, or database - one browser at a time.
- No GPU training inside the app - the Colab notebook does the heavy lifting.
- Qwen3 models only: 0.6B, 1.7B, 4B.
- The chat preview is the Coach simulating the Trainee, not the trained model (unless a real local Ollama model is connected for the gallery demo).
- Gallery datasets are pre-generated and checked into `data/gallery/`.
