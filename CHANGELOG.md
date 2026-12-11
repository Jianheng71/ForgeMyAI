# Changelog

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
