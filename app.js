/* Debt Tracker — client-side app.
 *
 * Plain HTML/CSS/JS. No framework, no build step. All data lives in
 * localStorage on this device (key: debt-tracker-v1); the app works
 * fully offline and starts EMPTY (no seed data, no data file).
 *
 * A JSON backup is downloaded from the ⋮ menu at the top-right of the
 * summary card (real file download: Blob + <a download>), and a backup
 * is restored from the same menu. The backup filename is dated
 * (debt-tracker-export-YYYY-MM-DD.json).
 *
 * Google Drive backup is optional and only active after the user signs
 * in from the same ⋮ menu. It uses Google Identity Services (the only
 * external script) with the drive.file scope, so the app can only see
 * the files it creates itself.
 */

'use strict';

var STORAGE_KEY = 'debt-tracker-v1';

/* Google Drive backup configuration. Replace this value with the OAuth
 * 2.0 web client ID; leave it empty to disable Drive backup (the Backup
 * section then shows "Backup not set up yet"). */
var GOOGLE_OAUTH_CLIENT_ID =
  '886743002951-n2a7k5h020hngrj4r4odppkigo81mbjo.apps.googleusercontent.com';
var GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
var GOOGLE_DRIVE_FOLDER_NAME = 'Debt Tracker';
var GOOGLE_DRIVE_FOLDER_KEY = 'debt-tracker-drive-folder-id';
var GOOGLE_DRIVE_CONNECTED_KEY = 'debt-tracker-drive-connected';
var GOOGLE_DRIVE_EMAIL_KEY = 'debt-tracker-drive-email';
var GOOGLE_DRIVE_TOKEN_KEY = 'debt-tracker-drive-token';
var GOOGLE_DRIVE_TOKEN_EXPIRY_KEY = 'debt-tracker-drive-token-expiry';
var GOOGLE_DRIVE_LAST_BACKUP_KEY = 'debt-tracker-drive-last-backup';
var GOOGLE_DRIVE_BACKUP_PREFIX = 'debt-tracker-backup-';
var GOOGLE_DRIVE_BACKUP_LIMIT = 10;
var GOOGLE_DRIVE_DEBOUNCE_MS = 2000;

/* Currency symbols. Anything else is shown as "CODE 123". */
var CURRENCY_SYMBOLS = {
  GBP: '£',
  USD: '$',
  EUR: '€',
  SAR: 'SAR ',
  AED: 'AED ',
  EGP: 'EGP ',
  KWD: 'KWD ',
  QAR: 'QAR ',
  JOD: 'JOD ',
  TRY: 'TRY ',
};

var CURRENCIES = ['GBP', 'USD', 'EUR', 'SAR', 'AED', 'EGP', 'KWD', 'QAR', 'JOD', 'TRY'];

/* Card colours. Each debt card is coloured entirely with its light
   colour; its Record payment button, progress bar and Show payments
   border use the matching deeper shade. A colour is suggested
   automatically for a new debt and can be changed in the debt form. */
var CARD_COLORS = [
  {
    value: '#d9f2e3',
    deep: '#1a7f4b',
    edge: '#acdcbc',
    glow: 'rgba(26, 127, 75, 0.24)',
    name: 'Light green',
  },
  {
    value: '#e7defa',
    deep: '#6d28d9',
    edge: '#c8b5ee',
    glow: 'rgba(109, 40, 217, 0.22)',
    name: 'Light purple',
  },
  {
    value: '#dbeafe',
    deep: '#2563eb',
    edge: '#b2cff8',
    glow: 'rgba(37, 99, 235, 0.22)',
    name: 'Light blue',
  },
  {
    value: '#fdeeda',
    deep: '#b45309',
    edge: '#f5d5a3',
    glow: 'rgba(180, 83, 9, 0.22)',
    name: 'Light amber',
  },
  {
    value: '#fde0ef',
    deep: '#be185d',
    edge: '#f2b8d2',
    glow: 'rgba(190, 24, 93, 0.22)',
    name: 'Light pink',
  },
  {
    value: '#d8f1ed',
    deep: '#0f766e',
    edge: '#abdcd5',
    glow: 'rgba(15, 118, 110, 0.22)',
    name: 'Light teal',
  },
  {
    value: '#fde8d8',
    deep: '#c2410c',
    edge: '#f2b99a',
    glow: 'rgba(194, 65, 12, 0.22)',
    name: 'Light orange',
  },
  {
    value: '#e3f0d8',
    deep: '#4d7c0f',
    edge: '#bfd9a7',
    glow: 'rgba(77, 124, 15, 0.22)',
    name: 'Light lime',
  },
];

function isValidCardColor(value) {
  return CARD_COLORS.some(function (c) {
    return c.value === value;
  });
}

/* The least-used colour among the given debts (palette order breaks ties),
   so successive debts get different colours. */
function nextCardColor(debts) {
  var counts = {};
  CARD_COLORS.forEach(function (c) {
    counts[c.value] = 0;
  });
  debts.forEach(function (debt) {
    if (counts[debt.color] !== undefined) counts[debt.color] += 1;
  });
  var best = CARD_COLORS[0].value;
  CARD_COLORS.forEach(function (c) {
    if (counts[c.value] < counts[best]) best = c.value;
  });
  return best;
}

/* ---------------- State ---------------- */

var state = { debts: [] };

/* UI-only state. Never saved. */
var ui = {
  /* Accordion: id of the open card when there is more than one debt.
     Null means all cards start folded. A single debt starts folded and can
     be opened or folded manually. */
  openId: null,
  singleFolded: true,
  /* debtId -> true when that debt's payment list is shown. */
  paymentsOpen: {},
  /* null | { mode: 'add' } | { mode: 'edit', debtId } */
  debtForm: null,
  /* null | { debtId, paymentId } (paymentId null = a new payment) */
  paymentForm: null,
};

/* Google Drive backup state. The access token, its expiry, the folder
   ID, the signed-in email and the last backup time persist in
   localStorage so backups resume on the next visit while the token is
   valid. Nothing here is required for the app to work. */
var drive = {
  token: null,
  tokenExpiresAt: 0,
  connected: false,
  email: '',
  folderId: '',
  lastBackupAt: '',
  error: '',
  busy: false,
  uploading: false,
  pendingUpload: false,
  saveTimer: null,
  sectionEl: null,
  gisPromise: null,
};

/* ---------------- Small helpers ---------------- */

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function todayISO() {
  var d = new Date();
  var m = String(d.getMonth() + 1).padStart(2, '0');
  var day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
}

