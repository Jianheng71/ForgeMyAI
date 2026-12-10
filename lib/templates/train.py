# ForgeMyAI - LoRA fine-tuning with Unsloth
# Persona: {{PERSONA_NAME}}
# Base model: {{MODEL_ID}} ({{BASE_MODEL_LABEL}})
#
# HOW TO RUN (Google Colab, free T4 GPU):
#   1. Runtime -> Change runtime type -> T4 GPU
#   2. Run the notebook cells in order (or: !pip install -q unsloth && python train.py)
#
# This script is yours. Edit it freely.

import torch
from datasets import load_dataset
from trl import SFTTrainer, SFTConfig
from unsloth import FastLanguageModel

MODEL_NAME = "{{MODEL_ID}}"
MAX_SEQ_LENGTH = 2048
DATASET_FILE = "dataset.jsonl"

# 1. Load the Qwen3 base model in 4-bit (fits a free T4).
model, tokenizer = FastLanguageModel.from_pretrained(
    model_name=MODEL_NAME,
    max_seq_length=MAX_SEQ_LENGTH,
    dtype=None,  # auto: bf16 when supported, fp16 on T4
    load_in_4bit=True,
)

# 2. Attach a LoRA adapter: r=16, alpha=32 (matches training-config.yaml).
model = FastLanguageModel.get_peft_model(
    model,
    r=16,
    lora_alpha=32,
    lora_dropout=0.0,
    target_modules=[
        "q_proj", "k_proj", "v_proj", "o_proj",
        "gate_proj", "up_proj", "down_proj",
    ],
    use_gradient_checkpointing="unsloth",
    random_state=3407,
)

# 3. Load dataset.jsonl - each line is {"messages": [system, user, assistant]}.
dataset = load_dataset("json", data_files=DATASET_FILE, split="train")

def format_examples(examples):
    texts = []
    for messages in examples["messages"]:
        try:
            text = tokenizer.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=False, enable_thinking=False
            )
        except TypeError:
            # Older tokenizers/templates do not support enable_thinking.
            text = tokenizer.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=False
            )
        texts.append(text)
    return {"text": texts}

dataset = dataset.map(format_examples, batched=True)

# 4. Train: 3 epochs, lr 2e-4, batch size 4 (matches training-config.yaml).
trainer = SFTTrainer(
    model=model,
    tokenizer=tokenizer,
    train_dataset=dataset,
    args=SFTConfig(
        dataset_text_field="text",
        max_seq_length=MAX_SEQ_LENGTH,
        dataset_num_proc=2,
        packing=False,
        per_device_train_batch_size=4,
        gradient_accumulation_steps=4,
        warmup_steps=5,
        num_train_epochs=3,
        learning_rate=2e-4,
        fp16=not torch.cuda.is_bf16_supported(),
        bf16=torch.cuda.is_bf16_supported(),
        logging_steps=10,
        optim="adamw_8bit",
        weight_decay=0.01,
        lr_scheduler_type="linear",
        seed=3407,
        output_dir="outputs",
        report_to="none",
    ),
)

stats = trainer.train()
print(f"Training finished in {stats.metrics['train_runtime'] / 60:.1f} minutes")

# 5. Save the LoRA adapter.
model.save_pretrained("lora_model")
tokenizer.save_pretrained("lora_model")

# 6. Merge the adapter into the base weights.
model.save_pretrained_merged("merged_model", tokenizer, save_method="merged_16bit")

# 7. Export GGUF Q4_K_M for Ollama / llama.cpp.
#    The file lands in model_gguf/ as *.gguf - rename it model.gguf.
model.save_pretrained_gguf("model", tokenizer, quantization_method="q4_k_m")

# 8. Verify the export actually produced a GGUF - search all 3 locations,
#    print the size, and fail loudly if nothing usable is there.
import glob as _glob
import os as _os

_candidates = []
for _pattern in ("model/**/*.gguf", "model_gguf/**/*.gguf", "*.gguf"):
    for _path in sorted(_glob.glob(_pattern, recursive=True)):
        _size = _os.path.getsize(_path)
        print(f"found GGUF: {_path} ({_size / 1024 / 1024:.1f} MB)")
        if _size > 0:
            _candidates.append((_path, _size))

if not _candidates:
    raise RuntimeError(
        "No GGUF found in any of: model/**/*.gguf, model_gguf/**/*.gguf, *.gguf. "
        "The export did not run - check the training output above."
    )

_path, _size = max(_candidates, key=lambda item: item[1])
with open(_path, "rb") as _fh:
    if _fh.read(4) != b"GGUF":
        raise RuntimeError(f"{_path} is not a valid GGUF file (bad magic bytes).")
print(f"Ready: {_path} ({_size / 1024 / 1024:.0f} MB). Rename it model.gguf and keep it next to Modelfile.")
