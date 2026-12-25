# Stall & Camp Tracker

A Windows desktop app to track expenses, income and kits for stalls and summer camps.
One tab per event, plus an Overview. Works offline; two laptops can sync through Firebase.

## Run and build

    npm install
    npm start        # run the app
    npm test         # tests
    npm run dist     # makes dist/StallCampTracker-Setup-<version>.exe

Copy the setup file to a laptop and double-click it. Windows may show "Windows protected your PC"
because the installer is unsigned: click "More info", then "Run anyway".

## Set up sync (once)

1. At <https://console.firebase.google.com>, create a project on the free Spark plan.
2. **Authentication**: enable Email/Password, then add a user for your family under Users.
3. **Firestore Database**: create it in production mode (not test mode).
4. **Firestore > Rules**: paste `firestore.rules`, put your login email(s) in the list, and publish.
   Do this in the Firebase console; do not commit real emails here.
5. **Project settings > Your apps > Web app**: copy the `firebaseConfig` block.
6. In the app on each laptop: **Settings**, paste the block, enter the email and password, **Sign in**.

If two laptops edit the same entry before syncing, the later edit wins.

## Data

Data is stored in `D:\expense-tracker-data\data.json`, or in `%APPDATA%\stall-camp-tracker` on a
laptop without a D: drive, with daily copies in `backups`. Settings shows the folder in use and lets you change it; the old files are left where they were.
Do not point two laptops at one shared folder; use Firebase sync for that.
Use **Settings > Save backup** to keep a copy on a pen drive.

## Never put real data in this repository

This repository is public. Never add, commit or upload:

- app data or backups (`data.json`, backup `.json` files)
- Excel or CSV exports, receipts or screenshots showing real entries
- names, phone numbers or email addresses of family or customers
- passwords, the `firebaseConfig` block or `sync-settings.json`
- your real security rules (keep the example emails in `firestore.rules`)

Run `git status` before every commit and check each file listed.
If something private is pushed, deleting it in a later commit is not enough, because it stays in the history.