/* Parses a typed amount into integer cents. Null when invalid. */
function toCents(value) {
  var cleaned = String(value == null ? '' : value).replace(/[£$€,\s]/g, '').trim();
  if (!cleaned) return null;
  var n = Number.parseFloat(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

function centsToDecimalString(cents) {
  return (cents / 100).toString();
}

/* Whole amounts show no decimals (£425, £1,000); otherwise two decimals. */
function formatMoney(cents, currency) {
  var value = cents / 100;
  var isWhole = cents % 100 === 0;
  var text = value.toLocaleString('en-GB', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  var symbol = CURRENCY_SYMBOLS[currency];
  if (symbol) return symbol + text;
  return currency ? currency + ' ' + text : text;
}

/* "2026-12-05" -> "5 Dec 2026". */
function formatDate(iso) {
  if (!iso) return '';
  var d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/* Date -> "18:06" (24-hour client time). */
function formatTimeHHMM(date) {
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/* ISO timestamp -> "DD/MM/YYYY HH:MM" (client time). */
function formatDateTimeDMY(iso) {
  var d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  var day = String(d.getDate()).padStart(2, '0');
  var month = String(d.getMonth() + 1).padStart(2, '0');
  return (
    day +
    '/' +
    month +
    '/' +
    d.getFullYear() +
    ' ' +
    formatTimeHHMM(d)
  );
}

function el(tag, className, text) {
  var node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function chevronSVG(up) {
  return (
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><polyline points="' +
    (up ? '18 15 12 9 6 15' : '6 9 12 15 18 9') +
    '"/></svg>'
  );
}

var WARN_TRIANGLE_SVG =
  '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
  'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ' +
  'aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 ' +
  '1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/>' +
  '<line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

/* ---------------- Persistence ---------------- */

function isValidDebt(d) {
  return (
    d &&
    typeof d.person === 'string' &&
    d.person.trim() !== '' &&
    Number.isFinite(d.principalCents) &&
    d.principalCents > 0 &&
    typeof d.currency === 'string' &&
    d.currency.trim() !== '' &&
    typeof d.startDate === 'string' &&
    Array.isArray(d.payments) &&
    d.payments.every(function (p) {
      return (
        p &&
        Number.isFinite(p.amountCents) &&
        p.amountCents > 0 &&
        typeof p.paidDate === 'string'
      );
    })
  );
}

function normaliseDebt(d, index) {
  return {
    id: typeof d.id === 'string' && d.id ? d.id : uid(),
    person: String(d.person).trim(),
    principalCents: Math.round(d.principalCents),
    currency: String(d.currency).trim().toUpperCase(),
    startDate: d.startDate,
    dueDate: typeof d.dueDate === 'string' && d.dueDate ? d.dueDate : null,
    note: typeof d.note === 'string' ? d.note : '',
    /* Older backups have no colour: assign one by position in the list. */
    color: isValidCardColor(d.color)
      ? d.color
      : CARD_COLORS[(index || 0) % CARD_COLORS.length].value,
    payments: d.payments.map(function (p) {
      return {
        id: typeof p.id === 'string' && p.id ? p.id : uid(),
        amountCents: Math.round(p.amountCents),
        paidDate: p.paidDate,
        note: typeof p.note === 'string' ? p.note : '',
      };
    }),
  };
}

/* Loads the saved state. No seed data, no data file: empty localStorage
   means an empty app. A corrupt value also starts empty (never crashes). */
function loadState() {
  try {
    var raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { debts: [] };
    var parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.debts)) return { debts: [] };
    return { debts: parsed.debts.filter(isValidDebt).map(normaliseDebt) };
  } catch (err) {
    return { debts: [] };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    /* Storage full or unavailable (e.g. private mode): the app still works
       for this session, and the export is the way to keep a copy. */
  }
}

/* Small localStorage helpers for the optional Drive settings. */
function readStored(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch (err) {
    return '';
  }
}

function writeStored(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch (err) {
    /* Storage unavailable: the setting lasts for this session only. */
  }
}

/* ---------------- Computed values ---------------- */

function paidCents(debt) {
  return debt.payments.reduce(function (sum, p) {
    return sum + p.amountCents;
  }, 0);
}

function remainingCents(debt) {
  return Math.max(0, debt.principalCents - paidCents(debt));
}

function isSettled(debt) {
  return remainingCents(debt) <= 0;
}

/* Floored, so £575 of £1,000 is 57% (not 58%). */
function percentPaid(debt) {
  if (debt.principalCents <= 0) return 0;
  return Math.min(100, Math.floor((paidCents(debt) / debt.principalCents) * 100));
}

/* Totals per currency for a debt list:
   { currency: { remaining, paid, principal, open } }. */
function totalsByCurrency(debts) {
  var byCurrency = {};
  debts.forEach(function (debt) {
    var c = byCurrency[debt.currency];
    if (!c) {
      c = byCurrency[debt.currency] = {
        remaining: 0,
        paid: 0,
        principal: 0,
        open: 0,
      };
    }
    c.remaining += remainingCents(debt);
    c.paid += paidCents(debt);
    c.principal += debt.principalCents;
    if (!isSettled(debt)) c.open += 1;
  });
  return byCurrency;
}

/* Open debts first, then newest first. */
function sortedDebts() {
  return state.debts.slice().sort(function (a, b) {
    var sa = isSettled(a) ? 1 : 0;
    var sb = isSettled(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
}

/* Newest payment first; on the same date, the larger payment first. */
function sortedPayments(debt) {
  return debt.payments.slice().sort(function (a, b) {
    var d = String(b.paidDate || '').localeCompare(String(a.paidDate || ''));
    if (d !== 0) return d;
    return b.amountCents - a.amountCents;
  });
}

function dueBadge(debt) {
  if (isSettled(debt)) return { cls: 'badge-settled', text: 'Settled' };
  if (!debt.dueDate) return null;
  var today = todayISO();
  if (debt.dueDate < today) {
    return { cls: 'badge-warn', text: 'Overdue · due ' + formatDate(debt.dueDate) };
  }
  var diffDays = Math.round(
    (new Date(debt.dueDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000,
  );
  if (diffDays === 0) return { cls: 'badge-warn', text: 'Due today' };
  if (diffDays <= 30) {
    return {
      cls: 'badge-warn',
      text:
        'Due in ' +
        diffDays +
        (diffDays === 1 ? ' day' : ' days') +
        ' · ' +
        formatDate(debt.dueDate),
    };
  }
  return { cls: 'badge-due', text: 'Due ' + formatDate(debt.dueDate) };
}

/* ---------------- DOM references ---------------- */

var summaryEl = document.getElementById('summary');
var addAreaEl = document.getElementById('add-area');
var debtsListEl = document.getElementById('debts-list');
var footerLineEl = document.getElementById('footer-line');
var dialogRoot = document.getElementById('dialog-root');
var toastRoot = document.getElementById('toast-root');
var importFile = document.getElementById('import-file');

/* Time the current backup was last regenerated, shown in the ⋮ menu. */
var backupUpdatedAt = new Date();

/* ---------------- Export / backup ---------------- */

function buildExportData() {
  return {
    app: 'debt-tracker',
    version: 1,
    exportedAt: new Date().toISOString(),
    debts: state.debts,
  };
}

function exportJSON() {
  return JSON.stringify(buildExportData(), null, 2);
}

function exportFilename() {
  return 'debt-tracker-export-' + todayISO() + '.json';
}

/* Downloads the current state as a dated JSON backup file. The file is
   generated at the moment of the download, so it always includes the
   latest change. */
function downloadBackup() {
  var blob = new Blob([exportJSON()], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var link = el('a');
  link.href = url;
  link.setAttribute('download', exportFilename());
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}

/* "✓ Updated at HH:MM — this file includes your latest change." */
function backupUpdatedText() {
  return (
    '✓ Updated at ' +
    formatTimeHHMM(backupUpdatedAt) +
    ' — this file includes your latest change.'
  );
}

/* ---------------- Google Drive backup ---------------- */

function driveConfigured() {
  var id = GOOGLE_OAUTH_CLIENT_ID;
  return (
    !!id &&
    id.indexOf('YOUR_') === -1 &&
    id.indexOf('PASTE') === -1 &&
    id.indexOf('CLIENT_ID') === -1
  );
}

function driveSignedIn() {
  return !!drive.token && Date.now() < drive.tokenExpiresAt - 60000;
}

function clearDriveToken() {
  drive.token = null;
  drive.tokenExpiresAt = 0;
  writeStored(GOOGLE_DRIVE_TOKEN_KEY, '');
  writeStored(GOOGLE_DRIVE_TOKEN_EXPIRY_KEY, '');
}

function driveError(code) {
  var err = new Error(code);
  err.code = code;
  return err;
}

/* Loads the Google Identity Services library once. The script tag in
   index.html normally has it ready already; this also recovers if the
   first load failed (for example, the app was opened offline). */
function loadGis() {
  if (window.google && google.accounts && google.accounts.oauth2) {
    return Promise.resolve();
  }
  if (navigator.onLine === false) {
    return Promise.reject(driveError('gis'));
  }
  if (!drive.gisPromise) {
    var script = document.getElementById('google-gis');
    if (script && script.dataset.failed === '1') {
      script.parentNode.removeChild(script);
      script = null;
    }
    if (!script) {
      script = document.createElement('script');
      script.id = 'google-gis';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      document.head.appendChild(script);
    }
    drive.gisPromise = new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        finish(false);
      }, 15000);
      function finish(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ok) {
          resolve();
        } else {
          script.dataset.failed = '1';
          reject(driveError('gis'));
        }
      }
      script.addEventListener('load', function () {
        finish(!!(window.google && google.accounts && google.accounts.oauth2));
      });
      script.addEventListener('error', function () {
        finish(false);
      });
    });
    drive.gisPromise.catch(function () {
      drive.gisPromise = null;
    });
  }
  return drive.gisPromise;
}

/* Requests an access token from Google Identity Services. Google shows
   its account/consent UI only when the user taps Sign in. */
function requestDriveToken() {
  return loadGis().then(function () {
    return new Promise(function (resolve, reject) {
      var settled = false;
      function finish(ok, value) {
        if (settled) return;
        settled = true;
        if (ok) resolve(value);
        else reject(driveError('auth'));
      }
      var client = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        scope: GOOGLE_DRIVE_SCOPE,
        callback: function (response) {
          if (!response || response.error || !response.access_token) {
            finish(false);
            return;
          }
          finish(true, response);
        },
        error_callback: function () {
          finish(false);
        },
      });
      try {
        client.requestAccessToken();
      } catch (err) {
        finish(false);
      }
    });
  });
}

function grantDriveToken(response) {
  drive.token = response.access_token;
  var lifetime = Number(response.expires_in);
  if (!Number.isFinite(lifetime) || lifetime <= 0) lifetime = 3600;
  drive.tokenExpiresAt = Date.now() + lifetime * 1000;
  writeStored(GOOGLE_DRIVE_TOKEN_KEY, drive.token);
  writeStored(
    GOOGLE_DRIVE_TOKEN_EXPIRY_KEY,
    String(drive.tokenExpiresAt),
  );
}

/* A valid token, or a clear sign-in prompt in the Backup section.
   Google Identity Services cannot renew a token in the background
   without a user gesture, so an expired token pauses Drive backup
   rather than opening a popup the user did not ask for. */
function ensureDriveToken() {
  if (driveSignedIn()) return Promise.resolve();
  return Promise.reject(driveError('auth'));
}

function driveApi(url, options) {
  var opts = options || {};
  opts.headers = opts.headers || {};
  opts.headers.Authorization = 'Bearer ' + drive.token;
  return fetch(url, opts).then(function (response) {
    if (response.status === 401) {
      clearDriveToken();
      throw driveError('auth');
    }
    if (!response.ok) {
      throw driveError(response.status === 404 ? 'missing' : 'drive');
    }
    if (response.status === 204) return null;
    return response.json();
  });
}

/* Signed-in account email, shown in the Backup section. If this call
   fails the backup still works; the section simply omits the address. */
function fetchDriveEmail() {
  return driveApi(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
  )
    .then(function (data) {
      var email = data && data.user && data.user.emailAddress;
      if (email) {
        drive.email = email;
        writeStored(GOOGLE_DRIVE_EMAIL_KEY, email);
      }
    })
    .catch(function (err) {
      if (err && err.code === 'auth') throw err;
    });
}

/* Finds the app's "Debt Tracker" folder, or creates it. Only folders
   that are not in the trash are considered. */
function findDriveFolder() {
  var query =
    "name = '" +
    GOOGLE_DRIVE_FOLDER_NAME +
    "' and mimeType = 'application/vnd.google-apps.folder' and trashed = false";
  var url =
    'https://www.googleapis.com/drive/v3/files?q=' +
    encodeURIComponent(query) +
    '&orderBy=createdTime&fields=files(id,name,createdTime)';
  return driveApi(url).then(function (data) {
    var files = (data && data.files) || [];
    return files.length > 0 ? files[0] : null;
  });
}

function createDriveFolder() {
  return driveApi('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: GOOGLE_DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  }).then(function (folder) {
    drive.folderId = folder.id;
    writeStored(GOOGLE_DRIVE_FOLDER_KEY, drive.folderId);
  });
}

function resolveDriveFolder() {
  return findDriveFolder().then(function (folder) {
    if (folder) {
      drive.folderId = folder.id;
      writeStored(GOOGLE_DRIVE_FOLDER_KEY, drive.folderId);
      return null;
    }
    return createDriveFolder();
  });
}

function ensureDriveFolder() {
  if (!drive.folderId) return resolveDriveFolder();
  var url =
    'https://www.googleapis.com/drive/v3/files/' +
    encodeURIComponent(drive.folderId) +
    '?fields=id,trashed';
  return driveApi(url)
    .then(function (folder) {
      if (folder && !folder.trashed) return null;
      drive.folderId = '';
      writeStored(GOOGLE_DRIVE_FOLDER_KEY, '');
      return resolveDriveFolder();
    })
    .catch(function (err) {
      if (err && err.code === 'auth') throw err;
      if (err && err.code === 'missing') {
        /* The stored folder is gone: find or create it again. */
        drive.folderId = '';
        writeStored(GOOGLE_DRIVE_FOLDER_KEY, '');
        return resolveDriveFolder();
      }
      /* Network or server problem: keep the stored folder ID and let
         the next data change retry. */
      throw err;
    });
}

/* "debt-tracker-backup-YYYY-MM-DD-HHMM.json" (client time). */
function driveBackupFilename(date) {
  var month = String(date.getMonth() + 1).padStart(2, '0');
  var day = String(date.getDate()).padStart(2, '0');
  var hours = String(date.getHours()).padStart(2, '0');
  var minutes = String(date.getMinutes()).padStart(2, '0');
  return (
    GOOGLE_DRIVE_BACKUP_PREFIX +
    date.getFullYear() +
    '-' +
    month +
    '-' +
    day +
    '-' +
    hours +
    minutes +
    '.json'
  );
}

/* Deletes all but the ten newest files the app itself created. The
   backup already succeeded, so cleanup failures are ignored. */
function cleanDriveBackups() {
  if (!drive.folderId) return Promise.resolve();
  var query = "'" + drive.folderId + "' in parents and trashed = false";
  var url =
    'https://www.googleapis.com/drive/v3/files?q=' +
    encodeURIComponent(query) +
    '&orderBy=createdTime desc&pageSize=100&fields=files(id,name,createdTime)';
  return driveApi(url)
    .then(function (data) {
      var files = (data && data.files) || [];
      var backups = files.filter(function (file) {
        return (
          file &&
          typeof file.name === 'string' &&
          file.name.indexOf(GOOGLE_DRIVE_BACKUP_PREFIX) === 0
        );
      });
      backups.sort(function (a, b) {
        return String(b.createdTime).localeCompare(String(a.createdTime));
      });
      var stale = backups.slice(GOOGLE_DRIVE_BACKUP_LIMIT);
      return Promise.all(
        stale.map(function (file) {
          return driveApi(
            'https://www.googleapis.com/drive/v3/files/' +
              encodeURIComponent(file.id),
            { method: 'DELETE' },
          ).catch(function () {
            /* Best effort. */
          });
        }),
      );
    })
    .catch(function () {
      /* Best effort. */
    });
}

/* Uploads one dated backup file. Never overwrites: each upload is a new
   file, and only the ten newest app-created backups are kept. Called
   after every data change, 2 seconds after the last one. */
function uploadDriveBackup() {
  if (!driveConfigured() || !drive.connected) return Promise.resolve();
  if (drive.uploading) {
    drive.pendingUpload = true;
    return Promise.resolve();
  }
  drive.uploading = true;
  drive.error = '';
  refreshDriveSection();
  var boundary =
    'debt-tracker-' +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2);
  return ensureDriveToken()
    .then(function () {
      return ensureDriveFolder();
    })
    .then(function () {
      var metadata = {
        name: driveBackupFilename(new Date()),
        parents: [drive.folderId],
        mimeType: 'application/json',
      };
      var body =
        '--' +
        boundary +
        '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata) +
        '\r\n--' +
        boundary +
        '\r\nContent-Type: application/json\r\n\r\n' +
        exportJSON() +
        '\r\n--' +
        boundary +
        '--';
      return driveApi(
        'https://www.googleapis.com/upload/drive/v3/files' +
          '?uploadType=multipart&fields=id,createdTime',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'multipart/related; boundary=' + boundary,
          },
          body: body,
        },
      );
    })
    .then(function () {
      drive.lastBackupAt = new Date().toISOString();
      writeStored(GOOGLE_DRIVE_LAST_BACKUP_KEY, drive.lastBackupAt);
      if (!drive.connected) return null;
      drive.error = '';
      refreshDriveSection();
      return cleanDriveBackups();
    })
    .catch(function (err) {
      if (!drive.connected) return;
      drive.error =
        err && err.code === 'auth'
          ? 'Backup paused. Sign in again to resume.'
          : 'Backup failed. It will retry on your next change.';
      refreshDriveSection();
    })
    .then(function () {
      drive.uploading = false;
      if (drive.pendingUpload) {
        drive.pendingUpload = false;
        if (drive.saveTimer) {
          clearTimeout(drive.saveTimer);
          drive.saveTimer = null;
        }
        return uploadDriveBackup();
      }
      return null;
    });
}

