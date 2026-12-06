'use strict';

/* СтройУчёт — этап 2: клиенты, заказы, деньги и прибыль.
   Данные хранятся в localStorage браузера. Резервная копия — файл .json. */

const STORAGE_KEY = 'stroyUchet.v1';
const BACKUP_AT_KEY = 'stroyUchet.lastBackupAt';
const CHANGE_AT_KEY = 'stroyUchet.lastChangeAt';
const FIRST_USE_KEY = 'stroyUchet.firstUseAt';
const REMINDER_DISMISS_KEY = 'stroyUchet.backupReminderDismissUntil';
const BACKUP_REMINDER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATUSES = ['Новый', 'В работе', 'Сдан', 'Оплачен', 'Отменён'];
const WORK_TYPES = ['Строительные работы', 'Благоустройство', 'Ремонт', 'Отделка', 'Прочее'];
const PAYMENT_KINDS = ['Аванс', 'Этап', 'Финал', 'Доплата', 'Прочее'];
const EXPENSE_CATEGORIES = ['Материалы', 'Техника', 'Транспорт', 'Бригада', 'Прочее'];
const STAGE_STATUSES = ['Не начат', 'В работе', 'Завершён'];
const PHOTO_KINDS = { before: 'До', after: 'После', other: 'Прочее' };
const PHOTO_MAX_SIDE = 1280;
const PHOTO_JPEG_QUALITY = 0.72;
const PHOTO_MAX_PER_ORDER = 30;
const STATUS_CLASS = {
  'Новый': 'new',
  'В работе': 'work',
  'Сдан': 'done',
  'Оплачен': 'paid',
  'Отменён': 'cancel'
};

const SETTINGS_FIELDS = [
  'orgName', 'orgInn', 'orgOgrn', 'orgAddress',
  'orgPhone', 'orgBank', 'orgSigner', 'orgSignerRole'
];

function defaultSettings() {
  const s = {};
  SETTINGS_FIELDS.forEach(f => { s[f] = ''; });
  return s;
}

function sanitizeSettings(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const s = defaultSettings();
  SETTINGS_FIELDS.forEach(f => {
    if (typeof src[f] === 'string') s[f] = src[f];
  });
  return s;
}

let state = { clients: [], orders: [], crews: [], workTemplates: [], seq: { order: 1 }, settings: defaultSettings() };
let storageOk = true;
let editingClientId = null;
let editingOrderId = null;
let moneyOrderId = null;

/* ---------- Мелкие помощники ---------- */

/* ---------- SVG-иконки (вместо эмодзи) ---------- */

const SVG_ICONS = {
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h4"/>',
  wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="4"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'
};

function iconSvg(name) {
  const body = SVG_ICONS[name] || SVG_ICONS.search;
  return '<svg class="svg-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    body + '</svg>';
}

function $(selector, root = document) { return root.querySelector(selector); }
function $$(selector, root = document) { return Array.from(root.querySelectorAll(selector)); }

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

const moneyFormat = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', maximumFractionDigits: 0
});

const moneyFormatPrecise = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB',
  minimumFractionDigits: 2, maximumFractionDigits: 2
});

function fmtMoney(value) {
  const num = Number(value) || 0;
  // Копейки показываем только если они есть, чтобы не скрывать дробные суммы.
  const hasCents = Math.abs(num - Math.round(num)) > 0.000001;
  return hasCents ? moneyFormatPrecise.format(num) : moneyFormat.format(num);
}

function fmtDate(value) {
  if (!value) return '—';
  const parts = String(value).split('-');
  if (parts.length !== 3) return String(value);
  return parts[2] + '.' + parts[1] + '.' + parts[0];
}

function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

function parseISODate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(year, month - 1, day);
  if (isNaN(d.getTime())) return null;
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

function daysUntil(value) {
  const date = parseISODate(value);
  if (!date) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((date - today) / 86400000);
}

function daysText(n) {
  return Math.abs(n) + ' ' + plural(Math.abs(n), 'день', 'дня', 'дней');
}

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

function clientName(id) {
  const c = state.clients.find(x => x.id === id);
  return c ? c.name : 'Клиент удалён';
}

function statusClass(status) {
  return STATUS_CLASS[status] || 'new';
}

function paymentRing(order) {
  const m = orderMoney(order);
  const pct = m.contract > 0 ? Math.min(100, Math.round((m.paid / m.contract) * 100)) : 0;
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const filled = circumference * pct / 100;
  return '<span class="pay-ring" title="Оплачено ' + pct + '%">' +
    '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">' +
      '<circle cx="32" cy="32" r="' + r + '" fill="none" stroke="#dce7dd" stroke-width="7"/>' +
      '<circle cx="32" cy="32" r="' + r + '" fill="none" stroke="#0f7a4f" stroke-width="7" ' +
        'stroke-linecap="round" stroke-dasharray="' + filled.toFixed(1) + ' ' + (circumference - filled).toFixed(1) + '" transform="rotate(-90 32 32)"/>' +
      '<text x="32" y="37" text-anchor="middle" font-size="14" font-weight="700" fill="#0a3d2f">' + pct + '%</text>' +
    '</svg></span>';
}

function nextOrderNumber() {
  const n = Number(state.seq && state.seq.order) || (state.orders.length + 1);
  return String(n).padStart(3, '0');
}

function showError(selector, message) {
  const el = $(selector);
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

function hideError(selector) {
  const el = $(selector);
  if (el) el.hidden = true;
}

/* ---------- Проверка и нормализация данных ---------- */

function sanitizePayments(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPlainObject).map(p => ({
    id: (typeof p.id === 'string' && p.id) ? p.id : uid(),
    date: typeof p.date === 'string' ? p.date.slice(0, 10) : '',
    amount: Math.max(0, Number(p.amount) || 0),
    kind: PAYMENT_KINDS.includes(p.kind) ? p.kind : PAYMENT_KINDS[0],
    note: typeof p.note === 'string' ? p.note : '',
    createdAt: Number(p.createdAt) || Date.now()
  }));
}

function sanitizeExpenses(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPlainObject).map(e => ({
    id: (typeof e.id === 'string' && e.id) ? e.id : uid(),
    date: typeof e.date === 'string' ? e.date.slice(0, 10) : '',
    amount: Math.max(0, Number(e.amount) || 0),
    category: EXPENSE_CATEGORIES.includes(e.category) ? e.category : EXPENSE_CATEGORIES[0],
    note: typeof e.note === 'string' ? e.note : '',
    createdAt: Number(e.createdAt) || Date.now()
  }));
}

function sanitizePhotos(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(p => isPlainObject(p) && typeof p.dataUrl === 'string' &&
      /^data:image\/(jpeg|jpg|png|webp);base64,/.test(p.dataUrl))
    .map(p => ({
      id: (typeof p.id === 'string' && p.id) ? p.id : uid(),
      dataUrl: p.dataUrl,
      kind: (p.kind === 'before' || p.kind === 'after') ? p.kind : 'other',
      createdAt: Number(p.createdAt) || Date.now()
    }));
}

function sanitizeStages(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPlainObject).map(s => ({
    id: (typeof s.id === 'string' && s.id) ? s.id : uid(),
    name: String(s.name ?? '').trim() || 'Этап',
    amount: Math.max(0, Number(s.amount) || 0),
    status: STAGE_STATUSES.includes(s.status) ? s.status : STAGE_STATUSES[0],
    createdAt: Number(s.createdAt) || Date.now()
  }));
}

function sanitizeCrews(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPlainObject).map(c => ({
    id: (typeof c.id === 'string' && c.id) ? c.id : uid(),
    name: String(c.name ?? '').trim() || 'Бригада',
    contact: String(c.contact ?? ''),
    note: String(c.note ?? ''),
    createdAt: Number(c.createdAt) || Date.now()
  }));
}

function sanitizeWorkTemplates(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPlainObject).map(t => ({
    id: (typeof t.id === 'string' && t.id) ? t.id : uid(),
    name: String(t.name ?? '').trim() || 'Работа',
    workType: WORK_TYPES.includes(t.workType) ? t.workType : WORK_TYPES[0],
    amount: Math.max(0, Number(t.amount) || 0),
    crew: String(t.crew ?? ''),
    note: String(t.note ?? ''),
    createdAt: Number(t.createdAt) || Date.now()
  }));
}

function sanitizeState(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const clients = Array.isArray(src.clients)
    ? src.clients.filter(isPlainObject).map(c => ({
        id: (typeof c.id === 'string' && c.id) ? c.id : uid(),
        name: String(c.name ?? '').trim() || 'Без имени',
        phone: String(c.phone ?? ''),
        address: String(c.address ?? ''),
        note: String(c.note ?? ''),
        createdAt: Number(c.createdAt) || Date.now()
      }))
    : [];

  const orders = Array.isArray(src.orders)
    ? src.orders.filter(isPlainObject).map(o => ({
        id: (typeof o.id === 'string' && o.id) ? o.id : uid(),
        number: String(o.number ?? ''),
        clientId: String(o.clientId ?? ''),
        object: String(o.object ?? ''),
        workType: String(o.workType ?? WORK_TYPES[0]),
        amount: Math.max(0, Number(o.amount) || 0),
        contractNo: String(o.contractNo ?? ''),
        crew: String(o.crew ?? ''),
        startDate: String(o.startDate ?? ''),
        endDate: String(o.endDate ?? ''),
        status: STATUSES.includes(o.status) ? o.status : 'Новый',
        crewAmount: Math.max(0, Number(o.crewAmount) || 0),
        note: String(o.note ?? ''),
        createdAt: Number(o.createdAt) || Date.now(),
        payments: sanitizePayments(o.payments),
        expenses: sanitizeExpenses(o.expenses),
        photos: sanitizePhotos(o.photos),
        stages: sanitizeStages(o.stages)
      }))
    : [];

  let maxNumber = 0;
  orders.forEach(o => {
    const n = parseInt(o.number, 10);
    if (Number.isFinite(n)) maxNumber = Math.max(maxNumber, n);
  });

  const seqOrder = Math.max(Number(src.seq && src.seq.order) || 1, maxNumber + 1);
  return { clients, orders, crews: sanitizeCrews(src.crews), workTemplates: sanitizeWorkTemplates(src.workTemplates), seq: { order: seqOrder }, settings: sanitizeSettings(src.settings) };
}

/* ---------- Хранилище ---------- */

function load() {
  try {
    const probe = '__stroy_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
  } catch (e) {
    storageOk = false;
    return;
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (isPlainObject(data)) state = sanitizeState(data);
  } catch (e) {
    console.warn('Не удалось прочитать сохранённые данные:', e);
  }
}

function save() {
  if (!storageOk) return false;
  try {
    const now = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.setItem(CHANGE_AT_KEY, String(now));
    if (!localStorage.getItem(FIRST_USE_KEY)) {
      localStorage.setItem(FIRST_USE_KEY, String(now));
    }

    // Отправляем в облако, если пользователь вошёл (не при применении облачных данных).
    if (cloudEnabled() && cloudGetSession() && !cloudApplyingRemote) {
      cloudSaveState(state)
        .then(ok => { cloudOnline = ok; renderCloudStatus(); })
        .catch(() => { cloudOnline = false; renderCloudStatus(); });
    }
    return true;
  } catch (e) {
    storageOk = false;
    showStorageWarning();
    return false;
  }
}

/* ---------- Напоминание о резервной копии ---------- */

