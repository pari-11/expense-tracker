# Rules for Claude in this repository

**This repository is public. Never leak real data.**

Never write, stage, commit, push or paste into a PR or issue:

- app data or backups (`data.json`, backup `.json` files, anything from `%APPDATA%\stall-camp-tracker` or `D:\expense-tracker-data` (or any folder picked in Settings))
- Excel or CSV exports, receipts, or screenshots showing real entries
- names, phone numbers or email addresses of the family or customers
- passwords, tokens, OAuth client secrets, the `firebaseConfig` block or `sync-settings.json`
- real Firebase security rules (`firestore.rules` keeps example emails only)

Before every commit:

1. Stage files by name. Do not use `git add -A` or `git add .`.
2. Read `git diff --cached` and check it against the list above.
3. If unsure whether something is private, do not commit it; ask first.

Tests use made-up data in temporary folders. Do not open or copy the real app data to build tests or examples.

If something private has already been pushed, say so at once. Deleting it in a new commit does not remove it from history.

## Project notes

Windows desktop app (Electron) for a family's stall and summer camp accounts. Used by non-developers.

- One tab per event (expenses, income, kits) plus a read-only Overview. Each event's data is separate.
- Local JSON file is the main copy; optional Firebase sync (`src/sync.js`, REST, no SDK).
- Spreadsheet import (`src/import.js`, `renderer/importmap.js`); exports to Excel, CSV and PDF. Left out for now by choice: Google Sheets.
- Sync uses Sign in with Google only (`src/google.js`); each laptop needs the config block, client ID and client secret in Settings.
- Open: sync between two laptops is not yet checked.
- **A push to `main` publishes a release** (`.github/workflows/release.yml`) and the family's installed apps update themselves. Push only when asked, after the change has been tried.
- The owner likes to agree on a change before it is built.
- Test: `npm test`; `node test/ui.js <screenshot folder>`. Build: `npm run dist` (close the app first).
