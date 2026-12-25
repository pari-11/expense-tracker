# Rules for Claude in this repository

**This repository is public. Never leak real data.**

Never write, stage, commit, push or paste into a PR or issue:

- app data or backups (`data.json`, backup `.json` files, anything from `%APPDATA%\stall-camp-tracker`)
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
