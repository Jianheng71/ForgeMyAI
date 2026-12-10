# Training Test (CantoCoach / Qwen3-0.6B)

This document records a real training run for the ForgeMyAI gallery model **CantoCoach**.

## 1. Base model

- Base model: `Qwen/Qwen3-0.6B` (596M params)
- Persona/dataset: `CantoCoach` (`data/gallery/cantocoach.jsonl`, 500 rows, JSONL chat format)
- Adapter: LoRA `r=16`, `alpha=32`, `dropout=0`, target modules `q_proj,k_proj,v_proj,o_proj,gate_proj,up_proj,down_proj`
- Training setup: 1 epoch, lr `2e-4`, per-device batch 2, gradient accumulation 4 (effective batch 8), max seq length 512, seed 3407, 450 train / 50 eval rows

## 2. Training time / hardware

- Hardware: Apple M4 (24 GB RAM), macOS, PyTorch MPS (`torch 2.15.0`, MPS available).
- Real measured training time: **12.61 minutes** (756.7 seconds) for 1 epoch (57 optimizer steps, 450 training examples).
- Final train loss: **1.239** (epoch 1.0).
- Throughput observed: ~0.595 samples/s, ~0.075 steps/s on MPS.

**Colab notebook (supported user path):** the checked-in notebook defaults to **3 epochs / 500 rows** on a free Colab **T4 GPU**. The training cell prints the exact runtime (`Training finished in X minutes`). Expect roughly 20–30 minutes on a free T4 for the 0.6B model (actual time depends on Colab allocation).

## 3. Final model size

- Merged model (fp16 safetensors, local merge): **1.204 GB** (1,203,564,205 bytes).
- LoRA adapter saved separately during the run (`adapter/`).
- **GGUF produced (real, measured): `model.gguf` Q4_K_M = 396,704,608 bytes = 378.3 MB.** Built from the merged model above with llama.cpp (`convert_hf_to_gguf.py --outtype f16` → 1,198,182,240 bytes / 1,142.6 MB f16 → `llama-quantize Q4_K_M`). The file carries the `GGUF` magic bytes and loads and answers in Ollama (`ollama create` + a real reply, 165.8 tokens/s on M4).
- Not yet produced: a 3-epoch Colab T4 export. The Colab cell prints the exact final size when it runs (`Ready: ... -> model.gguf (XXX MB)`); expect roughly the same ~378 MB ballpark for the same 0.6B model, since size depends on the architecture and quant, not on epochs.

## 4. BEFORE vs AFTER (real)

The 5 prompts were fixed before training. BEFORE answers were captured from the base `Qwen/Qwen3-0.6B` model. AFTER answers were captured from the same model after LoRA fine-tuning on the CantoCoach dataset (1 epoch, real run).

### 1) "How do I say I am late for work in Cantonese?"

**BEFORE (base Qwen3-0.6B):**
> Ah, I see! In Cantonese, you can say *“I’m late for work”* with a bit of a smile and a bit of a jingle. It’s like saying, “I’m late, but I’m not late at all!” So, if you want to say you’re late, you can say:  
> 
> **“I’m late for work, but I’m not late at all!”**  
> 
> Let me know if you want to practice more! 😄

**AFTER (trained CantoCoach LoRA):**
> I am late for work, 唔該 (m4 gi6) for the verb, and then a smile, 唔該笑 (m4 gi6 si1). Say it once slowly, then once at street speed. If the other person replies in English, answer in Cantonese anyway. That is how the switch happens.

> **Known-wrong output (kept verbatim):** 唔該 is not the verb here. Correct is 我遲到 (ngo5 ci4 dou3) /返工遲到 (faan1 gung1 ci4 dou3). This is a real 1-epoch output, quoted unedited - the fixed phrase now lives in the dataset as its own Q&A pair.

**What changed:** base model gives generic English with no Cantonese phrase. The trained model attempts Cantonese+jytping and gives a street-practice instruction in the CantoCoach style (still imperfect after 1 epoch, but clearly shifted toward the persona).

### 2) "Teach me how to order milk tea like a local."

**BEFORE (base Qwen3-0.6B):**
> Ah, the milk tea! It's like a local's favorite drink, right? Let me show you how to order it with a bit of Cantonese flair.
> 
> **"Mai tea, ma tse!"**  
> *(Mai is the milk, tea is the drink.)*
> 
> If you're not sure, just say "ma tse" and I'll help you order it. Let me know if you need to add anything else! 😄

**AFTER (trained CantoCoach LoRA):**
> Milk tea, 咖米茶 (maa4 m4 caa1). Say it with a smile. Milk, tea, and a smile. The fix for the fix. Say it once slowly, then once at street speed. If you hesitated, repeat it out loud to a friend today.

> **Known-wrong output (kept verbatim):** 咖米茶 (maa4 m4 caa1) is invented Cantonese. Correct is 奶茶 (naai5 caa4). The dataset itself always uses 奶茶 (naai5 caa4) - this wrong string appears only in this 1-epoch output, never in training data.

**What changed:** base model invents fake Cantonese ("ma tse"). Trained model gives a Cantonese-form answer with jyutping and the "say it out loud / repeat it" coaching pattern from the dataset.

### 3) "I keep mixing up the six tones. What should I do?"

**BEFORE (base Qwen3-0.6B):**
> Ah, I see! It's like you're trying to play a musical instrument but mixing up the notes. Let's get this straight: the six tones are the six different sounds in Cantonese, right? They're like the six different languages in the world. So, if you're mixing them up, you're probably confusing the tones with the words.
> 
> Here's a simple way to help you: try saying "I am a teacher" and then say "I am a teacher" again. That should help you get the right tone. And remember, Cantonese is a language, not just a set of sounds. It's a whole lot more than just the six tones. So, keep practicing, and you'll get it right! 😄

