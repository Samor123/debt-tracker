/* Debt Tracker — client-side app.
 *
 * Plain HTML/CSS/JS. No framework, no build step, no external
 * dependencies, no network calls at runtime.
 *
 * All data lives in localStorage on this device (key: debt-tracker-v1).
 * The app starts EMPTY: there is no seed data and no data file. The user
 * adds their own debts. A JSON backup is generated automatically after
 * every change and offered as a real file download (Blob + <a download>).
 */

'use strict';

var STORAGE_KEY = 'debt-tracker-v1';
var EXPORT_FILENAME = 'debt-tracker-backup.json';

/* Currency symbols. Anything else is shown as "CODE 123". */
var CURRENCY_SYMBOLS = {
  GBP: '£',
  USD: '$',
  EUR: '€',
  AED: 'AED ',
  SAR: 'SAR ',
};

var COMMON_CURRENCIES = ['GBP', 'USD', 'EUR', 'AED', 'SAR'];

/* ---------------- State ---------------- */

var state = { debts: [] };

/* Collapsed card ids. UI state only: kept in memory, never saved. */
var collapsedIds = {};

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

/* Whole amounts without trailing zeros. */
function formatMoney(cents, currency) {
  var value = cents / 100;
  var text = value.toLocaleString('en-GB', {
    minimumFractionDigits: 0,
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

function el(tag, className, text) {
  var node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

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

function normaliseDebt(d) {
  return {
    id: typeof d.id === 'string' && d.id ? d.id : uid(),
    person: String(d.person).trim(),
    principalCents: Math.round(d.principalCents),
    currency: String(d.currency).trim().toUpperCase(),
    startDate: d.startDate,
    dueDate: typeof d.dueDate === 'string' && d.dueDate ? d.dueDate : null,
    note: typeof d.note === 'string' ? d.note : '',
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

function percentPaid(debt) {
  if (debt.principalCents <= 0) return 0;
  return Math.min(100, Math.round((paidCents(debt) / debt.principalCents) * 100));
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

/* Newest payment first. */
function sortedPayments(debt) {
  return debt.payments.slice().sort(function (a, b) {
    return String(b.paidDate || '').localeCompare(String(a.paidDate || ''));
  });
}

function dueBadge(debt) {
  if (isSettled(debt)) return { cls: 'badge-settled', text: 'Settled' };
  if (!debt.dueDate) return null;
  var today = todayISO();
  if (debt.dueDate < today) return { cls: 'badge-overdue', text: 'Overdue' };
  var diffDays =
    (new Date(debt.dueDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000;
  if (diffDays <= 7) return { cls: 'badge-due-soon', text: 'Due soon' };
  return { cls: 'badge-due', text: 'Due ' + formatDate(debt.dueDate) };
}

/* ---------------- DOM references ---------------- */

var totalsEl = document.getElementById('totals');
var debtsListEl = document.getElementById('debts-list');
var emptyStateEl = document.getElementById('empty-state');
var modalRoot = document.getElementById('modal-root');
var menuRoot = document.getElementById('menu-root');
var exportLink = document.getElementById('export-link');
var exportNotice = document.getElementById('export-notice');
var exportUpdatedAt = document.getElementById('export-updated-at');
var importBtn = document.getElementById('import-btn');
var importFile = document.getElementById('import-file');
var copyJsonBtn = document.getElementById('copy-json-btn');
var addDebtBtn = document.getElementById('add-debt-btn');

var currentExportUrl = null;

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

/* Regenerates the backup after every change. The link is a real file
   download (Blob + <a download>), which works on a real HTTPS host. */
function refreshExport(notice) {
  var json = exportJSON();
  var blob = new Blob([json], { type: 'application/json' });
  if (currentExportUrl) URL.revokeObjectURL(currentExportUrl);
  currentExportUrl = URL.createObjectURL(blob);
  exportLink.href = currentExportUrl;
  exportLink.setAttribute('download', EXPORT_FILENAME);
  exportUpdatedAt.textContent = new Date().toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  if (notice) {
    exportNotice.textContent = notice;
    exportNotice.style.color = '';
  }
}

function setNotice(text, isError) {
  exportNotice.textContent = text;
  exportNotice.style.color = isError ? 'var(--red)' : '';
}

/* Runs after any data change: save, re-render, refresh the backup. */
function commit(notice) {
  saveState();
  render();
  refreshExport(notice || 'Backup updated just now.');
}

/* ---------------- Rendering ---------------- */

function render() {
  renderTotals();
  renderDebts();
  emptyStateEl.hidden = state.debts.length !== 0;
}

function renderTotals() {
  totalsEl.replaceChildren();
  totalsEl.appendChild(el('h2', null, 'Totals'));

  if (state.debts.length === 0) {
    var note = el('p', null, 'No debts yet.');
    note.style.color = 'var(--muted)';
    note.style.margin = '0';
    totalsEl.appendChild(note);
    return;
  }

  var remainingByCurrency = {};
  var paidByCurrency = {};
  state.debts.forEach(function (debt) {
    var rem = remainingCents(debt);
    var paid = paidCents(debt);
    remainingByCurrency[debt.currency] =
      (remainingByCurrency[debt.currency] || 0) + rem;
    paidByCurrency[debt.currency] = (paidByCurrency[debt.currency] || 0) + paid;
  });

  Object.keys(remainingByCurrency)
    .sort()
    .forEach(function (currency) {
      var row = el('div', 'total-row total-remaining');
      row.appendChild(el('span', 'label', 'Total remaining · ' + currency));
      row.appendChild(
        el('span', 'value', formatMoney(remainingByCurrency[currency], currency)),
      );
      totalsEl.appendChild(row);
    });

  Object.keys(paidByCurrency)
    .sort()
    .forEach(function (currency) {
      var row = el('div', 'total-row total-paid');
      row.appendChild(el('span', 'label', 'Total paid · ' + currency));
      row.appendChild(
        el('span', 'value', formatMoney(paidByCurrency[currency], currency)),
      );
      totalsEl.appendChild(row);
    });
}

function renderDebts() {
  debtsListEl.replaceChildren();
  var debts = sortedDebts();
  var collapsible = debts.length > 1;
  debts.forEach(function (debt) {
    debtsListEl.appendChild(buildDebtCard(debt, collapsible));
  });
}

function buildDebtCard(debt, collapsible) {
  var settled = isSettled(debt);
  var collapsed = !!collapsedIds[debt.id];

  var card = el('article', 'debt-card');
  if (collapsed) card.classList.add('collapsed');
  if (settled) card.classList.add('settled');

  /* Header: tap to collapse (only when there is more than one debt). */
  var header = el('div', 'debt-header');
  if (collapsible) {
    header.setAttribute('role', 'button');
    header.setAttribute('tabindex', '0');
    header.setAttribute(
      'aria-expanded',
      collapsed ? 'false' : 'true',
    );
    header.addEventListener('click', function () {
      toggleCollapse(debt.id);
    });
    header.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleCollapse(debt.id);
      }
    });
  }

  var chevron = el('span', 'chevron', '▾');
  chevron.setAttribute('aria-hidden', 'true');
  if (!collapsible) chevron.style.visibility = 'hidden';
  header.appendChild(chevron);

  header.appendChild(el('span', 'person', debt.person));

  var headerRemaining = el(
    'span',
    'header-remaining',
    settled
      ? 'Settled'
      : formatMoney(remainingCents(debt), debt.currency),
  );
  header.appendChild(headerRemaining);

  var menuBtn = el('button', 'menu-btn', '⋮');
  menuBtn.type = 'button';
  menuBtn.setAttribute('aria-label', 'Options for debt to ' + debt.person);
  menuBtn.addEventListener('click', function (event) {
    event.stopPropagation();
    openMenu(menuBtn, [
      {
        label: 'Edit debt',
        onClick: function () {
          confirmEditDebt(debt);
        },
      },
      {
        label: 'Delete debt',
        danger: true,
        onClick: function () {
          confirmDeleteDebt(debt);
        },
      },
    ]);
  });
  header.appendChild(menuBtn);

  card.appendChild(header);

  /* Body. */
  var body = el('div', 'debt-body');

  var badge = dueBadge(debt);
  if (badge) body.appendChild(el('span', 'badge ' + badge.cls, badge.text));

  var grid = el('div', 'money-grid');
  grid.appendChild(moneyCell('Principal', formatMoney(debt.principalCents, debt.currency), ''));
  grid.appendChild(
    moneyCell('Paid', formatMoney(paidCents(debt), debt.currency), 'paid'),
  );
  grid.appendChild(
    moneyCell(
      'Remaining',
      formatMoney(remainingCents(debt), debt.currency),
      'remaining',
    ),
  );
  body.appendChild(grid);

  var pct = percentPaid(debt);
  var progressWrap = el('div', 'progress-wrap');
  var progressMeta = el('div', 'progress-meta');
  progressMeta.appendChild(el('strong', null, pct + '% paid'));
  progressMeta.appendChild(
    el(
      'span',
      null,
      settled
        ? 'Settled'
        : formatMoney(remainingCents(debt), debt.currency) + ' left',
    ),
  );
  progressWrap.appendChild(progressMeta);
  var track = el('div', 'progress-track');
  var fill = el('div', 'progress-fill');
  fill.style.width = pct + '%';
  track.appendChild(fill);
  progressWrap.appendChild(track);
  body.appendChild(progressWrap);

  var meta = el('div', 'debt-meta');
  meta.appendChild(el('p', null, 'Started ' + formatDate(debt.startDate)));
  if (debt.dueDate) {
    meta.appendChild(el('p', null, 'Due ' + formatDate(debt.dueDate)));
  }
  body.appendChild(meta);

  if (debt.note) body.appendChild(el('p', 'debt-note', debt.note));

  var paymentsTitle = el(
    'h3',
    'payments-title',
    'Payments (' + debt.payments.length + ')',
  );
  body.appendChild(paymentsTitle);

  sortedPayments(debt).forEach(function (payment) {
    body.appendChild(buildPaymentRow(debt, payment));
  });

  var addPaymentBtn = el('button', 'btn btn-ghost add-payment-btn', '+ Add payment');
  addPaymentBtn.type = 'button';
  addPaymentBtn.addEventListener('click', function () {
    openPaymentForm(debt, null);
  });
  body.appendChild(addPaymentBtn);

  card.appendChild(body);
  return card;
}

function moneyCell(label, value, modifier) {
  var cell = el('div', 'money-cell' + (modifier ? ' ' + modifier : ''));
  cell.appendChild(el('div', 'money-label', label));
  cell.appendChild(el('div', 'money-value', value));
  return cell;
}

function buildPaymentRow(debt, payment) {
  var row = el('div', 'payment-row');
  row.appendChild(
    el('span', 'pay-amount', formatMoney(payment.amountCents, debt.currency)),
  );
  row.appendChild(el('span', 'pay-date', formatDate(payment.paidDate)));
  if (payment.note) row.appendChild(el('span', 'pay-note', payment.note));

  var menuBtn = el('button', 'menu-btn', '⋮');
  menuBtn.type = 'button';
  menuBtn.setAttribute('aria-label', 'Options for this payment');
  menuBtn.addEventListener('click', function (event) {
    event.stopPropagation();
    openMenu(menuBtn, [
      {
        label: 'Edit payment',
        onClick: function () {
          confirmEditPayment(debt, payment);
        },
      },
      {
        label: 'Delete payment',
        danger: true,
        onClick: function () {
          confirmDeletePayment(debt, payment);
        },
      },
    ]);
  });
  row.appendChild(menuBtn);
  return row;
}

function toggleCollapse(debtId) {
  if (collapsedIds[debtId]) delete collapsedIds[debtId];
  else collapsedIds[debtId] = true;
  renderDebts();
}

/* ---------------- Three-dot menu ---------------- */

var menuCleanup = null;

function closeMenu() {
  menuRoot.replaceChildren();
  if (menuCleanup) {
    menuCleanup();
    menuCleanup = null;
  }
}

function openMenu(anchorBtn, items) {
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
  menuRoot.appendChild(menu);

  /* Position under the button, clamped to the viewport. */
  var rect = anchorBtn.getBoundingClientRect();
  var menuWidth = menu.offsetWidth || 170;
  var left = Math.max(
    8,
    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8),
  );
  var top = rect.bottom + 4;
  if (top + menu.offsetHeight > window.innerHeight - 8) {
    top = Math.max(8, rect.top - menu.offsetHeight - 4);
  }
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';

  var onDocClick = function (event) {
    if (!menu.contains(event.target) && event.target !== anchorBtn) closeMenu();
  };
  var onKey = function (event) {
    if (event.key === 'Escape') closeMenu();
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);
  menuCleanup = function () {
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKey);
  };
}

/* ---------------- Modals ---------------- */

/* A strong, centred, coloured warning shown BEFORE any edit or delete.
   Edit and delete get the same treatment: an icon, a clear question, and
   an explicit confirm button. Nothing is changed until the user confirms. */
function openWarning(options) {
  closeModal();
  var overlay = el('div', 'modal-overlay');
  var modal = el(
    'div',
    'modal modal-warning ' + (options.kind === 'delete' ? 'warn-delete' : 'warn-edit'),
  );

  var icon = el('div', 'warn-icon', options.kind === 'delete' ? '!' : '✎');
  icon.setAttribute('aria-hidden', 'true');
  modal.appendChild(icon);
  modal.appendChild(el('h2', null, options.title));

  var body = el('p', 'warn-body');
  options.bodyParts.forEach(function (part) {
    if (typeof part === 'string') body.appendChild(document.createTextNode(part));
    else body.appendChild(el('strong', null, part.strong));
  });
  modal.appendChild(body);

  var actions = el('div', 'modal-actions');
  var cancelBtn = el('button', 'btn btn-ghost', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', closeModal);
  var confirmBtn = el(
    'button',
    'btn ' + (options.kind === 'delete' ? 'btn-danger' : 'btn-warn'),
    options.confirmLabel,
  );
  confirmBtn.type = 'button';
  confirmBtn.addEventListener('click', function () {
    closeModal();
    options.onConfirm();
  });
  actions.appendChild(cancelBtn);
  actions.appendChild(confirmBtn);
  modal.appendChild(actions);

  overlay.appendChild(modal);
  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) closeModal();
  });
  modalRoot.appendChild(overlay);
  confirmBtn.focus();
}

function closeModal() {
  modalRoot.replaceChildren();
}

document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape') closeModal();
});