function readTs(key) {
  const n = Number(localStorage.getItem(key));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function updateBackupReminder() {
  const box = $('#backup-reminder');
  if (!box) return;

  const hasData = state.clients.length > 0 || state.orders.length > 0;
  if (!hasData || !storageOk) {
    box.hidden = true;
    return;
  }

  const now = Date.now();
  const lastBackup = readTs(BACKUP_AT_KEY);
  const lastChange = readTs(CHANGE_AT_KEY);
  const firstUse = readTs(FIRST_USE_KEY);
  const dismissUntil = readTs(REMINDER_DISMISS_KEY);

  // Точка отсчёта: последняя копия, а если её не было — начало работы с данными.
  const reference = lastBackup || firstUse;
  const changedAfterBackup = lastChange > lastBackup;
  const overdue = reference && (now - reference > BACKUP_REMINDER_DAYS * DAY_MS);
  const dismissed = dismissUntil && now < dismissUntil;

  if (!overdue || !changedAfterBackup || dismissed) {
    box.hidden = true;
    return;
  }

  $('#backup-reminder-text').textContent = lastBackup
    ? 'С последней резервной копии прошло больше недели, и данные менялись. Скачайте свежую копию.'
    : 'Вы работаете больше недели, но резервной копии ещё не было. Скачайте её на всякий случай.';
  box.hidden = false;
}

function dismissBackupReminder() {
  try {
    localStorage.setItem(REMINDER_DISMISS_KEY, String(Date.now() + DAY_MS));
  } catch (e) {}
  updateBackupReminder();
}

function showStorageWarning() {
  const el = $('#storage-warning');
  if (el) el.hidden = false;
}

/* ---------- Денежные расчёты ---------- */

function orderMoney(order) {
  const payments = order.payments || [];
  const expenses = order.expenses || [];
  const contract = Number(order.amount) || 0;
  const paid = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const spent = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  return {
    contract: contract,
    paid: paid,
    spent: spent,
    debt: contract - paid,
    profit: contract - spent,
    cash: paid - spent,
    margin: contract > 0 ? ((contract - spent) / contract) * 100 : null
  };
}

/* ---------- Отрисовка ---------- */

function renderAll() {
  renderClients();
  renderOrders();
  renderMoney();
  renderReports();
  renderCrews();
  fillCrewSuggestions();
  updateBackupReminder();
}

function renderStats() {
  const total = state.orders.length;
  const active = state.orders.filter(o => o.status === 'В работе' || o.status === 'Новый').length;
  const sum = state.orders
    .filter(o => o.status !== 'Отменён')
    .reduce((acc, o) => acc + (Number(o.amount) || 0), 0);

  $('#stat-total').textContent = total;
  $('#stat-active').textContent = active;
  $('#stat-sum').textContent = fmtMoney(sum);
}

/* ---------- Напоминания: требует внимания ---------- */

function collectAttention() {
  const items = [];

  state.orders.forEach(o => {
    if (o.status === 'Отменён') return;

    const m = orderMoney(o);
    const left = daysUntil(o.endDate);
    const startLeft = daysUntil(o.startDate);
    const label = '№ ' + (o.number || '—') + ' · ' + (o.object || 'Без названия');
    let added = false;

    if (o.status === 'Новый' || o.status === 'В работе') {
      if (left !== null && left < 0) {
        added = true;
        if (m.debt > 0) {
          items.push({
            level: 'danger', action: 'money-order', orderId: o.id, order: 0, days: left,
            title: 'Просрочен срок и не оплачено',
            sub: label + ' · просрочка ' + daysText(left) + ', долг ' + fmtMoney(m.debt)
          });
        } else {
          items.push({
            level: 'danger', action: 'edit-order', orderId: o.id, order: 1, days: left,
            title: 'Просрочен срок сдачи',
            sub: label + ' · просрочка ' + daysText(left)
          });
        }
      } else if (left !== null && left <= 7) {
        added = true;
        items.push({
          level: 'warn', action: 'edit-order', orderId: o.id, order: 2, days: left,
          title: left === 0 ? 'Сдача сегодня' : 'Сдача через ' + daysText(left),
          sub: label
        });
      }
    }

    if (o.status === 'Сдан' && m.debt > 0) {
      added = true;
      items.push({
        level: 'danger', action: 'money-order', orderId: o.id, order: 3,
        title: 'Работы сданы, но не оплачены',
        sub: label + ' · долг ' + fmtMoney(m.debt)
      });
    }

    if (!added && m.debt > 0 && m.paid === 0 && m.contract > 0 &&
        (o.status === 'Новый' || o.status === 'В работе') &&
        startLeft !== null && startLeft <= 0) {
      items.push({
        level: 'info', action: 'money-order', orderId: o.id, order: 4,
        title: 'Нет ни одного платежа',
        sub: label + ' · договор ' + fmtMoney(m.contract)
      });
    }
  });

  const rank = { danger: 0, warn: 1, info: 2 };
  return items.sort((a, b) =>
    (rank[a.level] - rank[b.level]) ||
    (a.order - b.order) ||
    ((a.days ?? 99) - (b.days ?? 99))
  );
}

function renderAttention() {
  const box = $('#attention');
  const list = $('#attention-list');
  const badge = $('#tab-orders-badge');
  if (!box || !list) return;

  const items = collectAttention();

  if (badge) {
    badge.hidden = items.length === 0;
    badge.textContent = items.length;
    badge.classList.toggle('is-danger', items.some(item => item.level === 'danger'));
  }

  if (!items.length) {
    box.hidden = true;
    list.innerHTML = '';
    return;
  }

  box.hidden = false;
  $('#attention-count').textContent = items.length;
  list.innerHTML = items.map(item =>
    '<button type="button" class="attention-item ' + item.level + '" data-action="' + item.action + '" data-id="' + esc(item.orderId) + '">' +
      '<span class="attention-mark" aria-hidden="true"></span>' +
      '<span class="attention-text">' +
        '<span class="attention-title">' + esc(item.title) + '</span>' +
        '<span class="attention-sub">' + esc(item.sub) + '</span>' +
      '</span>' +
    '</button>'
  ).join('');
}

function renderClients() {
  const query = ($('#client-search').value || '').trim().toLowerCase();
  const list = $('#clients-list');

  let items = state.clients.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (query) {
    items = items.filter(c =>
      [c.name, c.phone, c.address, c.note].join(' ').toLowerCase().includes(query)
    );
  }

  if (!items.length) {
    if (state.clients.length) {
      list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('search') + '</div><p>Ничего не найдено. Измените поиск.</p></div>';
    } else {
      list.innerHTML =
        '<div class="empty">' +
          '<div class="empty-icon">' + iconSvg('users') + '</div>' +
          '<p>Клиентов пока нет. Добавьте первого — и сможете создавать для него заказы.</p>' +
          '<div class="empty-actions">' +
            '<button class="btn primary" data-action="add-client" type="button">+ Первый клиент</button>' +
            '<button class="btn ghost" data-action="seed" type="button">Заполнить примерами</button>' +
          '</div>' +
        '</div>';
    }
    return;
  }

  list.innerHTML = items.map(c => {
    const count = state.orders.filter(o => o.clientId === c.id).length;
    return '<article class="card">' +
      '<div class="card-top">' +
        '<div>' +
          '<h3>' + esc(c.name) + '</h3>' +
          '<div class="muted">' + count + ' ' + plural(count, 'заказ', 'заказа', 'заказов') + '</div>' +
        '</div>' +
        '<div class="actions">' +
          '<button class="btn ghost small" data-action="edit-client" data-id="' + esc(c.id) + '" type="button">Изменить</button>' +
          '<button class="btn danger-ghost small" data-action="delete-client" data-id="' + esc(c.id) + '" type="button">Удалить</button>' +
        '</div>' +
      '</div>' +
      '<div class="meta">' +
        (c.phone ? '<div><span class="lbl">Телефон</span><a href="tel:' + esc(c.phone) + '">' + esc(c.phone) + '</a></div>' : '') +
        (c.address ? '<div><span class="lbl">Адрес</span>' + esc(c.address) + '</div>' : '') +
        (c.note ? '<div class="wide"><span class="lbl">Заметка</span>' + esc(c.note) + '</div>' : '') +
      '</div>' +
    '</article>';
  }).join('');
}

function stageSummary(order) {
  const stages = order.stages || [];
  if (!stages.length) return '';
  const p = stagesProgress(order);
  return '<div class="stage-summary">' +
    '<span class="stage-summary-text">Этапы: ' + p.done + ' из ' + p.total + ' · ' + p.pct + '%</span>' +
    '<span class="stages-bar"><span class="stages-bar-fill" style="width:' + p.pct + '%"></span></span>' +
  '</div>';
}

function renderOrders() {
  renderStats();
  renderAttention();
  renderCrews();

  const query = ($('#order-search').value || '').trim().toLowerCase();
  const status = $('#order-status').value;
  const list = $('#orders-list');

  let items = state.orders.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (status !== 'all') items = items.filter(o => o.status === status);
  if (query) {
    items = items.filter(o =>
      [o.number, o.object, o.contractNo, o.crew, o.note, o.workType, clientName(o.clientId)]
        .join(' ').toLowerCase().includes(query)
    );
  }

  if (!items.length) {
    if (state.orders.length) {
      list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('search') + '</div><p>Ничего не найдено. Измените поиск или фильтр.</p></div>';
    } else {
      list.innerHTML =
        '<div class="empty">' +
          '<div class="empty-icon">' + iconSvg('clipboard') + '</div>' +
          '<p>Заказов пока нет. Добавьте первый заказ — укажите объект, клиента, сумму и сроки.</p>' +
          '<div class="empty-actions">' +
            '<button class="btn primary" data-action="add-order" type="button">+ Первый заказ</button>' +
          '</div>' +
        '</div>';
    }
    return;
  }

  list.innerHTML = items.map(o => {
    const m = orderMoney(o);
    const paidText = m.contract > 0
      ? fmtMoney(m.paid) + ' из ' + fmtMoney(m.contract)
      : fmtMoney(m.paid);
    const debtLabel = m.debt < 0 ? 'Переплата' : 'Долг';
    const debtText = m.debt > 0 ? fmtMoney(m.debt) : (m.debt < 0 ? fmtMoney(Math.abs(m.debt)) : '0 ₽');
    const debtClass = m.debt > 0 ? 'neg' : 'pos';

    return '<article class="card order">' +
      '<div class="card-top">' +
        '<div class="order-id">' +
          '<span class="num">№ ' + esc(o.number) + '</span>' +
          '<span class="badge ' + statusClass(o.status) + '">' + esc(o.status) + '</span>' +
        '</div>' +
        '<div class="order-sum-wrap">' + paymentRing(o) + '<div class="order-sum">' + fmtMoney(o.amount) + '</div></div>' +
      '</div>' +
      '<h3 class="order-object">' + esc(o.object || 'Без названия') + '</h3>' +
      '<div class="meta">' +
        '<div><span class="lbl">Клиент</span>' + esc(clientName(o.clientId)) + '</div>' +
        '<div><span class="lbl">Вид работ</span>' + esc(o.workType || '—') + '</div>' +
        '<div><span class="lbl">Сроки</span>' + esc(fmtDate(o.startDate)) + ' — ' + esc(fmtDate(o.endDate)) + '</div>' +
        '<div><span class="lbl">Договор</span>' + esc(o.contractNo || '—') + '</div>' +
        '<div><span class="lbl">Бригада</span>' + esc(o.crew || '—') + '</div>' +
      '</div>' +
      '<div class="money-row">' +
        '<div><span class="lbl">Оплачено</span><b>' + paidText + '</b></div>' +
        '<div><span class="lbl">' + debtLabel + '</span><b class="' + debtClass + '">' + debtText + '</b></div>' +
        '<div><span class="lbl">Расходы</span><b>' + fmtMoney(m.spent) + '</b></div>' +
        '<div><span class="lbl">Прибыль</span><b class="' + (m.profit < 0 ? 'neg' : 'pos') + '">' + fmtMoney(m.profit) + '</b></div>' +
      '</div>' +
      (o.note ? '<p class="note">' + esc(o.note) + '</p>' : '') +
      stageSummary(o) +
      '<div class="actions end">' +
        '<button class="btn ghost small" data-action="money-order" data-id="' + esc(o.id) + '" type="button">Оплата и расходы</button>' +
        '<button class="btn ghost small" data-action="stages-order" data-id="' + esc(o.id) + '" type="button">Смета</button>' +
        '<button class="btn ghost small" data-action="docs-order" data-id="' + esc(o.id) + '" type="button">Документы</button>' +
        '<button class="btn ghost small" data-action="photos-order" data-id="' + esc(o.id) + '" type="button">Фото' + ((o.photos && o.photos.length) ? ' (' + o.photos.length + ')' : '') + '</button>' +
        '<button class="btn ghost small" data-action="edit-order" data-id="' + esc(o.id) + '" type="button">Изменить</button>' +
        '<button class="btn ghost small" data-action="duplicate-order" data-id="' + esc(o.id) + '" type="button">Копировать</button>' +
        '<button class="btn danger-ghost small" data-action="delete-order" data-id="' + esc(o.id) + '" type="button">Удалить</button>' +
      '</div>' +
    '</article>';
  }).join('');
}

/* ---------- Деньги: сводка и журнал ---------- */

function renderMoney() {
  let totalIn = 0;
  let totalOut = 0;
  let debt = 0;
  let profit = 0;

  state.orders.forEach(o => {
    const m = orderMoney(o);
    totalIn += m.paid;
    totalOut += m.spent;
    if (o.status !== 'Отменён') {
      debt += Math.max(m.debt, 0);
      profit += m.profit;
    }
  });

  $('#money-in').textContent = fmtMoney(totalIn);
  $('#money-out').textContent = fmtMoney(totalOut);

  const profitEl = $('#money-profit');
  profitEl.textContent = fmtMoney(profit);
  profitEl.className = 'stat-value ' + (profit < 0 ? 'neg' : 'pos');

  const debtEl = $('#money-debt');
  debtEl.textContent = fmtMoney(debt);
  debtEl.className = 'stat-value' + (debt > 0 ? ' neg' : '');

  renderMoneyOrderPicker();
  renderMoneyJournal();
  renderCrews();
}

function renderMoneyOrderPicker() {
  const select = $('#money-order-select');
  if (!select) return;

  const current = select.value;
  const options = state.orders
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(o => {
      const m = orderMoney(o);
      const debt = m.debt > 0 ? 'долг ' + fmtMoney(m.debt) : 'долгов нет';
      const label = '№ ' + (o.number || '—') + ' · ' + (o.object || 'Без названия') + ' · ' + debt;
      return '<option value="' + esc(o.id) + '">' + esc(label) + '</option>';
    });

  select.innerHTML = '<option value="">— выбрать заказ —</option>' + options.join('');
  if (current && state.orders.some(o => o.id === current)) select.value = current;
}

function collectOps() {
  const ops = [];

  state.orders.forEach(o => {
    (o.payments || []).forEach(p => {
      ops.push({
        type: 'in', id: p.id, orderId: o.id, orderNumber: o.number, object: o.object,
        label: p.kind, note: p.note, date: p.date,
        amount: Number(p.amount) || 0, createdAt: p.createdAt || 0
      });
    });
    (o.expenses || []).forEach(e => {
      ops.push({
        type: 'out', id: e.id, orderId: o.id, orderNumber: o.number, object: o.object,
        label: e.category, note: e.note, date: e.date,
        amount: Number(e.amount) || 0, createdAt: e.createdAt || 0
      });
    });
  });

  return ops.sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) || (b.createdAt - a.createdAt)
  );
}