**AFTER (trained CantoCoach LoRA):**
> Six tones: 落 (lo1) is the tone of a question, not a command. Say it once, record, listen once, and then fix exactly one sound. The fix is in the detail, not the general.

**What changed:** base model is vague and wrong ("say I am a teacher again"). Trained model gives a concrete tone example plus a drill ("record, listen once, fix exactly one sound"), matching the dataset's coaching style.

### 4) "How do I ask for the bill politely at a cha chaan teng?"

**BEFORE (base Qwen3-0.6B):**
> Ah, the Cantonese way! To ask for the bill politely at a cha chaan teng, you say:  
> **"Sai kai kai kai kai kai..."** (degenerate repetition)

**AFTER (trained CantoCoach LoRA):**
> Two ways: the classic one, which is the safest, and the one that actually counts. Say the phrase, then repeat it out loud once without getting a smile. The phrase is 買 (jau1) and the cost is a fixed number, not a percentage. Say it once, then fix the tone. That is how the switch happens.

> **Known-wrong output (kept verbatim):** 買 is not the verb for the bill (and jau1 is not its jyutping). Correct is 埋單 (maai4 daan1). The dataset now carries its own correct "ask for the bill" Q&A pair.

**What changed:** base model degenerates into nonsense repetition. Trained model stops degenerating and responds with structured coaching language; the Cantonese content is still imperfect after 1 epoch, showing the model needs the full 3-epoch Colab run for higher quality.

### 5) "Roast me for never practising Cantonese."

**BEFORE (base Qwen3-0.6B):**
> Ah, my dear learner, I see you're not practicing Cantonese! But I promise you, I'll make it up to you with a roast! Let me show you a phrase that's perfect for you:  
> 
> **"I'm not a Cantonese, but I'm a Chinese!"**  
> 
> And if you're ever in a rush, just say it with a smile and a little enthusiasm! 😄

**AFTER (trained CantoCoach LoRA):**
> You have been avoiding Cantonese for six months. Say it once, badly, and then a week later. The fix is simple: listen to a native, repeat it out loud, and then listen again. You have been avoiding the basics all along.

**What changed:** base model refuses the roast and gives a cheesy generic line. Trained model actually roasts ("avoiding Cantonese for six months", "avoiding the basics all along") and gives a concrete practice instruction, which matches the CantoCoach persona.

## 5. Exact 5-click Colab run (supported end-to-end path)

1. Open https://colab.research.google.com and click **Upload** (or File → Upload notebook). Upload the `colab-notebook.ipynb` from the CantoCoach ZIP.
2. Click **Runtime → Change runtime type → T4 GPU → Save**.
3. Click **Runtime → Run all** (or run cells top-to-bottom). Cell 0 confirms the GPU; Cell 1 installs Unsloth.
4. Wait for the training cell to print `Training finished in X minutes` (Qwen3-0.6B, 500 rows, 3 epochs, ~20–30 min on a free T4).
5. Run the last cell to locate/download `model.gguf` (it prints the file size and downloads it). Put `model.gguf` next to `Modelfile` and run `ollama create my-ai -f Modelfile`.

## 6. Notes / bugs fixed in the notebook

- Added `enable_thinking=False` when applying Qwen3 chat templates (with fallback for older tokenizers) so training matches the plain assistant replies in `dataset.jsonl`.
- Made GGUF discovery robust: searches all 3 locations (`model/**/*.gguf`, `model_gguf/**/*.gguf`, `*.gguf`), prints each candidate with its size, validates the `GGUF` magic bytes, rejects a file under 1 MB, and raises a `RuntimeError` naming all 3 locations if nothing is found. The same check now runs at the end of `train.py`.
- Kept dataset embedded as base64 in the notebook so no manual upload is needed.
- Kept install simple for Colab (`pip install -U unsloth`) and GPU check explicit (`nvidia-smi`).

## 7. Reproduce the local proof run

```bash
python3 -m venv .venv-train
.venv-train/bin/pip install torch transformers peft datasets trl accelerate
.venv-train/bin/python /tmp/train_cantocoach.py  # uses data/gallery/cantocoach.jsonl
```

(For the real user-facing flow, use the Colab notebook from the ZIP/Gallery; local MPS training is only a developer proof run.)

## 8. GGUF export proof (real file, real size)

The Colab T4 run was not executed for this document (no GPU session available here). The
**export step was run and proven locally** on the merged model from section 3:

```bash
# 1. fp16 GGUF from the merged HF model
python convert_hf_to_gguf.py /tmp/forgemyai-train/cantocoach/merged \
  --outfile cantocoach-f16.gguf --outtype f16
#    -> 1,198,182,240 bytes (1,142.6 MB), 310 tensors

# 2. Q4_K_M quant (the exact format users download)
./llama.cpp/build/bin/llama-quantize cantocoach-f16.gguf model.gguf Q4_K_M
#    -> model size 1137.00 MiB, quant size 372.65 MiB
#    -> 396,704,608 bytes = 378.3 MB, magic bytes b'GGUF'

# 3. It actually runs
ollama create forgemyai-cantocoach -f Modelfile   # FROM ./model.gguf
ollama run forgemyai-cantocoach "How do I order milk tea?"
#    -> answers in CantoCoach style, prompt eval 439 tok/s, eval 165.8 tok/s
```

**Produced: `model.gguf` = 378.3 MB (Q4_K_M, 396,704,608 bytes).**
The 3-epoch Colab T4 export was not run in this document (no GPU session available here);
when you run it on a free Colab T4, the notebook prints the measured size (`Ready: ... -> model.gguf (XXX MB)`).