function scheduleDriveBackup() {
  if (!driveConfigured() || !drive.connected) return;
  if (drive.saveTimer) clearTimeout(drive.saveTimer);
  drive.saveTimer = setTimeout(function () {
    drive.saveTimer = null;
    uploadDriveBackup();
  }, GOOGLE_DRIVE_DEBOUNCE_MS);
}

function signInToDrive() {
  if (!driveConfigured() || drive.busy) return;
  drive.busy = true;
  drive.error = '';
  refreshDriveSection();
  requestDriveToken()
    .then(function (response) {
      grantDriveToken(response);
      drive.connected = true;
      writeStored(GOOGLE_DRIVE_CONNECTED_KEY, '1');
      return fetchDriveEmail();
    })
    .then(function () {
      return ensureDriveFolder();
    })
    .then(function () {
      drive.busy = false;
      drive.error = '';
      refreshDriveSection();
      if (state.debts.length > 0) return uploadDriveBackup();
      return null;
    })
    .catch(function () {
      drive.busy = false;
      drive.error = driveSignedIn()
        ? 'Could not reach Google Drive. Please try again.'
        : 'Could not sign in. Please try again.';
      refreshDriveSection();
    });
}

function signOutFromDrive() {
  if (drive.saveTimer) {
    clearTimeout(drive.saveTimer);
    drive.saveTimer = null;
  }
  drive.pendingUpload = false;
  var token = drive.token;
  clearDriveToken();
  drive.connected = false;
  drive.email = '';
  drive.error = '';
  writeStored(GOOGLE_DRIVE_CONNECTED_KEY, '');
  writeStored(GOOGLE_DRIVE_EMAIL_KEY, '');
  refreshDriveSection();
  if (
    token &&
    window.google &&
    google.accounts &&
    google.accounts.oauth2 &&
    google.accounts.oauth2.revoke
  ) {
    google.accounts.oauth2.revoke(token, function () {
      /* Best effort. */
    });
  }
}