function formField(labelText, input, hint) {
  var wrap = el('div', 'form-field');
  var label = el('label', null, labelText);
  wrap.appendChild(label);
  wrap.appendChild(input);
  if (hint) wrap.appendChild(el('div', 'hint', hint));
  return wrap;
}

function showFormError(box, message) {
  box.textContent = message;
  box.classList.add('show');
}

function openFormModal(title, sub, buildFields, onSave) {
  closeModal();
  var overlay = el('div', 'modal-overlay');
  var modal = el('div', 'modal');
  modal.appendChild(el('h2', null, title));
  if (sub) modal.appendChild(el('p', 'modal-sub', sub));

  var errorBox = el('div', 'form-error');
  errorBox.setAttribute('role', 'alert');
  modal.appendChild(errorBox);

  var fields = buildFields();
  fields.forEach(function (node) {
    modal.appendChild(node);
  });

  var actions = el('div', 'modal-actions');
  var cancelBtn = el('button', 'btn btn-ghost', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', closeModal);
  var saveBtn = el('button', 'btn btn-primary', 'Save');
  saveBtn.type = 'button';
  saveBtn.addEventListener('click', function () {
    onSave(errorBox);
  });
  actions.appendChild(cancelBtn);
  actions.appendChild(saveBtn);
  modal.appendChild(actions);

  overlay.appendChild(modal);
  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) closeModal();
  });
  modalRoot.appendChild(overlay);

  var firstInput = modal.querySelector('input, textarea, select');
  if (firstInput) firstInput.focus();
}

