# The Markdown copies' tool note in the page's own language

Asked for by quickvideocutter_com, 2026-12-29 (plan-judge there, `2026-12-29-scope-4`: "Plan a note per language in site-kit").

**Built 2026-12-30** in 3.16.0 (parts 1 to 4). Part 5, the three notes in quickvideocutter_com, is an Open item in that repo's `docs/PROGRESS.md`, done with its bump.

## What each site is

- quickvideocutter_com: a live video cutter in English, Spanish and Portuguese. Its Markdown copies of Spanish and Portuguese pages carry an English tool note, because `markdown.toolNote` in `site-kit.config.json` is one string. No stop recorded there against a kit bump.

## Build

1. `markdown.toolNote` takes a string, as now, or an object by language: `{ "en": "...", "es": "...", "pt": "..." }`. The page's `<html lang>` picks the note; a region falls back to its language (`pt-BR` to `pt`).
2. A page in a language the object doesn't have fails `site-kit markdown` with the page and the language named. It never falls back to another language in silence.
3. Tests: a string works as before; each language gets its own note; `pt-BR` finds `pt`; a missing language fails.
4. README, "Optional settings". A minor release.
5. In quickvideocutter_com: bump, and write the three notes in `site-kit.config.json`.

## What can go wrong

- A site that gives a string sees no change: the first test holds that.
- A new language is added to a site and the note is forgotten: the build fails and names it (2).
- `{url}` is left out of a translation: the note must hold `{url}` when any other one does, and the build says which doesn't.

## What it costs

No new check and no time a step: it is one lookup per page in a command that already runs.
