# Changelog

## v7.0.0 - Complex job engine (2026-12-12)

- Complex jobs decomposed into a 4-6 step chain (e.g. Finance: List Inputs -> Formula -> Calculate Each Part (CALC) -> Verify -> Final Answer). Chain shown on /result.
- CALC tool in Bot=App: model outputs `CALC: <expression>` and the app evaluates with a real calculator (JS); Modelfile/README/install include the rule. Finance/math demo answers show CALC steps + Verify.
- Complex job detection (finance/NPV/IRR/loan/tax/code/contract/formula): auto-picks r=32, alpha=64, epochs=4, lr=1e-4, recommends Qwen3-4B ("0.6B will fail, use 4B"). Simple stays r=8, Medium r=16.
- Quality Gate for complex datasets: >=100 step-by-step + >=50 Verify + >=50 CALC rows.
- Gallery: Finance NPV Bot (Qwen3-4B) and Loan Calculator Bot (Qwen3-4B), 500-row datasets, instant ZIP.

## v6.0.0 - Closed-loop training (2026-12-12)

- Closed the loop: Teach -> Train -> Test real model -> Reteach failures -> Retrain (repeat until 90%+).
- `/retrain` + `POST /api/retrain`: paste real test failures (Colab/Ollama), Coach maps failures to weak core abilities and generates 100 new Q&As only for those failures (method + reasoning + Good vs Bad + whyWrong), bumps version (v1.2), and offers a retrain ZIP.
- Smart training config by job difficulty: Simple (r=8,a16,epochs=2,lr=2e-4,batch=8, recommend 0.6B), Medium (r=16,a32,epochs=3,lr=2e-4,batch=4, recommend 1.7B), Hard (r=32,a64,epochs=4,lr=1e-4,batch=2, recommend 4B). Written to `training-config.yaml` and shown on /result.
- Dataset hardening: 20% Hard+Negative enforced (>=50 Hard + >=50 Negative per 500) with `whyWrong`/`wrongAnswer` fields; Quality Gate enforces minimums.
- /my-ais shows train status (Not Trained / Retaught vX / etc.) and Upload Test Results action; /result shows training config + Hard/Negative counts.

## v5.0.0 - Adaptive coaching (2026-12-12)

- Coach is now a 2-way adaptive teacher, not a one-way lecture: Diagnose -> Curriculum -> Socratic / Good vs Bad -> Practice + Reteach loop.
- Step 0 diagnosis: before the full 500 Q&As, the Coach generates 20 diagnostic questions (5 per Core Ability, Easy/Medium/Hard mix), scores strengths/weaknesses, and allocates Q&As by weakness (Weak 40%, Strong 10%).
- Curriculum order: dataset is ordered Easy -> Medium -> Hard, grouped by Core Ability. ZIP includes `curriculum.json` (`week1..weekN`).
- Socratic + Good vs Bad: ~30% of rows are Socratic ("What do you do FIRST?" / "What is the next step?") and 20 Good vs Bad contrast pairs are built per core ability. The dataset Quality Gate requires >= 20 Socratic + >= 20 Good vs Bad rows.
- Practice + feedback: `/result` adds **Test My Bot - 50 Tasks** (per-core-ability score) and **Reteach Weak Abilities** (generates 100 new Q&As only for weak abilities, merges, bumps version to v1.1, shows the score lift).
- Coach personality: "You are a patient, precise coach. You diagnose, you build curriculum, you ask Socratic questions, you show Good vs Bad, you reteach weak spots. You do NOT lecture randomly. You teach HOW TO FISH."
- Demo Mode simulates diagnosis/reteach deterministically; Real Mode keeps graceful fallback.

## v4.0.2 - PRO trust scoring instead of hard reject (2026-12-12)

- The PRO repo filter is now a 0-100 Trust Score, not a set of hard rejections: old finished books
  (jakevdp/PythonDataScienceHandbook, 100-Days-Of-ML-Code) and unlicensed learning repos
  (Asabeneh/30-Days-Of-Python) are kept when they score >= 50.