/* ---------------- Debt form (add / edit) ---------------- */

function openDebtForm(existing) {
  var isEdit = !!existing;
  var personInput = el('input');
  personInput.type = 'text';
  personInput.maxLength = 80;
  personInput.placeholder = 'e.g. the person you owe';
  personInput.autocomplete = 'off';
  if (isEdit) personInput.value = existing.person;

  var principalInput = el('input');
  principalInput.type = 'number';
  principalInput.min = '0.01';
  principalInput.step = '0.01';
  principalInput.inputMode = 'decimal';
  principalInput.placeholder = 'Total amount owed';
  if (isEdit) principalInput.value = centsToDecimalString(existing.principalCents);

  var currencyInput = el('input');
  currencyInput.type = 'text';
  currencyInput.setAttribute('list', 'currency-list');
  currencyInput.maxLength = 10;
  currencyInput.autocomplete = 'off';
  currencyInput.value = isEdit ? existing.currency : 'GBP';

  var startInput = el('input');
  startInput.type = 'date';
  startInput.value = isEdit ? existing.startDate : todayISO();

  var dueInput = el('input');
  dueInput.type = 'date';
  if (isEdit && existing.dueDate) dueInput.value = existing.dueDate;

  var noteInput = el('textarea');
  noteInput.rows = 2;
  noteInput.maxLength = 500;
  noteInput.placeholder = 'Optional note';
  if (isEdit && existing.note) noteInput.value = existing.note;

  openFormModal(
    isEdit ? 'Edit debt' : 'Add a debt',
    isEdit
      ? 'Change the details of this debt.'
      : 'Record money you owe to someone.',
    function () {
      return [
        formField('Person', personInput),
        formField('Principal amount', principalInput, 'The total amount owed.'),
        formField('Currency', currencyInput, 'GBP, USD, EUR, AED, SAR, or any code.'),
        formField('Start date', startInput),
        formField('Due date (optional)', dueInput),
        formField('Note (optional)', noteInput),
      ];
    },
    function (errorBox) {
      var person = personInput.value.trim();
      if (!person) {
        showFormError(errorBox, 'Please enter the person’s name.');
        return;
      }
      var principalCents = toCents(principalInput.value);
      if (principalCents === null) {
        showFormError(errorBox, 'Please enter a valid principal amount above zero.');
        return;
      }
      var currency = currencyInput.value.trim().toUpperCase();
      if (!currency) {
        showFormError(errorBox, 'Please enter a currency.');
        return;
      }
      var startDate = startInput.value;
      if (!startDate) {
        showFormError(errorBox, 'Please choose a start date.');
        return;
      }
      var dueDate = dueInput.value || null;
      if (dueDate && dueDate < startDate) {
        showFormError(errorBox, 'The due date cannot be before the start date.');
        return;
      }

      if (isEdit) {
        existing.person = person;
        existing.principalCents = principalCents;
        existing.currency = currency;
        existing.startDate = startDate;
        existing.dueDate = dueDate;
        existing.note = noteInput.value.trim();
        closeModal();
        commit('Debt updated. Backup updated just now.');
      } else {
        state.debts.push({
          id: uid(),
          person: person,
          principalCents: principalCents,
          currency: currency,
          startDate: startDate,
          dueDate: dueDate,
          note: noteInput.value.trim(),
          payments: [],
        });
        closeModal();
        commit('Debt added. Backup updated just now.');
      }
    },
  );
}

