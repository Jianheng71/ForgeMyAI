# Data Quality Report

Scanned all five checked-in gallery datasets with `scripts/check-data-quality.ts`.
Run it yourself:

```bash
npx tsx scripts/check-data-quality.ts
```

It checks every row for: JSON parse errors, missing system/user/assistant messages,
empty answers, answers under 10 characters, duplicate questions, and wrong language
(Chinese required for the Cantonese-flavoured models, English required for the rest).
It exits non-zero if any model fails, so it can gate CI.

**Result: all 5 datasets PASS — 500 rows each, 0 problems.**

| Model | Rows | Empty | Dup Q&As | <10 chars | Wrong language | Rows fixed |
|---|---|---|---|---|---|---|
| cantocoach | 500 | 0 | 0 | 0 | **110 → 0** | 110 answers + 2 new Q&As |
| hk-food-guide | 500 | 0 | 0 | 0 | **318 → 0** | 318 answers |
| interview-coach | 500 | 0 | 0 | 0 | 0 | 0 (already clean) |
| anime-storyteller | 500 | 0 | 0 | 0 | 0 | 0 (already clean) |
| gym-bro | 500 | 0 | 0 | 0 | 0 | 0 (already clean) |

## cantocoach — 110 rows fixed

The model's system prompt commits to teaching "Cantonese characters, jyutping
romanization and English explanations", but 110 answers contained no Chinese at all:

- **104 rows** came from four question templates (`How do I use …`, `What should I
  actually say about …`, `How do I know I have mastered …`, `What is the one detail
  about …`) whose answers never repeated the item label — and the label is where the
  Chinese lives. Fixed in `lib/gallery-dataset.ts` so every one of those answers now
  starts with the label (e.g. `蝦餃 (haa1 gaau2)`).
- **6 seed rows** were pure-English essays. Rewritten to carry a real phrase:
  - *Why do Cantonese speakers sound angry to me?* → `你做咩呀 (nei5 zou6 me5 aa3)`
  - *Is Mandarin going to ruin my Cantonese?* → `廣東話 (gwong2 dung1 waa2)` / `普通話 (pou2 tung1 waa2)`
  - *How do I practice listening outside Hong Kong?* → `聽 (teng1)`
  - *What is the biggest beginner mistake?* → `講 (gong2)`
  - *What is a good first Cantonese show?* → `字幕 (zi6 mak6)`
  - *How long until I can hold a conversation?* → `傾偈 (king1 gai2)`

### The three "known wrong entries" from the bug report

All three were searched across `data/gallery/*.jsonl`: **none of them exist in any
dataset.** They exist only as verbatim 1-epoch model outputs quoted in
`TRAINING-TEST.md`, which is the honest BEFORE/AFTER proof — those quotes were left
unedited and annotated with the correct forms instead:

| Reported wrong entry | Where it actually is | Correct form | Now in the dataset? |
|---|---|---|---|
| Milk tea = `咖米茶 (maa4 m4 caa4)` | `TRAINING-TEST.md` line 56 (model output) | `奶茶 (naai5 caa4)` | Yes — **21 rows** already use `奶茶 (naai5 caa4)`; `咖米茶` appears in 0 dataset rows |
| "I am late" using `唔該` as the verb | `TRAINING-TEST.md` line 41 (model output) | `我遲到 (ngo5 ci4 dou3)` | **Added** as a new Q&A pair |
| "Ask for the bill" = `買 (jau1)` | `TRAINING-TEST.md` line 79 (model output) | `埋單 (maai4 daan1)` | **Added** as a new Q&A pair |

The two missing pairs were added as seeds, so the correct phrases are now in the
training data (still 500 rows: the generator caps at 500).

## hk-food-guide — 318 rows fixed

- **296 rows**: the answer never named the dish, so the Chinese in the question
  (`西多士`, `菠蘿油`, `避風塘炒蟹` …) never appeared in the answer. All ten question
  templates now include `${item.label}` in the answer.
- **2 rows**: two "yum cha etiquette" items were labelled in English only. Renamed to
  `叩指禮 (kau3 zi2 lai5, finger-tapping thanks)` and `洗碗筷 (sai2 wun2 faai3, rinsing the bowls)`.
- **4 seed rows** with no Chinese: added `大牌檔 (daai6 paai4 dong2)`, `塑膠凳 (sou3 gaau3 deng2)`,
  `飲茶 (jam2 caa4)` and `打卡 (daa2 kaa1)`.

## interview-coach / anime-storyteller / gym-bro — 0 rows fixed

These are English-only personas. No empty answers, no duplicates, no answers under
10 characters, no language violations. Diffs are byte-identical to the previous
commit.

## Other checks

- **Duplicate questions:** 0 across all 5 datasets (2,500 rows total).
- **Empty answers:** 0.
- **Answers under 10 characters:** 0.
- **Row counts:** exactly 500 each, enforced by `buildGalleryPairs()` (it throws if
  the count is off) and by `scripts/build-gallery.ts`.
- **Known-wrong strings** (`咖米茶`, `maa4 m4 caa1`) appear in **0** dataset rows.