- Score: +30 stars > 50k, +20 forks/stars > 0.05, +15 updated in 12 months (bonus),
  +15 README > 2000 chars, +10 description + license (bonus), +10 known org,
  -50 exact blacklist (`morluto/rea` only), -30 star-farming phrase.
- Blacklist is an exact full-name match now - "react" is no longer hit by the "rea" substring.
- Ranking is by Trust Score (forks break ties), not stars alone.
- UI shows `Trust Score: N` per repo and a `Classic - Finished, still trusted` badge for repos with
  30k+ stars, 5k+ forks that have not been pushed in 12 months.
- Quality Gate still rejects any Q&A whose source is not in the trusted list.

## v4.0.1 - PRO repo trust filter (2026-12-11)

- PRO repo search now rejects star-farmed/spam repos before showing them: forks > 1000 or forks/stars > 0.05, pushed within 12 months, README > 2000 chars, description + license present, and no blacklisted name (`rea`, `follow`, `star`, `sub`, `free stars`).
- Trusted repos are ranked by stars × forks ratio instead of stars alone.
- UI reports `Filtered N spam repos, kept M trusted repos`; `/result` lists trusted repos with stars + forks and the filtered spam names.
- Quality Gate rejects any Q&A whose `source` is not in the trusted repo list (including filtered spam repos).
- README pointer files are followed (next.js root `readme.md` points to `packages/next/README.md`).

## v4.0.0 - PRO: GitHub High-Star Repo Training (2026-12-11)

- Add PRO mode on `/create`: Free stays Coach-knowledge only; PRO searches public GitHub repos with 1000+ stars, lets the user tick repos, and trains on real READMEs plus one example file per repo.
- Add `lib/github-repos.ts` (`findTopRepos`, keyword extraction) and `POST /api/github-repos`.
- Add `lib/github-fetch.ts`: README fetch from the default branch, then main, then master; 8000 chars per repo, 20000 total.
- Persona now carries `repoKnowledge: { repos, repoText }`. `/result` shows "Trained on: N repos, X chars of real repo docs + your knowledge".
- Coach prompt uses repo-only facts/code; every Q&A includes `source`. Quality Gate rejects answers that cite no selected repo or invent code tokens absent from the fetched repo text.
- Generated Bot App shows "Answer from: [repo]" when a sample answer comes from repo knowledge.
- Shop jobs honestly fall back: "No repos found, using Coach knowledge" (no crash, no fake repos).
- PRO is free to try during launch (waitlist, no payment).

## v3.2.1 (2026-12-11)

- Fix Demo Mode acceptance: each job now gets its own fishing method instead of one generic template.
  Shop has `Shop-Total` and `Shop-Price`; tutor has `Tutor-Fractions` and `Tutor-Explain`; creator has `Creator-Caption`.
- Demo Bot App now executes methods: order totals use `Base + Topping*count + Delivery`, fractions use
  LCM -> convert -> add -> simplify. Questions outside those methods return a labelled sample answer.
- Quality gate rejects the same method text across different core abilities and regenerates once.
- Chat preview in Demo Mode uses the same calculator.

## v2 (2026-12-11)

- Chat & Test: test your generated AI on the result page (10 messages) before downloading/training.
- Update AI: `/update` bumps an AI to a new version with an instruction. Modes: keep old + add ~100 new Q&As, or regenerate. Old version snapshots stay downloadable.
- Upload Your Knowledge: create flow accepts `.txt/.md` or pasted text (up to 8000 chars). Coach is instructed to use only that knowledge for facts; Demo Mode grounds preview Q&As in it.
- My AIs dashboard (`/my-ais`): local cards with Chat, Update, Duplicate, Share, Download ZIP, Delete, and search.
- v2 branding in header/README.

## v1

- Create: one prompt -> persona + 500 training Q&As + downloadable ZIP.
- BYOK multi-provider (Gemini/OpenAI/Claude/DeepSeek/OpenRouter/Custom).
- Generic prompt support (not limited to Cantonese).
- Demo Mode with hand-written preview samples (no key).
- Gallery, localStorage-only packs, no login.