function fillDriveBackupSection(section) {
  section.replaceChildren();
  section.appendChild(el('div', 'menu-backup-title', 'Backup'));
  if (!driveConfigured()) {
    section.appendChild(el('p', 'menu-backup-line', 'Backup not set up yet'));
    return;
  }

  var stateText;
  if (drive.busy) stateText = 'Signing in…';
  else if (driveSignedIn()) {
    stateText = drive.email ? 'Signed in as ' + drive.email : 'Signed in';
  } else stateText = 'Not signed in';
  section.appendChild(el('p', 'menu-backup-state', stateText));

  var actions = el('div', 'menu-backup-actions');
  if (driveSignedIn()) {
    var outBtn = el('button', 'menu-backup-btn is-secondary', 'Sign out');
    outBtn.type = 'button';
    outBtn.addEventListener('click', signOutFromDrive);
    actions.appendChild(outBtn);
  } else {
    var inBtn = el('button', 'menu-backup-btn', 'Sign in with Google');
    inBtn.type = 'button';
    inBtn.disabled = drive.busy;
    inBtn.addEventListener('click', signInToDrive);
    actions.appendChild(inBtn);
  }
  section.appendChild(actions);

  var lastBackup = drive.lastBackupAt
    ? formatDateTimeDMY(drive.lastBackupAt)
    : '';
  section.appendChild(
    el('p', 'menu-backup-line', 'Last backup: ' + (lastBackup || 'Never')),
  );
  section.appendChild(
    el('p', 'menu-backup-line', 'Drive folder: ' + GOOGLE_DRIVE_FOLDER_NAME),
  );
  if (drive.uploading) {
    section.appendChild(el('p', 'menu-backup-line', 'Backing up…'));
  }
  if (drive.error) {
    section.appendChild(el('p', 'menu-backup-error', drive.error));
  }
}

function buildDriveBackupSection() {
  var section = el('div', 'menu-backup');
  section.setAttribute('aria-live', 'polite');
  drive.sectionEl = section;
  fillDriveBackupSection(section);
  return section;
}

function refreshDriveSection() {
  if (drive.sectionEl && drive.sectionEl.isConnected) {
    fillDriveBackupSection(drive.sectionEl);
  }
}

/* Restores the Drive session on a later visit while its access token is
   still valid. There is no background token renewal: once it expires,
   the Backup section asks the user to sign in again. No network call is
   made at startup. */
function initDriveBackup() {
  drive.connected = readStored(GOOGLE_DRIVE_CONNECTED_KEY) === '1';
  drive.email = readStored(GOOGLE_DRIVE_EMAIL_KEY);
  drive.folderId = readStored(GOOGLE_DRIVE_FOLDER_KEY);
  drive.lastBackupAt = readStored(GOOGLE_DRIVE_LAST_BACKUP_KEY);
  if (!drive.connected) return;
  var token = readStored(GOOGLE_DRIVE_TOKEN_KEY);
  var expiry = Number(readStored(GOOGLE_DRIVE_TOKEN_EXPIRY_KEY));
  if (token && Number.isFinite(expiry) && Date.now() < expiry - 60000) {
    drive.token = token;
    drive.tokenExpiresAt = expiry;
  } else {
    clearDriveToken();
  }
}

/* ---------------- Transient pill notice ---------------- */

var toastTimer = null;
var toastEl = null;

function hideToast() {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
  toastEl = null;
}

function showToastUpdating() {
  hideToast();
  toastEl = el('div', 'toast');
  toastEl.appendChild(el('span', 'spinner'));
  toastEl.appendChild(el('span', null, 'Updating your download file…'));
  toastRoot.appendChild(toastEl);
}

function showToastUpdated() {
  hideToast();
  toastEl = el('div', 'toast');
  toastEl.appendChild(el('span', 'toast-check', '✓'));
  toastEl.appendChild(el('span', null, 'Download file updated'));
  toastRoot.appendChild(toastEl);
  toastTimer = setTimeout(hideToast, 5000);
}

function showToastError(message) {
  hideToast();
  toastEl = el('div', 'toast');
  toastEl.appendChild(el('span', null, message));
  toastRoot.appendChild(toastEl);
  toastTimer = setTimeout(hideToast, 5000);
}

/* Runs after any data change: save, re-render, refresh the backup time
   shown in the summary ⋮ menu, and schedule the optional Drive backup.
   The updating -> updated notice refers to the local export. */
function commit() {
  if (state.debts.length !== 1) ui.singleFolded = false;
  saveState();
  render();
  scheduleDriveBackup();
  showToastUpdating();
  setTimeout(function () {
    backupUpdatedAt = new Date();
    showToastUpdated();
  }, 500);
}

/* ---------------- Three-dot menu ---------------- */

var openMenuState = null;

function onMenuKey(event) {
  if (event.key === 'Escape') closeMenu();
}

function closeMenu() {
  if (!openMenuState) return;
  var s = openMenuState;
  openMenuState = null;
  drive.sectionEl = null;
  if (s.menuEl && s.menuEl.parentNode) s.menuEl.parentNode.removeChild(s.menuEl);
  if (s.backdropEl && s.backdropEl.parentNode) {
    s.backdropEl.parentNode.removeChild(s.backdropEl);
  }
  if (s.buttonEl) s.buttonEl.setAttribute('aria-expanded', 'false');
  if (s.highlightEl) s.highlightEl.classList.remove('menu-open');
  document.removeEventListener('keydown', onMenuKey, true);
}