/* ---------------- Payment form (add / edit) ---------------- */

function openPaymentForm(debt, existing) {
  var isEdit = !!existing;

  var amountInput = el('input');
  amountInput.type = 'number';
  amountInput.min = '0.01';
  amountInput.step = '0.01';
  amountInput.inputMode = 'decimal';
  amountInput.placeholder = 'Amount';
  /* The amount field starts EMPTY when adding a payment — never pre-filled. */
  if (isEdit) amountInput.value = centsToDecimalString(existing.amountCents);

  var dateInput = el('input');
  dateInput.type = 'date';
  dateInput.value = isEdit ? existing.paidDate : todayISO();

  var noteInput = el('input');
  noteInput.type = 'text';
  noteInput.maxLength = 200;
  noteInput.placeholder = 'Optional note';
  if (isEdit && existing.note) noteInput.value = existing.note;

  openFormModal(
    isEdit ? 'Edit payment' : 'Add a payment',
    'Payment to ' + debt.person + ' — ' + formatMoney(debt.principalCents, debt.currency) + ' owed in total.',
    function () {
      return [
        formField('Amount (' + debt.currency + ')', amountInput),
        formField('Date', dateInput),
        formField('Note (optional)', noteInput),
      ];
    },
    function (errorBox) {
      var amountCents = toCents(amountInput.value);
      if (amountCents === null) {
        showFormError(errorBox, 'Please enter a valid amount above zero.');
        return;
      }
      var paidDate = dateInput.value;
      if (!paidDate) {
        showFormError(errorBox, 'Please choose a date.');
        return;
      }
      if (isEdit) {
        existing.amountCents = amountCents;
        existing.paidDate = paidDate;
        existing.note = noteInput.value.trim();
        closeModal();
        commit('Payment updated. Backup updated just now.');
      } else {
        debt.payments.push({
          id: uid(),
          amountCents: amountCents,
          paidDate: paidDate,
          note: noteInput.value.trim(),
        });
        closeModal();
        commit('Payment added. Backup updated just now.');
      }
    },
  );
}