function renderMoneyJournal() {
  const query = ($('#money-search').value || '').trim().toLowerCase();
  const filter = $('#money-filter').value;
  const list = $('#money-list');

  let ops = collectOps();
  if (filter !== 'all') ops = ops.filter(op => op.type === filter);
  if (query) {
    ops = ops.filter(op =>
      [op.label, op.note, op.orderNumber, op.object].join(' ').toLowerCase().includes(query)
    );
  }

  if (!ops.length) {
    const hasAny = collectOps().length > 0;
    list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('wallet') + '</div><p>' +
      (hasAny
        ? 'Ничего не найдено. Измените поиск или фильтр.'
        : state.orders.length
          ? 'Операций пока нет. Выберите заказ в списке сверху — откроется окно, где вносятся полученные деньги и расходы.'
          : 'Чтобы вносить деньги, сначала добавьте заказ на вкладке «Заказы».') +
      '</p></div>';
    return;
  }

  list.innerHTML = ops.map(op => {
    const isIn = op.type === 'in';
    const title = isIn ? 'Платёж · ' + op.label : 'Расход · ' + op.label;
    return '<article class="op-row">' +
      '<div class="op-main">' +
        '<div class="op-label">' + esc(title) + '</div>' +
        '<div class="op-sub">№ ' + esc(op.orderNumber) + ' · ' + esc(op.object || 'Без названия') + '</div>' +
        (op.note ? '<div class="op-note">' + esc(op.note) + '</div>' : '') +
      '</div>' +
      '<div class="op-sum ' + (isIn ? 'pos' : 'neg') + '">' + (isIn ? '+' : '−') + fmtMoney(op.amount) + '</div>' +
      '<div class="op-date">' + esc(fmtDate(op.date)) + '</div>' +
      '<button class="btn danger-ghost small" type="button" data-action="delete-op" data-type="' + op.type + '" data-order="' + esc(op.orderId) + '" data-id="' + esc(op.id) + '">Удалить</button>' +
    '</article>';
  }).join('');
}

/* ---------- Отчёты ---------- */

function dateISO(d) {
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

function tsToISODate(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n);
  return isNaN(d.getTime()) ? '' : dateISO(d);
}