function openMenu(anchorEl, items, highlightEl, options) {
  closeMenu();
  var menu = el('div', 'menu');
  menu.setAttribute('role', 'menu');
  items.forEach(function (item) {
    var btn = el('button', item.danger ? 'danger' : '', item.label);
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.addEventListener('click', function () {
      closeMenu();
      item.onClick();
    });
    menu.appendChild(btn);
  });
  if (options && options.extra) {
    menu.appendChild(options.extra());
  }
  if (options && options.footer) {
    var footerText =
      typeof options.footer === 'function' ? options.footer() : options.footer;
    if (footerText) menu.appendChild(el('div', 'menu-footer', footerText));
  }
  var backdrop = el('div', 'menu-backdrop');
  backdrop.addEventListener('click', closeMenu);
  document.body.appendChild(backdrop);
  anchorEl.appendChild(menu);
  var buttonEl = anchorEl.querySelector('.menu-btn');
  if (buttonEl) buttonEl.setAttribute('aria-expanded', 'true');
  if (highlightEl) highlightEl.classList.add('menu-open');
  document.addEventListener('keydown', onMenuKey, true);
  openMenuState = {
    anchor: anchorEl,
    menuEl: menu,
    backdropEl: backdrop,
    buttonEl: buttonEl || null,
    highlightEl: highlightEl || null,
  };
}

function buildMenuAnchor(items, highlightEl, ariaLabel, options) {
  var anchor = el(
    'div',
    'menu-anchor' + (options && options.anchorClass ? ' ' + options.anchorClass : ''),
  );
  var btn = el(
    'button',
    'menu-btn' + (options && options.buttonClass ? ' ' + options.buttonClass : ''),
    '⋮',
  );
  btn.type = 'button';
  btn.setAttribute('aria-label', ariaLabel);
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', function (event) {
    event.stopPropagation();
    if (openMenuState && openMenuState.anchor === anchor) {
      closeMenu();
      return;
    }
    openMenu(anchor, items, highlightEl, options);
  });
  anchor.appendChild(btn);
  return anchor;
}

/* The ⋮ menu in the top-right corner of the summary card: download the
   backup first, restore one second, then the optional Google Drive
   backup settings. */
function buildSummaryMenuAnchor() {
  return buildMenuAnchor(
    [
      {
        label: 'Download backup',
        onClick: function () {
          downloadBackup();
        },
      },
      {
        label: 'Restore backup…',
        onClick: function () {
          importFile.click();
        },
      },
    ],
    null,
    'Backup options',
    {
      anchorClass: 'summary-menu-anchor',
      buttonClass: 'menu-btn-on-dark',
      extra: buildDriveBackupSection,
      footer: function () {
        return backupUpdatedText();
      },
    },
  );
}

/* ---------------- Warning dialog ---------------- */

/* One shared dialog for edit-debt, delete-debt, edit-payment and
   delete-payment. Tones are fixed: edit amber #d97706, delete red #dc2626. */
var dialogCleanup = null;

function closeDialog() {
  dialogRoot.replaceChildren();
  if (dialogCleanup) {
    dialogCleanup();
    dialogCleanup = null;
  }
}

function openWarningDialog(options) {
  closeDialog();
  var tone = options.kind === 'delete' ? '#dc2626' : '#d97706';
  var overlay = el('div', 'dialog-overlay');
  var dialog = el('div', 'dialog');
  dialog.style.setProperty('--dialog-tone', tone);

  var icon = el('div', 'dialog-icon');
  icon.innerHTML = WARN_TRIANGLE_SVG;
  dialog.appendChild(icon);
  dialog.appendChild(el('h2', 'dialog-title', options.title));
  dialog.appendChild(el('p', 'dialog-message', options.message));

  var actions = el('div', 'dialog-actions');
  var cancelBtn = el('button', 'btn-dialog dialog-cancel', 'Cancel');
  cancelBtn.type = 'button';
  var confirmBtn = el('button', 'btn-dialog dialog-confirm', options.confirmLabel);
  confirmBtn.type = 'button';
  cancelBtn.addEventListener('click', closeDialog);
  confirmBtn.addEventListener('click', function () {
    cancelBtn.disabled = true;
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Working…';
    setTimeout(function () {
      closeDialog();
      options.onConfirm();
    }, 150);
  });
  actions.appendChild(cancelBtn);
  actions.appendChild(confirmBtn);
  dialog.appendChild(actions);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) closeDialog();
  });
  dialogRoot.appendChild(overlay);

  var onKey = function (event) {
    if (event.key === 'Escape') closeDialog();
  };
  document.addEventListener('keydown', onKey);
  dialogCleanup = function () {
    document.removeEventListener('keydown', onKey);
  };
  confirmBtn.focus();
}

/* ---------------- Rendering ---------------- */

function render() {
  closeMenu();
  renderSummary();
  renderAddArea();
  renderDebts();
  renderFooter();
}

function renderSummary() {
  summaryEl.replaceChildren();
  summaryEl.appendChild(buildSummaryMenuAnchor());
  if (state.debts.length === 0) {
    var empty = el('div', 'summary-block');
    empty.appendChild(el('div', 'summary-label', 'Total still owed'));
    empty.appendChild(el('div', 'summary-amount', 'Nothing owed'));
    summaryEl.appendChild(empty);
    return;
  }

  var byCurrency = totalsByCurrency(state.debts);

  Object.keys(byCurrency)
    .sort(function (a, b) {
      return byCurrency[b].remaining - byCurrency[a].remaining;
    })
    .forEach(function (currency) {
      var t = byCurrency[currency];
      var pct =
        t.principal > 0 ? Math.floor((t.paid / t.principal) * 100) : 0;
      var block = el('div', 'summary-block');
      block.appendChild(el('div', 'summary-label', 'Total still owed'));
      block.appendChild(
        el('div', 'summary-amount', formatMoney(t.remaining, currency)),
      );
      var track = el('div', 'summary-track');
      var fill = el('div', 'summary-fill');
      fill.style.width = pct + '%';
      track.appendChild(fill);
      block.appendChild(track);
      var openWord = t.open === 1 ? '1 open debt' : t.open + ' open debts';
      block.appendChild(
        el(
          'div',
          'summary-sub',
          formatMoney(t.paid, currency) +
            ' paid of ' +
            formatMoney(t.principal, currency) +
            ' · ' +
            pct +
            '% · ' +
            openWord,
        ),
      );
      summaryEl.appendChild(block);
    });
}

function renderAddArea() {
  addAreaEl.replaceChildren();
  if (ui.debtForm && ui.debtForm.mode === 'add') {
    addAreaEl.appendChild(buildDebtForm(null));
    return;
  }
  var btn = el('button', 'btn-add', '+ Add a debt');
  btn.type = 'button';
  btn.addEventListener('click', function () {
    ui.debtForm = { mode: 'add' };
    render();
    var first = addAreaEl.querySelector('input');
    if (first) first.focus();
  });
  addAreaEl.appendChild(btn);
}

function renderDebts() {
  debtsListEl.replaceChildren();
  if (state.debts.length === 0) {
    var empty = el('div', 'empty-card');
    empty.appendChild(el('h2', null, 'No debts recorded yet'));
    empty.appendChild(
      el(
        'p',
        null,
        'Add the first one above: who you owe, the principal amount, and then log each payment as you make it.',
      ),
    );
    var impEmpty = el('button', 'import-link', 'Restore backup…');
    impEmpty.type = 'button';
    impEmpty.addEventListener('click', function () {
      importFile.click();
    });
    empty.appendChild(impEmpty);
    debtsListEl.appendChild(empty);
    return;
  }
  sortedDebts().forEach(function (debt) {
    if (
      ui.debtForm &&
      ui.debtForm.mode === 'edit' &&
      ui.debtForm.debtId === debt.id
    ) {
      debtsListEl.appendChild(buildDebtForm(debt));
    } else {
      debtsListEl.appendChild(buildDebtCard(debt));
    }
  });
}