/* ---------------- Warnings before edit / delete ---------------- */

function confirmEditDebt(debt) {
  openWarning({
    kind: 'edit',
    title: 'Edit this debt?',
    bodyParts: [
      'You are about to change the debt to ',
      { strong: debt.person },
      ' (',
      { strong: formatMoney(debt.principalCents, debt.currency) },
      '). Check the new details carefully before saving.',
    ],
    confirmLabel: 'Continue to edit',
    onConfirm: function () {
      openDebtForm(debt);
    },
  });
}

function confirmDeleteDebt(debt) {
  openWarning({
    kind: 'delete',
    title: 'Delete this debt?',
    bodyParts: [
      'This will permanently delete the debt to ',
      { strong: debt.person },
      ' (',
      { strong: formatMoney(debt.principalCents, debt.currency) },
      ') and all of its ',
      { strong: String(debt.payments.length) },
      ' recorded payment(s). This cannot be undone.',
    ],
    confirmLabel: 'Delete',
    onConfirm: function () {
      state.debts = state.debts.filter(function (d) {
        return d.id !== debt.id;
      });
      delete collapsedIds[debt.id];
      commit('Debt deleted. Backup updated just now.');
    },
  });
}

function confirmEditPayment(debt, payment) {
  openWarning({
    kind: 'edit',
    title: 'Edit this payment?',
    bodyParts: [
      'You are about to change a payment of ',
      { strong: formatMoney(payment.amountCents, debt.currency) },
      ' on ',
      { strong: formatDate(payment.paidDate) },
      ' to ',
      { strong: debt.person },
      '. Check the new details carefully before saving.',
    ],
    confirmLabel: 'Continue to edit',
    onConfirm: function () {
      openPaymentForm(debt, payment);
    },
  });
}

