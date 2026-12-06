# AGENTS.md — Debt Tracker PWA

This file is read automatically by the agent working in this project folder. It is the standing contract for every modification. Follow it start to finish, in order. Do not skip a step. Do not report "done" until the live site is verified.

## How Albert uses this project
- Albert opens a conversation in this project folder and states ONE modification, in plain words — e.g. "I want to add a note field to a payment". That is the only input.
- Do not start a modification Albert did not ask for. Do not combine several unrelated changes in one run. One modification per run.
- When Albert wants something, he says so explicitly — act on what he says.

## Context
- Project: Debt Tracker PWA — standalone, local-first Progressive Web App. Plain HTML/CSS/JS only. No framework, no build step, no dependencies.
- Files in this folder: `index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icons/`, `tools/`. Work ONLY in this folder.
- The app starts EMPTY: no seed data, no sample data, no data file. Data lives in localStorage under key `debt-tracker-v1`.
- Canonical design reference: the Debt Tracker Space (Muse Space, slug `debt-tracker`). The PWA must look EXACTLY like it — same layout, colours, sizes, spacing and wording. Never change the look away from the Space unless the modification explicitly asks for a visual change.
- Live site: https://samor123.github.io/debt-tracker/ (GitHub Pages, repo `Samor123/debt-tracker`, branch `main`).
- There is NO Google Drive on this Windows machine. Albert transfers files manually. Work only on local files.

## The modification
1. READ FIRST. Read the full files to be changed before editing. Do not guess at the existing code.
2. IMPLEMENT PROFESSIONALLY, NOT PATCHY. Fix the root cause. Do not add a workaround, a hack, a special case, a temporary patch, or a second copy of the same logic. Follow the existing architecture and code style (same naming, same patterns). Do not introduce a framework, a dependency, or a build step. Do not leave TODOs, dead code, commented-out code, or debug output.
3. PRESERVE THE CONTRACT, unless the modification explicitly changes it:
   - App starts empty; no seed/sample data; no data file.
   - localStorage key stays `debt-tracker-v1`; data shape unchanged unless the modification requires it — and then update export, import and normalise together.
   - Export: auto-generated after every change; dated filename `debt-tracker-export-YYYY-MM-DD.json`; persistent download link; "Updated at HH:MM" line. No export button.
   - Import: reachable BOTH in the export area AND in the empty state, so a backup can be restored on a fresh/empty phone.
   - Service worker: keep offline support working. If any shell file (`index.html`, `styles.css`, `app.js`, `manifest.json`) changes, BUMP `CACHE_NAME` in `sw.js` (v2 → v3 → …) so the new UI loads immediately.
   - UI keeps matching the Space spec exactly (colours, sizes, wording; no header/title; navy gradient summary; ⋮ menus; warnings with exact wording; whole amounts; empty payment field; collapse only when >1 debt).
   - No console errors and no console warnings. No new dependencies.

## Verification — zero errors, zero warnings (do this BEFORE publishing)
Run every check and fix everything it reports. Do not leave any error or warning unaddressed.
1. `node --check app.js` — must pass.
2. All JSON files valid (`manifest.json`, and any backup JSON touched).
3. Serve the folder over HTTP and confirm the page loads with NO console errors and NO console warnings.
4. Exercise the changed flow end-to-end, plus every flow it touches (add/edit/delete debt, add/edit/delete payment, import, export, collapse) and confirm each works.
5. Confirm the app still starts empty and the behaviours above are intact.
6. If a check cannot be run here, say so explicitly. Do not claim it passed.
7. If a defect is found, fix it at the root cause and re-run ALL checks. If a defect cannot be fixed cleanly, STOP — report it exactly (what, where, why) and do NOT publish.

## Publishing — ONLY after verification passes with zero errors and zero warnings
If any error or warning remains, there is NO publish. Publishing happens only after verification passes.
1. If this local folder is a git checkout of `Samor123/debt-tracker` (branch `main`) with the GitHub remote set: commit the changed files with a short message describing the change, and push to `main`. Then confirm the push (e.g. `git log --oneline -3` and `git status` clean).
2. If this folder is NOT a git checkout (or the push is not possible here): do NOT invent a push. Give the exact handover list (see Report) so Albert can push the files himself.
3. Verify the LIVE site: GitHub Pages rebuilds after a push (it can take a minute or two). Fetch https://samor123.github.io/debt-tracker/ (and the changed `app.js`/`styles.css`/`sw.js`) and confirm they are the new versions (byte-identical to local, or the correct markers: no `app-header`, correct `CACHE_NAME`, etc.). If the live site still serves the old version, wait and re-fetch — do NOT report "published" until the live site serves the new files.
4. If the push or the live verification fails, STOP and report exactly what happened. Do not repeat a push whose outcome is unknown — check the branch state first.

## Report + handover (in Arabic, brief)
After publishing is fully verified, report to Albert in Arabic, briefly:
- What changed (file + what).
- Check results (each check: pass, with the command/result).
- The commit SHA (if pushed) and the live link: https://samor123.github.io/debt-tracker/
- Anything he should verify visually (desktop + mobile).
- If anything could NOT be verified (e.g. a real visual screenshot), say so plainly.
- EXACT handover list: each changed file name + new file or replacement (never a duplicate). If you pushed, say so and list the pushed files; if you did not push, list the files Albert needs to upload/push himself.