function renderFooter() {
  var open = state.debts.filter(function (d) {
    return !isSettled(d);
  }).length;
  var settled = state.debts.length - open;
  var openWord = open === 1 ? '1 debt still open' : open + ' debts still open';
  footerLineEl.textContent = openWord + ' · ' + settled + ' settled';
}

/* ---------------- Debt cards ---------------- */

function buildDebtCard(debt) {
  var collapsible = state.debts.length > 0;
  var isOpen =
    state.debts.length === 1 ? !ui.singleFolded : ui.openId === debt.id;
  if (collapsible && !isOpen) return buildFoldedCard(debt);
  return buildOpenCard(debt, collapsible);
}

/* Colours the whole card with the debt's light colour and sets the
   matching deeper shade for the card's button, progress bar and border
   (see --card-color / --card-deep in styles.css). */
function applyCardColor(card, debt) {
  var choice = CARD_COLORS[0];
  CARD_COLORS.forEach(function (c) {
    if (c.value === debt.color) choice = c;
  });
  card.style.setProperty('--card-color', choice.value);
  card.style.setProperty('--card-deep', choice.deep);
  card.style.setProperty('--card-edge', choice.edge);
  card.style.setProperty('--card-glow', choice.glow);
}

function buildFoldedCard(debt) {
  var card = el('button', 'debt-card debt-card-folded');
  card.type = 'button';
  card.setAttribute('aria-expanded', 'false');
  applyCardColor(card, debt);

  var main = el('span', 'folded-main');
  main.appendChild(el('span', 'folded-name', debt.person));
  main.appendChild(el('span', 'folded-date', formatDate(debt.startDate)));
  card.appendChild(main);

  var amount = el('span', 'folded-amount');
  amount.appendChild(el('span', 'folded-label', 'Still owed'));
  amount.appendChild(
    el('span', 'folded-value', formatMoney(remainingCents(debt), debt.currency)),
  );
  card.appendChild(amount);

  var chevron = el('span', 'folded-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.innerHTML = chevronSVG(false);
  card.appendChild(chevron);

  card.addEventListener('click', function () {
    ui.openId = debt.id;
    ui.singleFolded = false;
    render();
  });
  return card;
}

function buildOpenCard(debt, collapsible) {
  var card = el('article', 'debt-card');
  var pct = percentPaid(debt);
  applyCardColor(card, debt);

  /* Header: name + borrowed line on the left, badge + ⋮ on the right. */
  var header = el('div', 'card-header');
  var title = el('div', 'card-title' + (collapsible ? ' is-toggle' : ''));
  if (collapsible) {
    title.setAttribute('role', 'button');
    title.setAttribute('tabindex', '0');
    title.setAttribute('aria-expanded', 'true');
    title.setAttribute('aria-label', 'Fold the debt to ' + debt.person);
    var fold = function () {
      if (state.debts.length === 1) {
        ui.singleFolded = true;
      } else {
        ui.openId = null;
      }
      render();
    };
    title.addEventListener('click', fold);
    title.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        fold();
      }
    });
  }
  var nameRow = el('h2', 'card-name');
  nameRow.appendChild(el('span', 'card-name-text', debt.person));
  if (collapsible) {
    var chevron = el('span', 'chevron');
    chevron.setAttribute('aria-hidden', 'true');
    chevron.innerHTML = chevronSVG(true);
    nameRow.appendChild(chevron);
  }
  title.appendChild(nameRow);
  var sub = 'Borrowed ' + formatDate(debt.startDate);
  if (debt.note) sub += ' · ' + debt.note;
  title.appendChild(el('p', 'card-sub', sub));
  header.appendChild(title);

  var side = el('div', 'card-header-side');
  var badge = dueBadge(debt);
  if (badge) side.appendChild(el('span', 'badge ' + badge.cls, badge.text));
  side.appendChild(
    buildMenuAnchor(
      [
        {
          label: 'Edit',
          onClick: function () {
            confirmEditDebt(debt);
          },
        },
        {
          label: 'Delete',
          danger: true,
          onClick: function () {
            confirmDeleteDebt(debt);
          },
        },
      ],
      null,
      'Options for debt to ' + debt.person,
    ),
  );
  header.appendChild(side);
  card.appendChild(header);

  /* Amount row. */
  var amountRow = el('div', 'amount-row');
  var left = el('div', 'amount-left');
  left.appendChild(el('div', 'amount-label', 'Still owed'));
  left.appendChild(
    el('div', 'amount-value', formatMoney(remainingCents(debt), debt.currency)),
  );
  amountRow.appendChild(left);
  var right = el('div', 'amount-right');
  var line1 = el('div', null, 'of ');
  line1.appendChild(
    el('span', 'hl-red', formatMoney(debt.principalCents, debt.currency)),
  );
  right.appendChild(line1);
  var line2 = el('div', null);
  line2.appendChild(
    el('span', 'hl-green', formatMoney(paidCents(debt), debt.currency) + ' paid'),
  );
  line2.appendChild(document.createTextNode(' · ' + pct + '%'));
  right.appendChild(line2);
  amountRow.appendChild(right);
  card.appendChild(amountRow);

  /* Progress. */
  var progress = el('div', 'card-progress');
  var fill = el('div', 'card-progress-fill');
  fill.style.width = pct + '%';
  progress.appendChild(fill);
  card.appendChild(progress);

  /* Buttons. */
  var actions = el('div', 'card-actions');
  var recordBtn = el('button', 'btn-record', 'Record payment');
  recordBtn.type = 'button';
  recordBtn.addEventListener('click', function () {
    ui.paymentForm = { debtId: debt.id, paymentId: null };
    render();
    var first = document.querySelector('.payment-form input');
    if (first) first.focus();
  });
  actions.appendChild(recordBtn);
  var showBtn = el(
    'button',
    'btn-show',
    (ui.paymentsOpen[debt.id] ? 'Hide payments (' : 'Show payments (') +
      debt.payments.length +
      ')',
  );
  showBtn.type = 'button';
  showBtn.addEventListener('click', function () {
    ui.paymentsOpen[debt.id] = !ui.paymentsOpen[debt.id];
    render();
  });
  actions.appendChild(showBtn);
  card.appendChild(actions);

  /* Payment form (inside the card, below the buttons). */
  if (ui.paymentForm && ui.paymentForm.debtId === debt.id) {
    var existing = null;
    if (ui.paymentForm.paymentId) {
      existing =
        debt.payments.filter(function (p) {
          return p.id === ui.paymentForm.paymentId;
        })[0] || null;
    }
    card.appendChild(buildPaymentForm(debt, existing));
  }

  /* Payment list (collapsed by default). */
  if (ui.paymentsOpen[debt.id]) {
    var list = el('div', 'payments');
    var payments = sortedPayments(debt);
    if (payments.length === 0) {
      list.appendChild(el('p', 'payments-empty', 'No payments recorded yet.'));
    } else {
      payments.forEach(function (payment) {
        list.appendChild(buildPaymentRow(debt, payment));
      });
    }
    card.appendChild(list);
  }

  return card;
}

function buildPaymentRow(debt, payment) {
  var row = el('div', 'payment-row');
  var main = el('div', 'pay-main');
  var line = el('div', 'pay-line');
  line.appendChild(
    el('span', 'pay-amount', formatMoney(payment.amountCents, debt.currency)),
  );
  line.appendChild(el('span', 'pay-date', formatDate(payment.paidDate)));
  main.appendChild(line);
  if (payment.note) main.appendChild(el('div', 'pay-note', payment.note));
  row.appendChild(main);
  row.appendChild(
    buildMenuAnchor(
      [
        {
          label: 'Edit',
          onClick: function () {
            confirmEditPayment(debt, payment);
          },
        },
        {
          label: 'Delete',
          danger: true,
          onClick: function () {
            confirmDeletePayment(debt, payment);
          },
        },
      ],
      row,
      'Options for this payment',
    ),
  );
  return row;
}