function reportRange() {
  const mode = $('#report-period').value;
  const now = new Date();
  let from = null;
  let to = null;

  if (mode === 'month') {
    from = dateISO(new Date(now.getFullYear(), now.getMonth(), 1));
    to = todayISO();
  } else if (mode === 'prev-month') {
    from = dateISO(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    to = dateISO(new Date(now.getFullYear(), now.getMonth(), 0));
  } else if (mode === 'quarter') {
    const q = Math.floor(now.getMonth() / 3);
    from = dateISO(new Date(now.getFullYear(), q * 3, 1));
    to = todayISO();
  } else if (mode === 'year') {
    from = now.getFullYear() + '-01-01';
    to = todayISO();
  } else if (mode === 'custom') {
    from = $('#report-from').value || null;
    to = $('#report-to').value || null;
  }

  return { mode: mode, from: from, to: to };
}

function inReportRange(dateStr, range) {
  const d = String(dateStr || '').slice(0, 10);
  if (!d) return !range.from && !range.to;
  if (range.from && d < range.from) return false;
  if (range.to && d > range.to) return false;
  return true;
}

function collectReport(range) {
  const report = {
    inTotal: 0,
    outTotal: 0,
    byCategory: {},
    byKind: {},
    newOrders: [],
    newOrdersSum: 0,
    ops: []
  };

  EXPENSE_CATEGORIES.forEach(c => { report.byCategory[c] = 0; });
  PAYMENT_KINDS.forEach(k => { report.byKind[k] = 0; });

  state.orders.forEach(o => {
    (o.payments || []).forEach(p => {
      if (!inReportRange(p.date, range)) return;
      const amount = Number(p.amount) || 0;
      report.inTotal += amount;
      const kind = PAYMENT_KINDS.includes(p.kind) ? p.kind : PAYMENT_KINDS[0];
      report.byKind[kind] += amount;
      report.ops.push({
        date: p.date, type: 'Платёж', number: o.number, object: o.object,
        label: kind, amount: amount, note: p.note || ''
      });
    });

    (o.expenses || []).forEach(e => {
      if (!inReportRange(e.date, range)) return;
      const amount = Number(e.amount) || 0;
      report.outTotal += amount;
      const category = EXPENSE_CATEGORIES.includes(e.category) ? e.category : EXPENSE_CATEGORIES[0];
      report.byCategory[category] += amount;
      report.ops.push({
        date: e.date, type: 'Расход', number: o.number, object: o.object,
        label: category, amount: amount, note: e.note || ''
      });
    });

    if (inReportRange(tsToISODate(o.createdAt), range)) {
      report.newOrders.push(o);
      report.newOrdersSum += Number(o.amount) || 0;
    }
  });

  report.ops.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return report;
}

function reportRows(rows, emptyText) {
  if (!rows.length) return '<div class="report-empty">' + esc(emptyText) + '</div>';
  return rows.map(r =>
    '<div class="report-row' + (r.total ? ' total' : '') + '">' +
      '<span class="rr-label">' + esc(r.label) + '</span>' +
      '<span class="rr-value' + (r.cls ? ' ' + r.cls : '') + '">' + esc(r.value) + '</span>' +
    '</div>'
  ).join('');
}

function renderReports() {
  const periodSelect = $('#report-period');
  if (!periodSelect) return;

  const range = reportRange();
  const custom = range.mode === 'custom';
  $('#report-from-wrap').hidden = !custom;
  $('#report-to-wrap').hidden = !custom;

  const errorEl = $('#report-error');
  if (custom && range.from && range.to && range.from > range.to) {
    errorEl.textContent = 'Дата «С» позже даты «По» — исправьте период.';
    errorEl.hidden = false;
    // Сбрасываем цифры, чтобы старые значения не выглядели результатом неверного периода.
    $('#rep-in').textContent = '—';
    $('#rep-out').textContent = '—';
    $('#rep-profit').textContent = '—';
    $('#rep-profit').className = 'stat-value';
    $('#rep-orders').textContent = '—';
    ['#rep-expenses', '#rep-payments', '#rep-new-orders', '#rep-debts'].forEach(sel => {
      $(sel).innerHTML = '<div class="report-empty">Исправьте период, чтобы увидеть данные.</div>';
    });
    return;
  }
  errorEl.hidden = true;

  if (range.from || range.to) {
    $('#report-range').textContent = 'Период: ' + (range.from ? fmtDate(range.from) : 'начало') +
      ' — ' + (range.to ? fmtDate(range.to) : 'сейчас');
  } else {
    $('#report-range').textContent = 'Период: всё время';
  }

  const report = collectReport(range);
  const profit = report.inTotal - report.outTotal;

  $('#rep-in').textContent = fmtMoney(report.inTotal);
  $('#rep-out').textContent = fmtMoney(report.outTotal);
  const profitEl = $('#rep-profit');
  profitEl.textContent = fmtMoney(profit);
  profitEl.className = 'stat-value ' + (profit < 0 ? 'neg' : 'pos');
  $('#rep-orders').textContent = report.newOrders.length;

  const expenseRows = EXPENSE_CATEGORIES
    .filter(c => report.byCategory[c] > 0)
    .map(c => {
      const value = report.byCategory[c];
      const pct = report.outTotal > 0 ? Math.round((value / report.outTotal) * 100) : 0;
      return { label: c, value: fmtMoney(value) + ' · ' + pct + '%' };
    });
  if (expenseRows.length) {
    expenseRows.push({ label: 'Итого расходов', value: fmtMoney(report.outTotal), total: true });
  }
  $('#rep-expenses').innerHTML = reportRows(expenseRows, 'За этот период расходов не было.');

  const payRows = PAYMENT_KINDS
    .filter(k => report.byKind[k] > 0)
    .map(k => {
      const value = report.byKind[k];
      const pct = report.inTotal > 0 ? Math.round((value / report.inTotal) * 100) : 0;
      return { label: k, value: fmtMoney(value) + ' · ' + pct + '%' };
    });
  if (payRows.length) {
    payRows.push({ label: 'Итого получено', value: fmtMoney(report.inTotal), total: true });
  }
  $('#rep-payments').innerHTML = reportRows(payRows, 'За этот период платежей не было.');

  const newRows = report.newOrders
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(o => ({
      label: '№ ' + (o.number || '—') + ' · ' + (o.object || 'Без названия'),
      value: fmtMoney(o.amount)
    }));
  if (newRows.length) {
    newRows.push({ label: 'Итого по новым договорам', value: fmtMoney(report.newOrdersSum), total: true });
  }
  $('#rep-new-orders').innerHTML = reportRows(newRows, 'За этот период новых заказов не было.');

  const debtOrders = state.orders
    .filter(o => o.status !== 'Отменён')
    .map(o => ({ order: o, m: orderMoney(o) }))
    .filter(x => x.m.debt > 0)
    .sort((a, b) => b.m.debt - a.m.debt);

  const debtRows = debtOrders.slice(0, 8).map(x => ({
    label: '№ ' + (x.order.number || '—') + ' · ' + clientName(x.order.clientId) +
      (x.order.object ? ' · ' + x.order.object : ''),
    value: fmtMoney(x.m.debt),
    cls: 'neg'
  }));
  if (debtRows.length) {
    if (debtOrders.length > debtRows.length) {
      debtRows.push({
        label: 'Ещё ' + (debtOrders.length - debtRows.length) + ' ' +
          plural(debtOrders.length - debtRows.length, 'заказ', 'заказа', 'заказов'),
        value: ''
      });
    }
    const debtTotal = debtOrders.reduce((sum, x) => sum + x.m.debt, 0);
    debtRows.push({ label: 'Всего долгов', value: fmtMoney(debtTotal), total: true, cls: 'neg' });
  }
  $('#rep-debts').innerHTML = reportRows(debtRows, 'Долгов нет.');
}

function csvSafeCell(value) {
  let text = String(value ?? '');
  // Защита от выполнения формул в Excel: опасный первый символ нейтрализуем апострофом.
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function csvAmount(value) {
  const num = Number(value) || 0;
  // Десятичный разделитель — запятая, чтобы Excel в русской локали видел число.
  return String(Math.round(num * 100) / 100).replace('.', ',');
}

function downloadReportCsv() {
  const range = reportRange();

  if (range.mode === 'custom' && range.from && range.to && range.from > range.to) {
    alert('Дата «С» позже даты «По». Исправьте период.');
    return;
  }

  const report = collectReport(range);
  if (!report.ops.length) {
    alert('За выбранный период нет платежей и расходов — выгружать нечего.');
    return;
  }

  const header = ['Дата', 'Тип', '№ заказа', 'Объект', 'Назначение/категория', 'Сумма, ₽', 'Комментарий'];
  const rows = [header].concat(report.ops.map(op => [
    fmtDate(op.date),
    op.type,
    op.number || '',
    op.object || '',
    op.label || '',
    csvAmount(op.amount),
    op.note || ''
  ]));

  const csv = rows.map(row => row.map(csvSafeCell).join(';')).join('\r\n');

  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'stroy-uchet-otchet-' + todayISO() + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Подтверждение закрытия формы ---------- */

const formSnapshots = new WeakMap();

function formDataString(form) {
  const data = {};
  Array.from(form.elements).forEach(el => {
    if (!el.name) return;
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return JSON.stringify(data);
}

function snapshotForm(form) {
  if (form) formSnapshots.set(form, formDataString(form));
}

function isFormDirty(form) {
  if (!form || !formSnapshots.has(form)) return false;
  return formSnapshots.get(form) !== formDataString(form);
}

function confirmClose(dialog) {
  const form = dialog.querySelector('form');
  if (!isFormDirty(form)) return true;
  return confirm('Закрыть без сохранения? Введённые данные будут потеряны.');
}

/* ---------- Бригады ---------- */

let editingCrewId = null;

function crewStats(name) {
  const key = String(name || '').trim().toLowerCase();
  const orders = state.orders.filter(o => String(o.crew || '').trim().toLowerCase() === key && key !== '');
  const crewAmount = orders.reduce((sum, o) => sum + (Number(o.crewAmount) || 0), 0);
  const paid = orders.reduce((sum, o) =>
    sum + (o.expenses || [])
      .filter(e => e.category === 'Бригада')
      .reduce((s, e) => s + (Number(e.amount) || 0), 0), 0);
  return { orders: orders, crewAmount: crewAmount, paid: paid, debt: crewAmount - paid };
}

function renderCrews() {
  const query = ($('#crew-search').value || '').trim().toLowerCase();
  const list = $('#crews-list');
  if (!list) return;

  let items = (state.crews || []).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (query) {
    items = items.filter(c => [c.name, c.contact, c.note].join(' ').toLowerCase().includes(query));
  }

  if (!items.length) {
    if ((state.crews || []).length) {
      list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('search') + '</div><p>Ничего не найдено.</p></div>';
    } else {
      list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('users') + '</div>' +
        '<p>Добавьте бригады и исполнителей. В карточке будет видно: объекты, выплачено, остаток к доплате.</p>' +
        '<div class="empty-actions"><button class="btn primary" data-action="add-crew" type="button">+ Первая бригада</button></div></div>';
    }
    return;
  }

  list.innerHTML = items.map(c => {
    const stats = crewStats(c.name);
    const orderCount = stats.orders.length;
    const debtText = stats.crewAmount > 0
      ? '<div><span class="lbl">Осталось доплатить</span><b class="' + (stats.debt > 0 ? 'neg' : 'pos') + '">' + fmtMoney(Math.max(stats.debt, 0)) + '</b></div>'
      : '<div><span class="lbl">Сумма договоров</span>не указана в заказах</div>';
    return '<article class="card">' +
      '<div class="card-top">' +
        '<div><h3>' + esc(c.name) + '</h3>' +
          '<div class="muted">' + orderCount + ' ' + plural(orderCount, 'объект', 'объекта', 'объектов') + '</div></div>' +
        '<div class="actions">' +
          '<button class="btn ghost small" data-action="edit-crew" data-id="' + esc(c.id) + '" type="button">Изменить</button>' +
          '<button class="btn danger-ghost small" data-action="delete-crew" data-id="' + esc(c.id) + '" type="button">Удалить</button>' +
        '</div>' +
      '</div>' +
      '<div class="meta">' +
        (c.contact ? '<div><span class="lbl">Контакт</span>' + esc(c.contact) + '</div>' : '') +
        '<div><span class="lbl">Выплачено</span><b class="pos">' + fmtMoney(stats.paid) + '</b></div>' +
        (stats.crewAmount > 0 ? '<div><span class="lbl">Сумма по договорам</span>' + fmtMoney(stats.crewAmount) + '</div>' : '') +
        debtText +
        (c.note ? '<div class="wide"><span class="lbl">Заметка</span>' + esc(c.note) + '</div>' : '') +
      '</div>' +
    '</article>';
  }).join('');
}

function fillCrewSuggestions() {
  const datalist = $('#crew-suggestions');
  if (!datalist) return;
  datalist.innerHTML = (state.crews || [])
    .map(c => '<option value="' + esc(c.name) + '">').join('');
}

function openCrewDialog(id) {
  editingCrewId = id || null;
  const form = $('#crew-form');
  form.reset();
  hideError('#crew-error');

  const crew = id ? (state.crews || []).find(x => x.id === id) : null;
  $('#crew-form-title').textContent = crew ? 'Изменить бригаду' : 'Новая бригада';

  if (crew) {
    form.elements['name'].value = crew.name || '';
    form.elements['contact'].value = crew.contact || '';
    form.elements['note'].value = crew.note || '';
  }

  $('#crew-dialog').showModal();
  snapshotForm(form);
  form.elements['name'].focus();
}

function submitCrew(event) {
  event.preventDefault();
  const form = event.target;
  const name = form.elements['name'].value.trim();

  if (!name) {
    showError('#crew-error', 'Укажите название бригады.');
    form.elements['name'].focus();
    return;
  }
  hideError('#crew-error');

  const data = {
    name: name,
    contact: form.elements['contact'].value.trim(),
    note: form.elements['note'].value.trim()
  };

  if (editingCrewId) {
    const crew = (state.crews || []).find(x => x.id === editingCrewId);
    if (crew) Object.assign(crew, data);
  } else {
    state.crews = state.crews || [];
    state.crews.push({ id: uid(), createdAt: Date.now(), ...data });
  }

  save();
  $('#crew-dialog').close();
  renderAll();
}

function deleteCrew(id) {
  const crew = (state.crews || []).find(x => x.id === id);
  if (!crew) return;
  if (!confirm('Удалить бригаду «' + crew.name + '»? Заказы и выплаты сохранятся.')) return;
  state.crews = (state.crews || []).filter(x => x.id !== id);
  save();
  renderAll();
}

/* ---------- Форма клиента ---------- */

function fillClientSelect(selectedId) {
  const select = $('#order-form').elements['clientId'];
  const options = state.clients
    .slice()
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru'))
    .map(c => '<option value="' + esc(c.id) + '"' + (c.id === selectedId ? ' selected' : '') + '>' + esc(c.name) + '</option>');

  select.innerHTML = '<option value="">— выберите клиента —</option>' + options.join('');
}

function openClientDialog(id) {
  editingClientId = id || null;
  const form = $('#client-form');
  form.reset();
  hideError('#client-error');

  const client = id ? state.clients.find(x => x.id === id) : null;
  $('#client-form-title').textContent = client ? 'Изменить клиента' : 'Новый клиент';

  if (client) {
    form.elements['name'].value = client.name || '';
    form.elements['phone'].value = client.phone || '';
    form.elements['address'].value = client.address || '';
    form.elements['note'].value = client.note || '';
  }

  $('#client-dialog').showModal();
  snapshotForm(form);
  form.elements['name'].focus();
}

function submitClient(event) {
  event.preventDefault();
  const form = event.target;
  const name = form.elements['name'].value.trim();

  if (!name) {
    showError('#client-error', 'Укажите имя или название клиента.');
    form.elements['name'].focus();
    return;
  }
  hideError('#client-error');

  const data = {
    name: name,
    phone: form.elements['phone'].value.trim(),
    address: form.elements['address'].value.trim(),
    note: form.elements['note'].value.trim()
  };

  if (editingClientId) {
    const client = state.clients.find(x => x.id === editingClientId);
    if (client) Object.assign(client, data);
  } else {
    state.clients.push({ id: uid(), createdAt: Date.now(), ...data });
  }

  save();
  $('#client-dialog').close();
  renderAll();
}

function deleteClient(id) {
  const client = state.clients.find(x => x.id === id);
  if (!client) return;

  const count = state.orders.filter(o => o.clientId === id).length;
  const message = count
    ? 'Удалить клиента «' + client.name + '»?\nУ него ' + count + ' ' + plural(count, 'заказ', 'заказа', 'заказов') + '. Заказы сохранятся, но останутся без клиента.'
    : 'Удалить клиента «' + client.name + '»?';

  if (!confirm(message)) return;

  state.clients = state.clients.filter(x => x.id !== id);
  save();
  renderAll();
}

/* ---------- Шаблоны работ ---------- */

function openTemplatesDialog() {
  const form = $('#template-form');
  form.reset();
  form.elements['workType'].innerHTML = WORK_TYPES.map(t => '<option>' + esc(t) + '</option>').join('');
  hideError('#template-error');
  renderTemplates();
  $('#templates-dialog').showModal();
}

function renderTemplates() {
  const list = $('#templates-list');
  const templates = state.workTemplates || [];

  if (!templates.length) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('clipboard') + '</div>' +
      '<p>Шаблонов пока нет. Добавьте типовую работу выше.</p></div>';
    return;
  }

  list.innerHTML = templates.map(t =>
    '<div class="stage-row">' +
      '<div class="stage-row-name">' + esc(t.name) + '</div>' +
      '<div class="stage-row-amount">' + fmtMoney(t.amount) + '</div>' +
      '<span class="muted">' + esc(t.workType) + '</span>' +
      '<button class="btn danger-ghost" type="button" data-action="delete-template" data-id="' + esc(t.id) + '">Удалить</button>' +
    '</div>'
  ).join('');
}

function submitTemplate(event) {
  event.preventDefault();
  const form = event.target;
  const name = form.elements['name'].value.trim();

  if (!name) {
    showError('#template-error', 'Укажите название шаблона.');
    form.elements['name'].focus();
    return;
  }
  hideError('#template-error');

  state.workTemplates = state.workTemplates || [];
  state.workTemplates.push({
    id: uid(),
    name: name,
    workType: form.elements['workType'].value,
    amount: Math.max(0, Number(form.elements['amount'].value) || 0),
    crew: form.elements['crew'].value.trim(),
    note: form.elements['note'].value.trim(),
    createdAt: Date.now()
  });

  save();
  form.reset();
  renderTemplates();
  form.elements['name'].focus();
}

function deleteTemplate(id) {
  if (!confirm('Удалить этот шаблон?')) return;
  state.workTemplates = (state.workTemplates || []).filter(t => t.id !== id);
  save();
  renderTemplates();
}

function fillTemplateSelect() {
  const select = $('#order-template');
  select.innerHTML = '<option value="">— без шаблона —</option>' +
    (state.workTemplates || []).map(t =>
      '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'
    ).join('');
}

function applyTemplate(templateId) {
  const template = (state.workTemplates || []).find(t => t.id === templateId);
  if (!template) return;
  const form = $('#order-form');
  form.elements['object'].value = template.name;
  form.elements['workType'].value = template.workType;
  form.elements['amount'].value = template.amount || '';
  form.elements['crew'].value = template.crew || '';
  form.elements['note'].value = template.note || '';
}

/* ---------- Форма заказа ---------- */

function openOrderDialog(id) {
  if (!state.clients.length) {
    alert('Сначала добавьте хотя бы одного клиента — заказ создаётся для клиента.');
    openClientDialog();
    return;
  }

  editingOrderId = id || null;
  const form = $('#order-form');
  form.reset();
  hideError('#order-error');

  $('#order-template-wrap').hidden = !!id;
  fillTemplateSelect();

  const order = id ? state.orders.find(x => x.id === id) : null;
  $('#order-form-title').textContent = order ? 'Заказ № ' + order.number : 'Новый заказ';

  fillClientSelect(order ? order.clientId : '');

  if (order) {
    form.elements['number'].value = order.number || '';
    form.elements['status'].value = STATUSES.includes(order.status) ? order.status : 'Новый';
    form.elements['object'].value = order.object || '';
    form.elements['workType'].value = WORK_TYPES.includes(order.workType) ? order.workType : WORK_TYPES[0];
    form.elements['amount'].value = (order.amount === 0 || order.amount) ? order.amount : '';
    form.elements['contractNo'].value = order.contractNo || '';
    form.elements['crew'].value = order.crew || '';
    form.elements['crewAmount'].value = (order.crewAmount === 0 || order.crewAmount) ? order.crewAmount : '';
    form.elements['startDate'].value = order.startDate || '';
    form.elements['endDate'].value = order.endDate || '';
    form.elements['note'].value = order.note || '';
  } else {
    form.elements['number'].value = nextOrderNumber();
    form.elements['status'].value = 'Новый';
    form.elements['workType'].value = WORK_TYPES[0];
  }

  $('#order-dialog').showModal();
  snapshotForm(form);
  form.elements['object'].focus();
}

function submitOrder(event) {
  event.preventDefault();
  const form = event.target;

  const clientId = form.elements['clientId'].value;
  const object = form.elements['object'].value.trim();
  const amount = Number(form.elements['amount'].value) || 0;
  const startDate = form.elements['startDate'].value;
  const endDate = form.elements['endDate'].value;

  if (!clientId || !object) {
    showError('#order-error', 'Выберите клиента и укажите объект.');
    return;
  }
  if (amount < 0) {
    showError('#order-error', 'Сумма не может быть отрицательной.');
    return;
  }
  if (startDate && endDate && endDate < startDate) {
    showError('#order-error', 'Дата сдачи раньше даты начала — проверьте сроки.');
    return;
  }

  let number = '';
  if (!editingOrderId) {
    number = (form.elements['number'].value || '').trim() || nextOrderNumber();
    const duplicate = state.orders.some(o => String(o.number) === number);
    if (duplicate) {
      showError('#order-error', 'Заказ с номером ' + number + ' уже есть. Укажите другой номер.');
      form.elements['number'].focus();
      return;
    }
  }
  hideError('#order-error');

  const data = {
    clientId: clientId,
    object: object,
    workType: form.elements['workType'].value,
    amount: amount,
    contractNo: form.elements['contractNo'].value.trim(),
    crew: form.elements['crew'].value.trim(),
    crewAmount: Math.max(0, Number(form.elements['crewAmount'].value) || 0),
    startDate: startDate,
    endDate: endDate,
    status: form.elements['status'].value,
    note: form.elements['note'].value.trim()
  };

  if (editingOrderId) {
    const order = state.orders.find(x => x.id === editingOrderId);
    if (order) Object.assign(order, data);
  } else {
    state.orders.push({
      id: uid(), number: number, createdAt: Date.now(),
      payments: [], expenses: [], photos: [], stages: [], ...data
    });
    state.seq.order = Math.max(Number(state.seq.order) || 1, (parseInt(number, 10) || 0) + 1);
  }

  save();
  $('#order-dialog').close();
  renderAll();
}

function deleteOrder(id) {
  const order = state.orders.find(x => x.id === id);
  if (!order) return;
  const moneyCount = (order.payments || []).length + (order.expenses || []).length;
  const photoCount = (order.photos || []).length;
  const message = 'Удалить заказ № ' + order.number + ' «' + (order.object || 'Без названия') + '»?' +
    (moneyCount ? '\nВместе с ним удалятся ' + moneyCount + ' ' + plural(moneyCount, 'запись', 'записи', 'записей') + ' о деньгах.' : '') +
    (photoCount ? '\nТакже удалятся ' + photoCount + ' ' + plural(photoCount, 'фото', 'фото', 'фото') + '.' : '');
  if (!confirm(message)) return;

  state.orders = state.orders.filter(x => x.id !== id);
  save();
  renderAll();
}

function duplicateOrder(id) {
  const source = state.orders.find(x => x.id === id);
  if (!source) return;

  const number = nextOrderNumber();
  const copy = {
    ...source,
    id: uid(),
    number: number,
    status: 'Новый',
    createdAt: Date.now(),
    payments: [],
    expenses: [],
    photos: [],
    stages: (source.stages || []).map(s => ({ ...s, id: uid(), status: STAGE_STATUSES[0], createdAt: Date.now() }))
  };

  state.orders.push(copy);
  state.seq.order = Math.max(Number(state.seq.order) || 1, (parseInt(number, 10) || 0) + 1);
  save();
  renderAll();
}

/* ---------- Деньги по заказу ---------- */

function fillOpSelects() {
  const paymentForm = $('#payment-form');
  paymentForm.elements['kind'].innerHTML = PAYMENT_KINDS
    .map(k => '<option>' + esc(k) + '</option>').join('');

  const expenseForm = $('#expense-form');
  expenseForm.elements['category'].innerHTML = EXPENSE_CATEGORIES
    .map(c => '<option>' + esc(c) + '</option>').join('');
}

function openMoneyDialog(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;

  moneyOrderId = orderId;

  const paymentForm = $('#payment-form');
  paymentForm.reset();
  paymentForm.elements['date'].value = todayISO();
  hideError('#payment-error');

  const expenseForm = $('#expense-form');
  expenseForm.reset();
  expenseForm.elements['date'].value = todayISO();
  hideError('#expense-error');

  renderMoneyDialog();
  $('#money-dialog').showModal();
}

function renderMoneyDialog() {
  const order = state.orders.find(o => o.id === moneyOrderId);
  if (!order) return;

  $('#money-title').textContent = 'Деньги: № ' + (order.number || '—') + ' — ' + (order.object || 'Без названия');
  renderMoneySummary(order);
  renderOpsList($('#payments-list'), order.payments || [], 'in', order.id);
  renderOpsList($('#expenses-list'), order.expenses || [], 'out', order.id);
}

function renderMoneySummary(order) {
  const m = orderMoney(order);
  const item = (label, value, cls) =>
    '<div class="ms-item"><span>' + esc(label) + '</span><b class="' + (cls || '') + '">' + esc(value) + '</b></div>';

  const debtLabel = m.debt < 0 ? 'Переплата' : 'Долг';
  const debtValue = fmtMoney(Math.abs(m.debt));
  const debtClass = m.debt > 0 ? 'neg' : (m.debt < 0 ? 'pos' : '');
  const marginText = m.margin === null ? '' : ' · ' + Math.round(m.margin) + '%';

  $('#money-summary').innerHTML =
    item('Договор', fmtMoney(m.contract)) +
    item('Оплачено', fmtMoney(m.paid), 'pos') +
    item(debtLabel, debtValue, debtClass) +
    item('Расходы', fmtMoney(m.spent), 'neg') +
    item('Прибыль', fmtMoney(m.profit) + marginText, m.profit < 0 ? 'neg' : 'pos');
}

function renderOpsList(container, list, type, orderId) {
  if (!list.length) {
    container.innerHTML = '<div class="ops-empty">Пока нет ' + (type === 'in' ? 'платежей' : 'расходов') + '</div>';
    return;
  }

  const sorted = list.slice().sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) || ((b.createdAt || 0) - (a.createdAt || 0))
  );

  container.innerHTML = sorted.map(op => {
    const isIn = type === 'in';
    const label = isIn ? op.kind : op.category;
    return '<div class="op-row">' +
      '<div class="op-main">' +
        '<div class="op-label">' + esc(label) + '</div>' +
        (op.note
          ? '<div class="op-note">' + esc(op.note) + '</div>'
          : '<div class="op-sub">Без комментария</div>') +
      '</div>' +
      '<div class="op-sum ' + (isIn ? 'pos' : 'neg') + '">' + (isIn ? '+' : '−') + fmtMoney(op.amount) + '</div>' +
      '<div class="op-date">' + esc(fmtDate(op.date)) + '</div>' +
      '<button class="btn danger-ghost small" type="button" data-action="delete-op" data-type="' + type + '" data-order="' + esc(orderId) + '" data-id="' + esc(op.id) + '">Удалить</button>' +
    '</div>';
  }).join('');
}

function submitPayment(event) {
  event.preventDefault();
  const order = state.orders.find(o => o.id === moneyOrderId);
  if (!order) return;

  const form = event.target;
  const amount = Number(form.elements['amount'].value) || 0;
  if (amount <= 0) {
    showError('#payment-error', 'Укажите сумму больше нуля.');
    form.elements['amount'].focus();
    return;
  }

  const date = form.elements['date'].value || todayISO();
  order.payments = order.payments || [];
  order.payments.push({
    id: uid(),
    date: date,
    amount: amount,
    kind: form.elements['kind'].value,
    note: form.elements['note'].value.trim(),
    createdAt: Date.now()
  });

  save();
  form.reset();
  form.elements['date'].value = todayISO();
  hideError('#payment-error');

  renderMoneyDialog();
  renderOrders();
  renderMoney();
  form.elements['amount'].focus();
}

function submitExpense(event) {
  event.preventDefault();
  const order = state.orders.find(o => o.id === moneyOrderId);
  if (!order) return;

  const form = event.target;
  const amount = Number(form.elements['amount'].value) || 0;
  if (amount <= 0) {
    showError('#expense-error', 'Укажите сумму больше нуля.');
    form.elements['amount'].focus();
    return;
  }

  const date = form.elements['date'].value || todayISO();
  order.expenses = order.expenses || [];
  order.expenses.push({
    id: uid(),
    date: date,
    amount: amount,
    category: form.elements['category'].value,
    note: form.elements['note'].value.trim(),
    createdAt: Date.now()
  });

  save();
  form.reset();
  form.elements['date'].value = todayISO();
  hideError('#expense-error');

  renderMoneyDialog();
  renderOrders();
  renderMoney();
  form.elements['amount'].focus();
}

function deleteOperation(type, orderId, opId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;

  const list = type === 'in' ? (order.payments || []) : (order.expenses || []);
  const op = list.find(x => x.id === opId);
  if (!op) return;

  const name = type === 'in' ? 'платёж' : 'расход';
  if (!confirm('Удалить ' + name + ' ' + fmtMoney(op.amount) + ' от ' + fmtDate(op.date) + '?')) return;

  if (type === 'in') order.payments = list.filter(x => x.id !== opId);
  else order.expenses = list.filter(x => x.id !== opId);

  save();
  if (moneyOrderId === orderId) renderMoneyDialog();
  renderOrders();
  renderMoney();
}

/* ---------- Фото объектов ---------- */

let photosOrderId = null;

function compressImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) {
      reject(new Error('not-image'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read-error'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('image-error'));
      img.onload = () => {
        const maxSide = Math.max(img.width, img.height);
        const scale = maxSide > PHOTO_MAX_SIDE ? PHOTO_MAX_SIDE / maxSide : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', PHOTO_JPEG_QUALITY));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function openPhotosDialog(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;
  photosOrderId = orderId;
  hideError('#photo-error');
  renderPhotos();
  $('#photos-dialog').showModal();
}

function renderPhotos() {
  const order = state.orders.find(o => o.id === photosOrderId);
  if (!order) return;

  $('#photos-title').textContent = 'Фото: № ' + (order.number || '—') + ' — ' + (order.object || 'Без названия');
  const photos = order.photos || [];
  const grid = $('#photos-grid');

  $('#photos-count').textContent = photos.length
    ? photos.length + ' ' + plural(photos.length, 'фото', 'фото', 'фото') + ' (макс. ' + PHOTO_MAX_PER_ORDER + ')'
    : '';

  if (!photos.length) {
    grid.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('camera') + '</div>' +
      '<p>Фото пока нет. Выберите категорию и нажмите «+ Добавить фото».</p></div>';
    return;
  }

  grid.innerHTML = photos.map(p =>
    '<figure class="photo-card">' +
      '<img class="photo-thumb" src="' + p.dataUrl + '" alt="Фото объекта" loading="lazy" ' +
        'data-action="view-photo" data-id="' + esc(p.id) + '">' +
      '<figcaption class="photo-meta">' +
        '<span class="photo-kind ' + p.kind + '">' + esc(PHOTO_KINDS[p.kind] || 'Прочее') + '</span>' +
        '<button class="btn danger-ghost" type="button" data-action="delete-photo" data-id="' + esc(p.id) + '">Удалить</button>' +
      '</figcaption>' +
    '</figure>'
  ).join('');
}

async function handlePhotoInput(event) {
  const input = event.target;
  const files = Array.from(input.files || []);
  input.value = '';
  if (!files.length) return;

  const order = state.orders.find(o => o.id === photosOrderId);
  if (!order) return;
  order.photos = order.photos || [];

  const kind = $('#photo-kind').value;
  hideError('#photo-error');

  for (const file of files) {
    if (order.photos.length >= PHOTO_MAX_PER_ORDER) {
      showError('#photo-error', 'Достигнут лимит: не больше ' + PHOTO_MAX_PER_ORDER + ' фото на заказ.');
      break;
    }
    try {
      const dataUrl = await compressImage(file);
      order.photos.push({ id: uid(), dataUrl: dataUrl, kind: kind, createdAt: Date.now() });
    } catch (e) {
      showError('#photo-error', 'Не удалось прочитать файл «' + file.name + '». Нужен файл изображения.');
    }
  }

  const saved = save();
  if (!saved) {
    showError('#photo-error', 'Хранилище браузера переполнено. Удалите часть фото или скачайте копию и очистите данные.');
  }
  renderPhotos();
  renderOrders();
}

function deletePhoto(photoId) {
  const order = state.orders.find(o => o.id === photosOrderId);
  if (!order) return;
  if (!confirm('Удалить это фото?')) return;
  order.photos = (order.photos || []).filter(p => p.id !== photoId);
  save();
  renderPhotos();
  renderOrders();
}

function viewPhoto(photoId) {
  const order = state.orders.find(o => o.id === photosOrderId);
  if (!order) return;
  const photo = (order.photos || []).find(p => p.id === photoId);
  if (!photo) return;
  $('#photo-view-img').src = photo.dataUrl;
  $('#photo-view-title').textContent = PHOTO_KINDS[photo.kind] || 'Фото';
  $('#photo-view-dialog').showModal();
}

/* ---------- Смета по этапам ---------- */

let stagesOrderId = null;

function stagesProgress(order) {
  const stages = order.stages || [];
  const total = stages.length;
  const done = stages.filter(s => s.status === 'Завершён').length;
  const sumAmount = stages.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
  const sumDone = stages
    .filter(s => s.status === 'Завершён')
    .reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
  return {
    total: total,
    done: done,
    sumAmount: sumAmount,
    sumDone: sumDone,
    pct: sumAmount > 0 ? Math.round((sumDone / sumAmount) * 100) : 0
  };
}

function openStagesDialog(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;
  stagesOrderId = orderId;
  hideError('#stage-error');
  $('#stage-form').reset();
  renderStages();
  $('#stages-dialog').showModal();
}

function renderStages() {
  const order = state.orders.find(o => o.id === stagesOrderId);
  if (!order) return;

  $('#stages-title').textContent = 'Смета: № ' + (order.number || '—') + ' — ' + (order.object || 'Без названия');

  const stages = order.stages || [];
  const progress = stagesProgress(order);

  // Прогресс
  const progressEl = $('#stages-progress');
  if (!stages.length) {
    progressEl.innerHTML = '<div class="stages-progress-text">Этапов пока нет. Добавьте первый этап работ.</div>';
  } else {
    progressEl.innerHTML =
      '<div class="stages-progress-text">Завершено ' + progress.done + ' из ' + progress.total +
      ' этапов · ' + progress.pct + '% по сумме</div>' +
      '<div class="stages-bar"><div class="stages-bar-fill" style="width:' + progress.pct + '%"></div></div>';
  }

  // Список этапов
  const list = $('#stages-list');
  if (!stages.length) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">' + iconSvg('clipboard') + '</div>' +
      '<p>Разбейте договор на этапы: фундамент, стены, кровля, отделка. ' +
      'У каждого этапа будет сумма и статус.</p></div>';
  } else {
    list.innerHTML = stages.map(s =>
      '<div class="stage-row' + (s.status === 'Завершён' ? ' is-done' : '') + '">' +
        '<div class="stage-row-name">' + esc(s.name) + '</div>' +
        '<div class="stage-row-amount">' + fmtMoney(s.amount) + '</div>' +
        '<select data-stage-status="' + esc(s.id) + '" aria-label="Статус этапа">' +
          STAGE_STATUSES.map(st => '<option' + (st === s.status ? ' selected' : '') + '>' + esc(st) + '</option>').join('') +
        '</select>' +
        '<button class="btn danger-ghost" type="button" data-action="delete-stage" data-id="' + esc(s.id) + '">Удалить</button>' +
      '</div>'
    ).join('');
  }

  // Итоги
  const contract = Number(order.amount) || 0;
  const diff = contract - progress.sumAmount;
  let totalHtml = '<div>Сумма сметы: <strong>' + fmtMoney(progress.sumAmount) + '</strong>' +
    ' · Договор: <strong>' + fmtMoney(contract) + '</strong></div>';
  if (stages.length && diff !== 0) {
    totalHtml += '<div class="diff">Сумма этапов отличается от договора на ' + fmtMoney(Math.abs(diff)) +
      (diff > 0 ? ' (договор больше)' : ' (смета больше)') + '.</div>';
  } else if (stages.length) {
    totalHtml += '<div class="ok">Сумма этапов совпадает с договором.</div>';
  }
  $('#stages-total').innerHTML = totalHtml;
}

function submitStage(event) {
  event.preventDefault();
  const order = state.orders.find(o => o.id === stagesOrderId);
  if (!order) return;

  const form = event.target;
  const name = form.elements['name'].value.trim();
  const amount = Number(form.elements['amount'].value) || 0;

  if (!name) {
    showError('#stage-error', 'Укажите название этапа.');
    form.elements['name'].focus();
    return;
  }
  if (amount <= 0) {
    showError('#stage-error', 'Укажите сумму этапа больше нуля.');
    form.elements['amount'].focus();
    return;
  }
  hideError('#stage-error');

  order.stages = order.stages || [];
  order.stages.push({
    id: uid(), name: name, amount: amount,
    status: STAGE_STATUSES[0], createdAt: Date.now()
  });

  save();
  form.reset();
  renderStages();
  renderOrders();
  form.elements['name'].focus();
}

function setStageStatus(stageId, status) {
  const order = state.orders.find(o => o.id === stagesOrderId);
  if (!order || !STAGE_STATUSES.includes(status)) return;
  const stage = (order.stages || []).find(s => s.id === stageId);
  if (!stage) return;
  stage.status = status;
  save();
  renderStages();
  renderOrders();
}

function deleteStage(stageId) {
  const order = state.orders.find(o => o.id === stagesOrderId);
  if (!order) return;
  if (!confirm('Удалить этот этап?')) return;
  order.stages = (order.stages || []).filter(s => s.id !== stageId);
  save();
  renderStages();
  renderOrders();
}

/* ---------- Настройки: реквизиты подрядчика ---------- */

function openSettingsDialog() {
  const form = $('#settings-form');
  const settings = state.settings || defaultSettings();
  SETTINGS_FIELDS.forEach(f => {
    if (form.elements[f]) form.elements[f].value = settings[f] || '';
  });
  updatePinStatus();
  snapshotForm(form);
  $('#settings-dialog').showModal();
}

function submitSettings(event) {
  event.preventDefault();
  const form = event.target;
  const settings = defaultSettings();
  SETTINGS_FIELDS.forEach(f => {
    settings[f] = (form.elements[f].value || '').trim();
  });
  state.settings = settings;
  save();
  $('#settings-dialog').close();
  renderAll();
}

/* ---------- Сумма прописью ---------- */

const WORD_TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать',
  'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const WORD_TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят',
  'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const WORD_HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот',
  'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const WORD_SCALES = [
  ['тысяча', 'тысячи', 'тысяч', true],
  ['миллион', 'миллиона', 'миллионов', false],
  ['миллиард', 'миллиарда', 'миллиардов', false],
  ['триллион', 'триллиона', 'триллионов', false]
];

function triadWords(n, female) {
  const units = female
    ? ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять']
    : ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  const parts = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(WORD_HUNDREDS[h]);
  if (rest >= 10 && rest < 20) {
    parts.push(WORD_TEENS[rest - 10]);
  } else {
    const t = Math.floor(rest / 10);
    const u = rest % 10;
    if (t) parts.push(WORD_TENS[t]);
    if (u) parts.push(units[u]);
  }
  return parts;
}

function numberToWords(num) {
  if (!num) return 'ноль';
  const groups = [];
  let n = Math.floor(Math.abs(num));
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  const parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const triad = groups[i];
    if (!triad) continue;
    if (i === 0) {
      parts.push(...triadWords(triad, false));
    } else if (i - 1 < WORD_SCALES.length) {
      const scale = WORD_SCALES[i - 1];
      parts.push(...triadWords(triad, scale[3]));
      parts.push(plural(triad, scale[0], scale[1], scale[2]));
    }
  }
  return parts.join(' ');
}

function amountInWords(value) {
  const num = Math.max(0, Number(value) || 0);
  let rub = Math.floor(num);
  let kop = Math.round((num - rub) * 100);
  // Если копейки округлились до 100, переносим их в рубли.
  if (kop >= 100) {
    rub += 1;
    kop = 0;
  }
  let text = numberToWords(rub) + ' ' + plural(rub, 'рубль', 'рубля', 'рублей');
  if (kop > 0) {
    text += ' ' + kop + ' ' + plural(kop, 'копейка', 'копейки', 'копеек');
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/* ---------- PIN-защита ---------- */

const PIN_HASH_KEY = 'stroyUchet.pinHash';
const PIN_SESSION_KEY = 'stroyUchet.pinUnlocked';

// Простой хэш (FNV-1a): PIN не хранится в открытом виде.
// Это не шифрование, а защита от случайного просмотра.
function hashPin(pin) {
  const text = 'stroyUchet:' + String(pin);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

function isPinEnabled() {
  try { return !!localStorage.getItem(PIN_HASH_KEY); } catch (e) { return false; }
}

function isUnlocked() {
  try { return sessionStorage.getItem(PIN_SESSION_KEY) === '1'; } catch (e) { return false; }
}

function checkLock() {
  const screen = $('#lock-screen');
  if (!screen) return;
  const needLock = isPinEnabled() && !isUnlocked();
  screen.hidden = !needLock;
  if (needLock) {
    const input = $('#lock-pin');
    input.value = '';
    hideError('#lock-error');
    setTimeout(() => input.focus(), 50);
  }
}

function submitLock(event) {
  event.preventDefault();
  const input = $('#lock-pin');
  const pin = input.value.trim();
  let expected = '';
  try { expected = localStorage.getItem(PIN_HASH_KEY) || ''; } catch (e) {}

  if (pin && hashPin(pin) === expected) {
    try { sessionStorage.setItem(PIN_SESSION_KEY, '1'); } catch (e) {}
    checkLock();
  } else {
    showError('#lock-error', 'Неверный PIN. Попробуйте ещё раз.');
    input.select();
  }
}

function updatePinStatus() {
  const status = $('#pin-status');
  if (status) {
    status.textContent = isPinEnabled()
      ? 'Защита включена. При следующем запуске потребуется PIN.'
      : 'Защита выключена.';
  }
  const input = $('#pin-new');
  if (input) input.value = '';
  hideError('#pin-error');
}

function submitPinSet() {
  const input = $('#pin-new');
  const pin = input.value.trim();

  if (!/^\d{4,12}$/.test(pin)) {
    showError('#pin-error', 'PIN должен состоять из 4–12 цифр.');
    input.focus();
    return;
  }

  try {
    localStorage.setItem(PIN_HASH_KEY, hashPin(pin));
    sessionStorage.setItem(PIN_SESSION_KEY, '1');
  } catch (e) {
    showError('#pin-error', 'Не удалось сохранить PIN в этом браузере.');
    return;
  }

  updatePinStatus();
  checkLock();
}

function clearPinProtection() {
  if (!isPinEnabled()) {
    updatePinStatus();
    return;
  }
  if (!confirm('Выключить защиту PIN-кодом? Приложение будет открываться без кода.')) return;
  try {
    localStorage.removeItem(PIN_HASH_KEY);
    sessionStorage.removeItem(PIN_SESSION_KEY);
  } catch (e) {}
  updatePinStatus();
  checkLock();
}

/* ---------- Документы: договор и акт ---------- */

let docsOrderId = null;

function docField(value) {
  const text = String(value ?? '').trim();
  return text ? esc(text) : '<span class="doc-line">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>';
}

function orgSettings() {
  return state.settings || defaultSettings();
}

function contractorBlock() {
  const s = orgSettings();
  const lines = ['<strong>' + docField(s.orgName) + '</strong>'];
  if (s.orgInn) lines.push('ИНН: ' + esc(s.orgInn));
  if (s.orgOgrn) lines.push('ОГРН/ОГРНИП: ' + esc(s.orgOgrn));
  if (s.orgAddress) lines.push('Адрес: ' + esc(s.orgAddress));
  if (s.orgPhone) lines.push('Телефон: ' + esc(s.orgPhone));
  if (s.orgBank) lines.push('Банк и счёт: ' + esc(s.orgBank));
  return lines.join('<br>');
}

function customerBlock(order) {
  const client = state.clients.find(c => c.id === order.clientId);
  const lines = ['<strong>' + docField(client ? client.name : '') + '</strong>'];
  if (client && client.phone) lines.push('Телефон: ' + esc(client.phone));
  if (client && client.address) lines.push('Адрес: ' + esc(client.address));
  return lines.join('<br>');
}

function docSignatures() {
  const s = orgSettings();
  const signer = s.orgSigner ? ' / ' + esc(s.orgSigner) + ' /' : '';
  const role = s.orgSignerRole ? esc(s.orgSignerRole) : 'Подрядчик';
  return '<table class="doc-sign"><tr>' +
    '<td><strong>Подрядчик</strong><br>' + role + '<br><br>_______________________' + signer + '<br>М.П.</td>' +
    '<td><strong>Заказчик</strong><br><br><br>_______________________<br>М.П.</td>' +
    '</tr></table>';
}

function buildContractDoc(order) {
  const today = fmtDate(todayISO());
  const amount = Number(order.amount) || 0;
  return '<h1>ДОГОВОР ПОДРЯДА</h1>' +
    '<div class="doc-sub">№ ' + docField(order.contractNo || order.number) + ' · ' + esc(today) + '</div>' +
    '<p>Настоящий договор заключён между:</p>' +
    '<table class="doc-parties"><tr>' +
      '<td><strong>Подрядчик</strong><br>' + contractorBlock() + '</td>' +
      '<td><strong>Заказчик</strong><br>' + customerBlock(order) + '</td>' +
    '</tr></table>' +
    '<h2>1. Предмет договора</h2>' +
    '<p>Подрядчик обязуется выполнить работы: <strong>' + docField(order.workType) + '</strong>, ' +
    'а Заказчик — принять и оплатить их.</p>' +
    '<p>Объект: ' + docField(order.object) + '.</p>' +
    '<h2>2. Стоимость работ</h2>' +
    '<p class="doc-total">Стоимость работ: ' + esc(fmtMoney(amount)) + ' (' + esc(amountInWords(amount)) + ').</p>' +
    '<h2>3. Сроки выполнения</h2>' +
    '<p>Начало работ: ' + esc(fmtDate(order.startDate)) + '.<br>' +
    'Окончание работ: ' + esc(fmtDate(order.endDate)) + '.</p>' +
    '<h2>4. Порядок сдачи и оплаты</h2>' +
    '<ol>' +
      '<li>Оплата производится Заказчиком в порядке и сроки, согласованные сторонами.</li>' +
      '<li>По завершении работ стороны подписывают акт выполненных работ.</li>' +
      '<li>Споры решаются путём переговоров, при недостижении согласия — в судебном порядке.</li>' +
    '</ol>' +
    '<p class="doc-muted">Документ сформирован автоматически в приложении «САМОНИСТРОЙ76». ' +
    'Перед подписанием проверьте данные и при необходимости дополните условия.</p>' +
    docSignatures();
}

function buildActDoc(order) {
  const today = fmtDate(todayISO());
  const amount = Number(order.amount) || 0;
  const paid = orderMoney(order).paid;
  return '<h1>АКТ ВЫПОЛНЕННЫХ РАБОТ</h1>' +
    '<div class="doc-sub">№ ' + docField(order.number) + ' · ' + esc(today) + '</div>' +
    '<p>К договору подряда № ' + docField(order.contractNo || order.number) + '</p>' +
    '<table class="doc-parties"><tr>' +
      '<td><strong>Подрядчик</strong><br>' + contractorBlock() + '</td>' +
      '<td><strong>Заказчик</strong><br>' + customerBlock(order) + '</td>' +
    '</tr></table>' +
    '<h2>Сведения о работах</h2>' +
    '<table>' +
      '<tr><td>Вид работ</td><td>' + docField(order.workType) + '</td></tr>' +
      '<tr><td>Объект</td><td>' + docField(order.object) + '</td></tr>' +
      '<tr><td>Период выполнения</td><td>' + esc(fmtDate(order.startDate)) + ' — ' + esc(fmtDate(order.endDate)) + '</td></tr>' +
      '<tr><td>Исполнитель</td><td>' + docField(order.crew) + '</td></tr>' +
    '</table>' +
    '<p class="doc-total">Стоимость выполненных работ: ' + esc(fmtMoney(amount)) +
    ' (' + esc(amountInWords(amount)) + ').</p>' +
    '<p>Оплачено на дату акта: ' + esc(fmtMoney(paid)) + '.</p>' +
    '<p>Работы выполнены в полном объёме, в установленные сроки и с надлежащим качеством. ' +
    'Заказчик претензий по объёму, качеству и срокам выполнения работ не имеет.</p>' +
    '<p class="doc-muted">Документ сформирован автоматически в приложении «САМОНИСТРОЙ76». ' +
    'Проверьте данные перед подписанием.</p>' +
    docSignatures();
}

function openDocsDialog(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;
  docsOrderId = orderId;
  $('#docs-title').textContent = 'Документы: № ' + (order.number || '—') + ' — ' + (order.object || 'Без названия');
  $('#docs-warning').hidden = !!(orgSettings().orgName || '').trim();
  renderDocPreview();
  $('#docs-dialog').showModal();
}

function renderDocPreview() {
  const order = state.orders.find(o => o.id === docsOrderId);
  if (!order) return;
  const type = $('#doc-type').value;
  $('#docs-preview').innerHTML = type === 'act' ? buildActDoc(order) : buildContractDoc(order);
}

function printCurrentDoc() {
  const order = state.orders.find(o => o.id === docsOrderId);
  if (!order) return;
  const root = $('#print-root');
  root.innerHTML = $('#docs-preview').innerHTML;
  window.print();
}

/* ---------- Резервная копия ---------- */

function downloadBackup() {
  const payload = {
    app: 'stroyUchet',
    version: 2,
    savedAt: new Date().toISOString(),
    state: state
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const stamp = now.getFullYear() + '-' +
    String(now.getMonth() + 1).padStart(2, '0') + '-' +
    String(now.getDate()).padStart(2, '0');

  const link = document.createElement('a');
  link.href = url;
  link.download = 'stroy-uchet-kopiya-' + stamp + '.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  try {
    localStorage.setItem(BACKUP_AT_KEY, String(Date.now()));
  } catch (e) {}
  updateBackupReminder();
}

async function importBackup(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const raw = (isPlainObject(data) && isPlainObject(data.state)) ? data.state : data;

    if (!isPlainObject(raw) || !Array.isArray(raw.clients) || !Array.isArray(raw.orders)) {
      throw new Error('Неверный формат');
    }

    const imported = sanitizeState(raw);
    const total = imported.clients.length + imported.orders.length;

    const question = total
      ? 'Заменить все текущие данные данными из копии?'
      : 'В файле нет клиентов и заказов. Заменить текущие данные пустым списком?';
    if (!confirm(question)) return;

    state = imported;
    save();

    try {
      renderAll();
    } catch (renderError) {
      console.error('Ошибка отображения после импорта:', renderError);
      alert('Данные загружены, но отобразить их не удалось. Скачайте копию и проверьте файл.');
      return;
    }

    alert('Копия загружена: ' + state.clients.length + ' клиентов, ' + state.orders.length + ' заказов.');
  } catch (e) {
    alert('Не удалось прочитать файл. Нужен файл резервной копии .json, созданный этим приложением.');
  }
}

/* ---------- Примеры для первого запуска ---------- */

function seedDemo() {
  if (state.clients.length || state.orders.length) return;

  const client1 = {
    id: uid(),
    name: 'Иван Петров',
    phone: '+7 900 123-45-67',
    address: 'ул. Садовая, 12',
    note: 'Частный дом, коттеджный посёлок «Сосны»',
    createdAt: Date.now() - 200000
  };
  const client2 = {
    id: uid(),
    name: 'ООО «Ромашка»',
    phone: '+7 495 000-11-22',
    address: 'г. Москва, ул. Ленина, 5, офис 3',
    note: 'Магазин, нужен регулярный уход за территорией',
    createdAt: Date.now() - 100000
  };

  state.clients.push(client1, client2);
  state.orders.push(
    {
      id: uid(),
      number: '001',
      clientId: client1.id,
      object: 'Дом 120 м², участок 6 соток',
      workType: 'Строительные работы',
      amount: 1850000,
      contractNo: 'Д-14/2026',
      crew: 'Бригада Сергея',
      startDate: '2026-11-10',
      endDate: '2027-02-28',
      status: 'В работе',
      note: 'Текущий этап: коробка и кровля',
      createdAt: Date.now() - 80000,
      payments: [
        { id: uid(), date: '2026-11-10', amount: 600000, kind: 'Аванс', note: 'На материалы и старт', createdAt: Date.now() - 79000 },
        { id: uid(), date: '2026-12-01', amount: 350000, kind: 'Этап', note: 'Закрыт этап фундамента', createdAt: Date.now() - 78000 }
      ],
      expenses: [
        { id: uid(), date: '2026-11-12', amount: 380000, category: 'Материалы', note: 'Пиломатериал, цемент, арматура', createdAt: Date.now() - 77000 },
        { id: uid(), date: '2026-11-20', amount: 150000, category: 'Бригада', note: 'Аванс бригаде', createdAt: Date.now() - 76000 },
        { id: uid(), date: '2026-11-28', amount: 45000, category: 'Техника', note: 'Аренда крана', createdAt: Date.now() - 75000 }
      ]
    },
    {
      id: uid(),
      number: '002',
      clientId: client2.id,
      object: 'Благоустройство территории у магазина',
      workType: 'Благоустройство',
      amount: 240000,
      contractNo: 'Д-15/2026',
      crew: 'Бригада Алексея',
      startDate: '2026-12-01',
      endDate: '2026-12-20',
      status: 'Новый',
      note: 'Плитка, бордюр, газон',
      createdAt: Date.now() - 70000,
      payments: [],
      expenses: [
        { id: uid(), date: '2026-12-02', amount: 50000, category: 'Материалы', note: 'Плитка и бордюр', createdAt: Date.now() - 69000 }
      ]
    }
  );
  state.seq.order = 3;

  save();
  renderAll();
}

/* ---------- Облачная синхронизация ---------- */

let cloudApplyingRemote = false;

function openCloudDialog() {
  const session = cloudGetSession();
  $('#cloud-logged-out').hidden = !!session;
  $('#cloud-logged-in').hidden = !session;
  hideError('#cloud-error');
  if (session) {
    $('#cloud-user').textContent = 'Вы вошли как: ' + (session.user.email || 'пользователь');
    renderCloudStatus();
  }
  $('#cloud-dialog').showModal();
}

function renderCloudStatus() {
  const el = $('#cloud-status');
  if (!el) return;
  if (!cloudGetSession()) {
    el.textContent = 'Не вошли в облако.';
    return;
  }
  el.textContent = cloudOnline
    ? 'Облако доступно. Данные синхронизируются автоматически при изменениях.'
    : 'Нет связи с облаком. Изменения сохраняются локально и отправятся при подключении.';
}

async function submitCloudSignIn(event) {
  event.preventDefault();
  const form = event.target;
  const email = form.elements['email'].value.trim();
  const password = form.elements['password'].value;

  hideError('#cloud-error');
  try {
    await cloudSignIn(email, password);
    await cloudSync();
    $('#cloud-dialog').close();
    form.reset();
  } catch (e) {
    showError('#cloud-error', e.message || 'Не удалось войти. Проверьте email и пароль.');
  }
}

async function submitCloudSignUp() {
  const form = $('#cloud-form');
  const email = form.elements['email'].value.trim();
  const password = form.elements['password'].value;

  hideError('#cloud-error');
  if (password.length < 6) {
    showError('#cloud-error', 'Пароль должен быть не короче 6 символов.');
    return;
  }

  try {
    const session = await cloudSignUp(email, password);
    if (session) {
      await cloudSync();
      $('#cloud-dialog').close();
      form.reset();
    } else {
      showError('#cloud-error', 'Проверьте почту и подтвердите email, затем войдите.');
    }
  } catch (e) {
    showError('#cloud-error', e.message || 'Не удалось создать аккаунт.');
  }
}

function cloudLogout() {
  cloudSignOut();
  cloudOnline = false;
  $('#cloud-dialog').close();
}

async function cloudSync() {
  if (!cloudEnabled() || !cloudGetSession()) return;

  try {
    const remote = await cloudFetchState();
    const localChange = readTs(CHANGE_AT_KEY);
    const remoteTime = remote ? Date.parse(remote.updated_at) : 0;
    const remoteState = remote ? remote.data : null;

    if (remoteState && remoteTime > localChange) {
      // Облачные данные новее — применяем их
      cloudApplyingRemote = true;
      state = sanitizeState(remoteState);
      save();
      cloudApplyingRemote = false;
      renderAll();
    } else if (localChange > remoteTime) {
      // Локальные новее — отправляем в облако
      await cloudSaveState(state);
    }
    cloudOnline = true;
  } catch (e) {
    cloudOnline = false;
  }
  renderCloudStatus();
}

/* ---------- События ---------- */

function switchTab(name) {
  $$('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === name));
  $$('.panel').forEach(panel => { panel.hidden = panel.id !== 'panel-' + name; });
}

function bindEvents() {
  $$('.tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('#client-search').addEventListener('input', renderClients);
  $('#order-search').addEventListener('input', renderOrders);
  $('#order-status').addEventListener('change', renderOrders);
  $('#money-search').addEventListener('input', renderMoneyJournal);
  $('#money-filter').addEventListener('change', renderMoneyJournal);
  $('#money-order-select').addEventListener('change', event => {
    const id = event.target.value;
    if (!id) return;
    event.target.value = '';
    openMoneyDialog(id);
  });

  $('#client-form').addEventListener('submit', submitClient);
  $('#order-form').addEventListener('submit', submitOrder);
  $('#payment-form').addEventListener('submit', submitPayment);
  $('#expense-form').addEventListener('submit', submitExpense);

  $('#report-period').addEventListener('change', renderReports);
  $('#report-from').addEventListener('change', renderReports);
  $('#report-to').addEventListener('change', renderReports);
  $('#report-csv').addEventListener('click', downloadReportCsv);

  $('#btn-settings').addEventListener('click', openSettingsDialog);
  $('#settings-form').addEventListener('submit', submitSettings);
  $('#lock-form').addEventListener('submit', submitLock);
  $('#pin-set').addEventListener('click', submitPinSet);
  $('#pin-clear').addEventListener('click', clearPinProtection);
  $('#doc-type').addEventListener('change', renderDocPreview);
  $('#doc-print').addEventListener('click', printCurrentDoc);
  $('#photo-input').addEventListener('change', handlePhotoInput);
  $('#stage-form').addEventListener('submit', submitStage);
  $('#crew-form').addEventListener('submit', submitCrew);
  $('#crew-search').addEventListener('input', renderCrews);
  $('#template-form').addEventListener('submit', submitTemplate);
  $('#order-template').addEventListener('change', event => {
    if (event.target.value) applyTemplate(event.target.value);
  });
  $('#stages-list').addEventListener('change', event => {
    const select = event.target.closest('[data-stage-status]');
    if (select) setStageStatus(select.dataset.stageStatus, select.value);
  });

  $('#btn-backup').addEventListener('click', downloadBackup);
  $('#btn-cloud').addEventListener('click', openCloudDialog);
  $('#cloud-form').addEventListener('submit', submitCloudSignIn);
  $('#cloud-signup').addEventListener('click', submitCloudSignUp);
  $('#cloud-logout').addEventListener('click', cloudLogout);
  $('#cloud-sync-now').addEventListener('click', cloudSync);
  $('#reminder-backup').addEventListener('click', downloadBackup);
  $('#reminder-later').addEventListener('click', dismissBackupReminder);
  $('#import-file').addEventListener('change', importBackup);

  document.addEventListener('click', event => {
    const closeBtn = event.target.closest('[data-close]');
    if (closeBtn) {
      const dialog = document.getElementById(closeBtn.dataset.close);
      if (dialog && dialog.open && confirmClose(dialog)) dialog.close();
      return;
    }

    const btn = event.target.closest('[data-action]');
    if (!btn) return;

    const id = btn.dataset.id;
    switch (btn.dataset.action) {
      case 'add-client': openClientDialog(); break;
      case 'edit-client': openClientDialog(id); break;
      case 'delete-client': deleteClient(id); break;
      case 'add-order': openOrderDialog(); break;
      case 'edit-order': openOrderDialog(id); break;
      case 'delete-order': deleteOrder(id); break;
      case 'duplicate-order': duplicateOrder(id); break;
      case 'money-order': openMoneyDialog(id); break;
      case 'stages-order': openStagesDialog(id); break;
      case 'docs-order': openDocsDialog(id); break;
      case 'photos-order': openPhotosDialog(id); break;
      case 'view-photo': viewPhoto(id); break;
      case 'delete-photo': deletePhoto(id); break;
      case 'delete-stage': deleteStage(id); break;
      case 'add-crew': openCrewDialog(); break;
      case 'edit-crew': openCrewDialog(id); break;
      case 'delete-crew': deleteCrew(id); break;
      case 'open-templates': openTemplatesDialog(); break;
      case 'delete-template': deleteTemplate(id); break;
      case 'delete-op': deleteOperation(btn.dataset.type, btn.dataset.order, id); break;
      case 'seed': seedDemo(); break;
    }
  });

  $$('dialog.modal').forEach(dialog => {
    dialog.addEventListener('click', event => {
      if (event.target === dialog && confirmClose(dialog)) dialog.close();
    });
    dialog.addEventListener('cancel', event => {
      if (!confirmClose(dialog)) event.preventDefault();
    });
  });
}

/* ---------- Запуск ---------- */

document.addEventListener('DOMContentLoaded', () => {
  load();
  if (!storageOk) showStorageWarning();
  fillOpSelects();
  bindEvents();
  renderAll();
  checkLock();
  cloudSync();
});
