# Hydro Studio Elite v6.2 — GitHub Pages release

## Update an existing GitHub Pages site

1. Before updating, open the existing app and export **both** backups: measurement database JSON (Backup JSON) and journal JSON (Photo & equipment journal → Export journal JSON). Keep these files on your device; never commit private records or photos to a public repository.
2. Extract this ZIP. Upload the **contents**, not the ZIP or an enclosing folder, to the same branch and publishing directory used by your current GitHub Pages site. Replace index.html, sw.js, manifest.webmanifest and the two icon files. Keep existing unrelated repository files. `.nojekyll` disables Jekyll processing and is optional for a plain static app.
3. Commit the files. In GitHub Settings → Pages, confirm the existing publishing branch/folder. There is no need to change your website address or create another repository. If your site uses a custom GitHub Actions workflow, retain it and publish these files in the workflow's output directory.
4. After Pages deploys, open the same website URL online. Close other tabs and installed app windows using the old release, then reopen to allow the updated service worker to activate. Check the daily log header for **v6.2**. Do not clear site data as an update method.
5. Confirm earlier records and journal entries are still present. If necessary, import the corresponding JSON backups using the daily log and journal controls. Test saving a harmless note before relying on storage.

## Troubleshooting Center

Open the Troubleshooting tab. Create a case with subject, symptom selections, location, onset, observations, optional photo and a snapshot of the recorded measurements. Save follow-up entries linked to the original case. Search by subject, date, symptoms or status. Case records are included in the journal JSON export. The workspace records evidence and user-entered findings; it does not calculate diagnoses or prescribe treatments.

## Android and desktop

Use the HTTPS Pages URL in Chrome or Edge. Where supported, install from the browser menu or the app's Install button. Initial access requires connectivity. After the service worker has installed and cached the app, it is designed to reopen offline. No native APK, cloud database, or cross-device synchronization is included. Data lives in browser storage for that origin; changing URL origin, browser profile, or device may require backup import. A change of path on the same origin can also affect service worker scope. Do not clear browsing/site data unless you have verified your backups.

## Release contents

- index.html — full updated app, all CSS and JavaScript included
- manifest.webmanifest — PWA manifest with relative paths
- sw.js — versioned offline shell cache
- icon-192.png / icon-512.png — installation icons
- .nojekyll — static-site marker
- README.md — instructions

Storage compatibility: daily records continue using `hydro-log-v6`; journals continue using IndexedDB `hydro-studio-journal-v1`, object store `entries`. The release does not change these identifiers or delete stored records. It protects unfinished troubleshooting forms against accidental date changes even when the form is hidden.