/* ---------------- Forms (inline) ---------------- */

function labeledField(labelText, inputEl) {
  var wrap = el('div', 'form-field');
  wrap.appendChild(el('label', null, labelText));
  wrap.appendChild(inputEl);
  var err = el('p', 'form-error');
  err.hidden = true;
  wrap.appendChild(err);
  return { wrap: wrap, errorEl: err, input: inputEl };
}

function setFieldError(field, message) {
  field.errorEl.textContent = message;
  field.errorEl.hidden = false;
}

function clearFieldError(field) {
  field.errorEl.textContent = '';
  field.errorEl.hidden = true;
}

function buildDebtForm(existing) {
  var isEdit = !!existing;
  var form = el('form', 'debt-form');
  form.setAttribute('novalidate', '');
  form.appendChild(el('h2', null, isEdit ? 'Edit debt' : 'New debt'));

  var grid = el('div', 'form-grid');

  var personInput = el('input');
  personInput.type = 'text';
  personInput.maxLength = 80;
  personInput.placeholder = "Person's name";
  personInput.autocomplete = 'off';
  if (isEdit) personInput.value = existing.person;
  var whoField = labeledField('Who do you owe?', personInput);
  grid.appendChild(whoField.wrap);

  var principalInput = el('input');
  principalInput.type = 'number';
  principalInput.min = '0.01';
  principalInput.step = '0.01';
  principalInput.inputMode = 'decimal';
  principalInput.placeholder = '0.00';
  if (isEdit) principalInput.value = centsToDecimalString(existing.principalCents);
  var principalField = labeledField('Principal amount', principalInput);

  var currencySelect = el('select');
  CURRENCIES.forEach(function (code) {
    var opt = el('option', null, code);
    opt.value = code;
    currencySelect.appendChild(opt);
  });
  if (isEdit && CURRENCIES.indexOf(existing.currency) === -1) {
    var extra = el('option', null, existing.currency);
    extra.value = existing.currency;
    currencySelect.appendChild(extra);
  }
  currencySelect.value = isEdit ? existing.currency : 'GBP';
  var currencyField = labeledField('Currency', currencySelect);

  var amountRow = el('div', 'form-row-amount');
  amountRow.appendChild(principalField.wrap);
  amountRow.appendChild(currencyField.wrap);
  grid.appendChild(amountRow);

  var startInput = el('input');
  startInput.type = 'date';
  startInput.value = isEdit ? existing.startDate : todayISO();
  var startField = labeledField('Start date', startInput);

  var dueInput = el('input');
  dueInput.type = 'date';
  if (isEdit && existing.dueDate) dueInput.value = existing.dueDate;
  var dueField = labeledField('Due date (optional)', dueInput);

  var dateRow = el('div', 'form-row-2');
  dateRow.appendChild(startField.wrap);
  dateRow.appendChild(dueField.wrap);
  grid.appendChild(dateRow);

  var noteInput = el('input');
  noteInput.type = 'text';
  noteInput.maxLength = 500;
  noteInput.placeholder = 'What was it for?';
  if (isEdit && existing.note) noteInput.value = existing.note;
  var noteField = labeledField('Note (optional)', noteInput);
  grid.appendChild(noteField.wrap);

  var selectedColor =
    isEdit && isValidCardColor(existing.color)
      ? existing.color
      : nextCardColor(state.debts);
  var swatches = el('div', 'color-swatches');
  var swatchButtons = [];
  CARD_COLORS.forEach(function (choice) {
    var swatch = el('button', 'color-swatch');
    swatch.type = 'button';
    swatch.style.backgroundColor = choice.value;
    swatch.setAttribute('aria-label', choice.name);
    swatch.setAttribute('aria-pressed', choice.value === selectedColor ? 'true' : 'false');
    if (choice.value === selectedColor) swatch.classList.add('is-selected');
    swatch.addEventListener('click', function () {
      selectedColor = choice.value;
      swatchButtons.forEach(function (btn) {
        var on = btn === swatch;
        btn.classList.toggle('is-selected', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
    swatchButtons.push(swatch);
    swatches.appendChild(swatch);
  });
  var colorField = labeledField('Card color', swatches);
  grid.appendChild(colorField.wrap);

  form.appendChild(grid);

  var actions = el('div', 'form-actions');
  var cancelBtn = el('button', 'btn-secondary', 'Cancel');
  cancelBtn.type = 'button';
  var saveBtn = el(
    'button',
    'btn-primary',
    isEdit ? 'Save changes' : 'Add debt',
  );
  saveBtn.type = 'submit';
  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);
  form.appendChild(actions);

  cancelBtn.addEventListener('click', function () {
    ui.debtForm = null;
    render();
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    [whoField, principalField, startField, dueField].forEach(clearFieldError);
    var firstBad = null;

    var person = personInput.value.trim();
    if (!person) {
      setFieldError(whoField, 'Enter the name of the person you owe.');
      firstBad = firstBad || personInput;
    }
    var principalCents = toCents(principalInput.value);
    if (principalCents === null) {
      setFieldError(
        principalField,
        'Enter the principal amount as a number above zero.',
      );
      firstBad = firstBad || principalInput;
    }
    var currency = currencySelect.value;
    var startDate = startInput.value;
    if (!startDate) {
      setFieldError(startField, 'Pick the date the debt started.');
      firstBad = firstBad || startInput;
    }
    var dueDate = dueInput.value || null;
    if (dueDate && startDate && dueDate < startDate) {
      setFieldError(dueField, 'The due date cannot be before the start date.');
      firstBad = firstBad || dueInput;
    }
    if (firstBad) {
      firstBad.focus();
      return;
    }

    var note = noteInput.value.trim();
    saveBtn.disabled = true;
    cancelBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    setTimeout(function () {
      if (isEdit) {
        existing.person = person;
        existing.principalCents = principalCents;
        existing.currency = currency;
        existing.startDate = startDate;
        existing.dueDate = dueDate;
        existing.note = note;
        existing.color = selectedColor;
        ui.debtForm = null;
        if (state.debts.length > 1) ui.openId = existing.id;
        commit();
      } else {
        state.debts.push({
          id: uid(),
          person: person,
          principalCents: principalCents,
          currency: currency,
          startDate: startDate,
          dueDate: dueDate,
          note: note,
          color: selectedColor,
          payments: [],
        });
        ui.singleFolded = true;
        ui.debtForm = null;
        commit();
      }
    }, 150);
  });

  return form;
}

function buildPaymentForm(debt, existing) {
  var isEdit = !!existing;
  var form = el('form', 'payment-form');
  form.setAttribute('novalidate', '');
  form.appendChild(
    el('h3', null, isEdit ? 'Edit payment' : 'Record a payment to ' + debt.person),
  );

  var grid = el('div', 'form-grid');

  var amountInput = el('input');
  amountInput.type = 'number';
  amountInput.min = '0';
  amountInput.step = '0.01';
  amountInput.inputMode = 'decimal';
  amountInput.placeholder = '0.00';
  /* The amount field starts EMPTY when adding a payment — never pre-filled. */
  if (isEdit) amountInput.value = centsToDecimalString(existing.amountCents);
  var amountField = labeledField('Amount (' + debt.currency + ')', amountInput);

  var dateInput = el('input');
  dateInput.type = 'date';
  dateInput.value = isEdit ? existing.paidDate : todayISO();
  var dateField = labeledField('Date paid', dateInput);

  var row = el('div', 'form-row-2');
  row.appendChild(amountField.wrap);
  row.appendChild(dateField.wrap);
  grid.appendChild(row);

  var noteInput = el('input');
  noteInput.type = 'text';
  noteInput.maxLength = 200;
  noteInput.placeholder = 'Cash, bank transfer…';
  if (isEdit && existing.note) noteInput.value = existing.note;
  var noteField = labeledField('Note (optional)', noteInput);
  grid.appendChild(noteField.wrap);

  form.appendChild(grid);

  var actions = el('div', 'form-actions');
  var cancelBtn = el('button', 'btn-secondary', 'Cancel');
  cancelBtn.type = 'button';
  var saveBtn = el(
    'button',
    'btn-primary',
    isEdit ? 'Save payment' : 'Record payment',
  );
  saveBtn.type = 'submit';
  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);
  form.appendChild(actions);

  cancelBtn.addEventListener('click', function () {
    ui.paymentForm = null;
    render();
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    [amountField, dateField].forEach(clearFieldError);
    var firstBad = null;

    var amountCents = toCents(amountInput.value);
    if (amountCents === null) {
      setFieldError(
        amountField,
        'Enter the payment amount as a number above zero.',
      );
      firstBad = firstBad || amountInput;
    }
    var paidDate = dateInput.value;
    if (!paidDate) {
      setFieldError(dateField, 'Pick the date this payment was made.');
      firstBad = firstBad || dateInput;
    }
    if (firstBad) {
      firstBad.focus();
      return;
    }

    var note = noteInput.value.trim();
    saveBtn.disabled = true;
    cancelBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    setTimeout(function () {
      if (isEdit) {
        existing.amountCents = amountCents;
        existing.paidDate = paidDate;
        existing.note = note;
      } else {
        debt.payments.push({
          id: uid(),
          amountCents: amountCents,
          paidDate: paidDate,
          note: note,
        });
      }
      ui.paymentForm = null;
      commit();
    }, 150);
  });

  return form;
}

/* ---------------- Warnings before edit / delete ---------------- */

function confirmEditDebt(debt) {
  openWarningDialog({
    kind: 'edit',
    title: 'Edit this debt?',
    message:
      'You are about to edit the debt to ' +
      debt.person +
      ' (' +
      formatMoney(debt.principalCents, debt.currency) +
      '). Changing the person, the principal, or the dates changes the paid and remaining balances shown for this debt — continue only if you are sure.',
    confirmLabel: 'Yes, edit it',
    onConfirm: function () {
      ui.debtForm = { mode: 'edit', debtId: debt.id };
      render();
      var first = document.querySelector('.debt-form input');
      if (first) first.focus();
    },
  });
}

function confirmDeleteDebt(debt) {
  var n = debt.payments.length;
  openWarningDialog({
    kind: 'delete',
    title: 'Delete this debt?',
    message:
      'The whole debt to ' +
      debt.person +
      ' (' +
      formatMoney(debt.principalCents, debt.currency) +
      ') and all ' +
      n +
      ' recorded payment' +
      (n === 1 ? '' : 's') +
      ' will be permanently deleted. This cannot be undone.',
    confirmLabel: 'Yes, delete it',
    onConfirm: function () {
      state.debts = state.debts.filter(function (d) {
        return d.id !== debt.id;
      });
      ui.singleFolded = state.debts.length === 1;
      if (ui.openId === debt.id) ui.openId = null;
      delete ui.paymentsOpen[debt.id];
      if (ui.debtForm && ui.debtForm.debtId === debt.id) ui.debtForm = null;
      if (ui.paymentForm && ui.paymentForm.debtId === debt.id) {
        ui.paymentForm = null;
      }
      commit();
    },
  });
}

function confirmEditPayment(debt, payment) {
  openWarningDialog({
    kind: 'edit',
    title: 'Edit a recorded payment?',
    message:
      'This payment of ' +
      formatMoney(payment.amountCents, debt.currency) +
      ' was already recorded on ' +
      formatDate(payment.paidDate) +
      '. Editing a past payment changes the paid and remaining balances for this debt — continue only if you are sure.',
    confirmLabel: 'Yes, edit it',
    onConfirm: function () {
      ui.paymentForm = { debtId: debt.id, paymentId: payment.id };
      render();
      var first = document.querySelector('.payment-form input');
      if (first) first.focus();
    },
  });
}

function confirmDeletePayment(debt, payment) {
  openWarningDialog({
    kind: 'delete',
    title: 'Delete this payment?',
    message:
      'The payment of ' +
      formatMoney(payment.amountCents, debt.currency) +
      ' made on ' +
      formatDate(payment.paidDate) +
      ' will be permanently removed from the debt to ' +
      debt.person +
      ', and the amount still owed will go back up. This cannot be undone.',
    confirmLabel: 'Yes, delete it',
    onConfirm: function () {
      debt.payments = debt.payments.filter(function (p) {
        return p.id !== payment.id;
      });
      if (
        ui.paymentForm &&
        ui.paymentForm.paymentId === payment.id
      ) {
        ui.paymentForm = null;
      }
      commit();
    },
  });
}

/* ---------------- Import ---------------- */

function normaliseImport(data) {
  var list = Array.isArray(data) ? data : data && data.debts;
  if (!Array.isArray(list)) return null;
  if (!list.every(isValidDebt)) return null;
  return list.map(normaliseDebt);
}

function applyRestoredDebts(debts) {
  state = { debts: debts };
  ui.openId = null;
  ui.singleFolded = debts.length === 1;
  ui.paymentsOpen = {};
  ui.debtForm = null;
  ui.paymentForm = null;
  commit();
}

/* "This backup contains … Restoring it will permanently replace …" */
function restoreBackupMessage(debts) {
  var currentCount = state.debts.length;
  var replaced =
    'the ' +
    currentCount +
    (currentCount === 1 ? ' debt' : ' debts') +
    ' currently in the app';
  if (debts.length === 0) {
    return (
      'This backup contains no debts. Restoring it will permanently replace ' +
      replaced +
      '. This cannot be undone.'
    );
  }
  var names = [];
  debts.forEach(function (debt) {
    if (names.indexOf(debt.person) === -1) names.push(debt.person);
  });
  var namesText = names.slice(0, 3).join(', ');
  if (names.length > 3) {
    namesText += ' and ' + (names.length - 3) + ' more';
  }
  var totals = totalsByCurrency(debts);
  var owed = Object.keys(totals)
    .sort(function (a, b) {
      return totals[b].remaining - totals[a].remaining;
    })
    .map(function (currency) {
      return formatMoney(totals[currency].remaining, currency) + ' still owed';
    })
    .join(' · ');
  return (
    'This backup contains ' +
    debts.length +
    (debts.length === 1 ? ' debt' : ' debts') +
    ' to ' +
    namesText +
    ' (' +
    owed +
    '). Restoring it will permanently replace ' +
    replaced +
    '. This cannot be undone.'
  );
}

/* Restoring replaces everything in the app, so when there is already
   data a warning first summarises the backup and asks to confirm.
   On an empty app nothing can be lost, so the backup just applies. */
function confirmRestoreBackup(debts) {
  if (state.debts.length === 0) {
    applyRestoredDebts(debts);
    return;
  }
  openWarningDialog({
    kind: 'delete',
    title: 'Restore this backup?',
    message: restoreBackupMessage(debts),
    confirmLabel: 'Yes, restore it',
    onConfirm: function () {
      applyRestoredDebts(debts);
    },
  });
}

importFile.addEventListener('change', function () {
  var file = importFile.files && importFile.files[0];
  importFile.value = '';
  if (!file) return;
  file
    .text()
    .then(function (text) {
      var data;
      try {
        data = JSON.parse(text);
      } catch (err) {
        throw new Error('not JSON');
      }
      var debts = normaliseImport(data);
      if (debts === null) throw new Error('bad format');
      confirmRestoreBackup(debts);
    })
    .catch(function () {
      showToastError('That file is not a valid Debt Tracker backup.');
    });
});

/* ---------------- Service worker ---------------- */

/* Only when served over HTTP(S) — never on file://, where a service
   worker cannot register. The app still works without it. */
if (
  'serviceWorker' in navigator &&
  (window.location.protocol === 'http:' || window.location.protocol === 'https:')
) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () {
      /* Offline support unavailable; the app still works. */
    });
  });
}

/* ---------------- Init ---------------- */

/* Starts EMPTY: loadState() returns { debts: [] } when nothing is saved.
   There is no seed data and no data file to fetch. */
state = loadState();
render();
initDriveBackup();