function confirmDeletePayment(debt, payment) {
  openWarning({
    kind: 'delete',
    title: 'Delete this payment?',
    bodyParts: [
      'This will permanently delete the payment of ',
      { strong: formatMoney(payment.amountCents, debt.currency) },
      ' on ',
      { strong: formatDate(payment.paidDate) },
      ' to ',
      { strong: debt.person },
      '. This cannot be undone.',
    ],
    confirmLabel: 'Delete',
    onConfirm: function () {
      debt.payments = debt.payments.filter(function (p) {
        return p.id !== payment.id;
      });
      commit('Payment deleted. Backup updated just now.');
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

importBtn.addEventListener('click', function () {
  importFile.click();
});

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
      state = { debts: debts };
      collapsedIds = {};
      commit('Backup imported. Your backup is up to date.');
    })
    .catch(function () {
      setNotice('That file is not a valid Debt Tracker backup.', true);
    });
});

/* ---------------- Copy JSON ---------------- */

copyJsonBtn.addEventListener('click', function () {
  var json = exportJSON();
  function done(ok) {
    setNotice(
      ok
        ? 'Backup JSON copied to clipboard.'
        : 'Copy failed — use the download link instead.',
      !ok,
    );
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(json).then(
      function () {
        done(true);
      },
      function () {
        fallbackCopy(json, done);
      },
    );
  } else {
    fallbackCopy(json, done);
  }
});

function fallbackCopy(text, done) {
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  var ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (err) {
    ok = false;
  }
  document.body.removeChild(ta);
  done(ok);
}

/* ---------------- Currency suggestions ---------------- */

(function addCurrencyDatalist() {
  var list = document.createElement('datalist');
  list.id = 'currency-list';
  COMMON_CURRENCIES.forEach(function (code) {
    var option = document.createElement('option');
    option.value = code;
    list.appendChild(option);
  });
  document.body.appendChild(list);
})();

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
addDebtBtn.addEventListener('click', function () {
  openDebtForm(null);
});
render();
refreshExport();
