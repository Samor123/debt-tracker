# Debt Tracker — PWA

A small, self-contained Progressive Web App that tracks money **you owe**
to other people, payment by payment. It runs entirely on your device:
no account and no server. The only network requests are Google's
Identity Services library and, when you turn it on, the optional Google
Drive backup described below.

The app starts **empty**. There is no seed data and no sample data.
You add your own debts in the app.

## What it does

- Add a debt: person, principal amount, currency, start date, optional
  due date, optional note.
- Add a payment to a debt: amount (the field starts empty), date,
  optional note.
- Per debt it shows: principal, amount paid, remaining balance, progress
  (percent + bar), start date, due date, note.
- Totals: total remaining per currency (red) and total paid per currency
  (green).
- Due/overdue badges, and a "Settled" state when a debt is fully paid.
- Edit and delete debts and payments from a ⋮ menu on each card and
  each payment row. A strong, centred, coloured confirmation warning
  appears before **every** edit and delete.
- Cards collapse when there is more than one debt (tap the header);
  a single debt stays expanded.
- Each debt card is coloured entirely with its own light colour
  (suggested automatically and changeable in the debt form); the card's
  Record payment button, progress bar and Show payments border use the
  matching deeper shade of the same colour.
- Backup: from the ⋮ menu in the top-right corner of the summary card,
  download a dated JSON backup (`debt-tracker-export-YYYY-MM-DD.json`,
  generated when you tap it so it always includes the latest change)
  or restore a backup file. If the app already holds debts, restoring
  first asks you to confirm: the warning summarises the backup and is
  clear that it will replace what is currently in the app. The menu shows an "Updated at" time.
  The download is a real file download (Blob + `<a download>`).
- Optional Google Drive backup: sign in from the same ⋮ menu. After
  every change the app uploads a dated JSON copy
  (`debt-tracker-backup-YYYY-MM-DD-HHMM.json`) to a folder named
  "Debt Tracker" in your own Drive, keeps the ten newest backups, and
  deletes older ones it created. It asks only for the `drive.file` scope,
  so it can see only files it creates itself. The app works fully without
  signing in, and uploading never blocks local use. Google's access token
  lasts about an hour; after it expires, sign in again to resume
  automatic Drive backups.
- Works offline once installed (service worker caches the app shell).

## File layout

```
index.html      App shell (totals, debt list).
styles.css      Navy theme.
app.js          All logic: state, rendering, forms, menus, export/import,
                optional Google Drive backup.
manifest.json   PWA manifest (name, icons, theme colour, display).
sw.js           Service worker: caches the app shell for offline use.
icons/          App icons (icon-192.png, icon-512.png).
tools/          make-icons.py — regenerates the icons (needs Pillow).
```

There is no build step and no framework. The app is plain HTML/CSS/JS.

## Run it locally

Any static file server works, for example:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. (Opening `index.html` directly from
the file system also works, except the service worker, which browsers
only allow over HTTP(S).)

## Make it installable on a phone (GitHub Pages)

Google Drive holds the **source** of this project — it is not a web
host, and a PWA cannot be installed from Drive. To install the app on
your phone it needs to be served over HTTPS. The simplest free way:

1. Create a GitHub repository and push these files to it.
2. In the repository settings, enable **Pages** (deploy from the
   `main` branch, root folder).
3. Open the Pages URL on your phone and choose "Add to Home screen"
   / "Install app".

Because the app is fully static, nothing else is needed. Your data
stays in the phone's browser (localStorage); use the backup download
to move it between devices (download on one, import on the other).

## Data format

Data is stored in localStorage under the key `debt-tracker-v1`, and the
backup file has the same shape:

```json
{
  "app": "debt-tracker",
  "version": 1,
  "exportedAt": "<ISO date-time>",
  "debts": [
    {
      "id": "<unique id>",
      "person": "<person name>",
      "principalCents": "<integer cents>",
      "currency": "<currency code>",
      "startDate": "<YYYY-MM-DD>",
      "dueDate": "<YYYY-MM-DD or null>",
      "note": "<optional note>",
      "payments": [
        {
          "id": "<unique id>",
          "amountCents": "<integer cents>",
          "paidDate": "<YYYY-MM-DD>",
          "note": "<optional note>"
        }
      ]
    }
  ]
}
```

Amounts are stored as integer cents. The app shows whole amounts
without trailing zeros.

## Privacy

Everything is local by default. No data leaves the device except through
a backup file **you** choose to download or share. If you turn on the
optional Google Drive backup, the app uploads a JSON copy of your debts
to a folder named "Debt Tracker" in your own Google Drive, using only the
`drive.file` scope. It keeps that access token on this device only and
removes it when you sign out. No other data leaves the device.
