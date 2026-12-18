'use strict';

/* ============================================================
 * おかね帳 - データはすべて localStorage に保存（外部送信なし）
 * ============================================================ */

const STORAGE_KEY = 'okanecho-data';
const MAX_AMOUNT = 999999999999; // 1兆円未満

const $ = (sel) => document.querySelector(sel);

/* ---------- ユーティリティ ---------- */

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ローカル時刻での今日 (YYYY-MM-DD)
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function isMonthStr(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

// 'YYYY-MM…' ⇔ 通し月番号（年×12＋月−1）
function monthIndex(s) {
  return Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
}

// 通し月番号と日 → 'YYYY-MM-DD'。その月にない日は月末の日にする
function dateInMonth(idx, day) {
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  const last = new Date(y, m, 0).getDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

// ¥1,234 形式（マイナスは −¥1,234）
function yen(n) {
  const s = '¥' + Math.abs(n).toLocaleString('ja-JP');
  return n < 0 ? '−' + s : s;
}

const WEEKDAYS = '日月火水木金土';
function formatDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return { year: y !== new Date().getFullYear() ? `${y}年` : '', md: `${m}/${d}(${wd})` };
}

// 入力文字列 → 整数（全角数字・カンマ・¥ 対応）。不正なら NaN
function parseAmount(str) {
  const s = String(str)
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，¥￥\s]/g, '');
  if (!/^\d+$/.test(s)) return NaN;
  return Number(s);
}

// 入力中にカンマ区切りを付ける
function formatAmountInput(input) {
  const digits = input.value
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, '')
    .replace(/^0+(?=\d)/, '')
    .slice(0, 12);
  input.value = digits ? Number(digits).toLocaleString('ja-JP') : '';
}

/* ---------- データ ---------- */

// version 1：accounts, transactions
// version 2：recurring（定期引き落とし）を追加。version 1 のデータは normalize で変換される
function emptyData() {
  return { version: 2, accounts: [], transactions: [], recurring: [] };
}

// 読み込んだデータを検証・整形する（不正なら例外）
function normalize(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.accounts) || !Array.isArray(d.transactions)) {
    throw new Error('おかね帳のデータ形式ではありません。');
  }
  const accounts = d.accounts
    .filter((a) => a && typeof a === 'object')
    .map((a) => ({
      id: String(a.id || uid()),
      name: String(a.name ?? '').slice(0, 30) || '口座',
      balance: Math.min(Math.max(toInt(a.balance), -MAX_AMOUNT), MAX_AMOUNT),
    }));
  const transactions = d.transactions
    .filter((t) => t && typeof t === 'object' && isDateStr(t.date))
    .map((t, i) => ({
      id: String(t.id || uid()),
      date: t.date,
      type: t.type === 'in' ? 'in' : 'out',
      label: String(t.label ?? '').slice(0, 40),
      amount: Math.min(Math.abs(toInt(t.amount)), MAX_AMOUNT),
      seq: Number.isFinite(Number(t.seq)) ? Number(t.seq) : i,
    }));
  const recurring = (Array.isArray(d.recurring) ? d.recurring : [])
    .filter((r) => r && typeof r === 'object' && isMonthStr(r.start))
    .map((r) => ({
      id: String(r.id || uid()),
      label: String(r.label ?? '').slice(0, 40),
      amount: Math.min(Math.abs(toInt(r.amount)), MAX_AMOUNT),
      day: Math.min(Math.max(toInt(r.day), 1), 31),
      interval: Number(r.interval) === 2 ? 2 : 1, // 1＝毎月、2＝隔月
      start: r.start, // 開始月 YYYY-MM
    }));
  return { version: 2, accounts, transactions, recurring };
}

function loadData() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : emptyData();
  } catch (e) {
    console.error(e);
    // 読めなかったデータは上書きで失われないよう別名で残しておく
    try { if (raw) localStorage.setItem(STORAGE_KEY + '-broken', raw); } catch (_) { /* 無視 */ }
    return emptyData();
  }
}

let data = loadData();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    alert('保存に失敗しました。端末の空き容量を確認してください。');
  }
}

function nextSeq() {
  return data.transactions.reduce((m, t) => Math.max(m, t.seq), 0) + 1;
}

/* ---------- 計算 ---------- */

function startTotal() {
  return data.accounts.reduce((s, a) => s + a.balance, 0);
}

// 計算の対象とする最後の月：手動入力の一番最後の日付の月（1件もなければ今月）
function lastMonth() {
  const last = data.transactions.reduce((m, t) => (t.date > m ? t.date : m), '');
  return monthIndex(last || todayStr());
}

// 定期引き落としを、指定した月の月末まで1回ずつの出金に展開する
function expandRecurring(endMonth) {
  const rows = [];
  for (const r of data.recurring) {
    for (let m = monthIndex(r.start); m <= endMonth; m += r.interval) {
      rows.push({ recurId: r.id, date: dateInMonth(m, r.day), type: 'out', label: r.label, amount: r.amount });
    }
  }
  return rows;
}

// 一覧に出す全行（手動入力＋定期）。日付の古い順、同じ日は手動入力が先
function allRows(endMonth) {
  const manual = [...data.transactions].sort((a, b) => a.seq - b.seq);
  return [...manual, ...expandRecurring(endMonth)].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0
  );
}

function balanceOf(rows) {
  return rows.reduce((s, t) => s + (t.type === 'in' ? t.amount : -t.amount), startTotal());
}

/* ---------- 描画 ---------- */

function setAmount(el, n) {
  el.textContent = yen(n);
  el.classList.toggle('negative', n < 0);
}

function renderAccounts() {
  const list = $('#accountList');
  list.replaceChildren();
  if (data.accounts.length === 0) {
    const li = document.createElement('li');
    li.className = 'account-empty';
    li.textContent = '口座がまだありません。';
    list.append(li);
  }
  for (const a of data.accounts) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'account-row';
    btn.addEventListener('click', () => openAccountDialog(a.id));

    const name = document.createElement('span');
    name.className = 'account-name';
    name.textContent = a.name;
    const amt = document.createElement('span');
    amt.className = 'amount';
    setAmount(amt, a.balance);

    btn.append(name, amt);
    li.append(btn);
    list.append(li);
  }
  setAmount($('#startTotal'), startTotal());
}

function recurCycleText(r) {
  return `${r.interval === 2 ? '隔月' : '毎月'}${r.day}日`;
}

function monthText(s) {
  return `${Number(s.slice(0, 4))}年${Number(s.slice(5, 7))}月`;
}

function renderRecurring() {
  const list = $('#recurList');
  list.replaceChildren();
  if (data.recurring.length === 0) {
    const li = document.createElement('li');
    li.className = 'account-empty';
    li.textContent = '登録すると、自動で出金として計算に入ります。';
    list.append(li);
  }
  for (const r of [...data.recurring].sort((a, b) => a.day - b.day)) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'account-row';
    btn.addEventListener('click', () => openRecurDialog(r.id));

    const info = document.createElement('span');
    info.className = 'recur-info';
    const name = document.createElement('span');
    name.className = 'account-name';
    name.textContent = r.label || '（項目なし）';
    const sub = document.createElement('span');
    sub.className = 'recur-sub';
    sub.textContent = `${recurCycleText(r)}・${monthText(r.start)}から`;
    info.append(name, sub);

    const amt = document.createElement('span');
    amt.className = 'amount';
    amt.textContent = yen(r.amount);

    btn.append(info, amt);
    li.append(btn);
    list.append(li);
  }
  $('#recurCount').textContent = `（${data.recurring.length}件）`;
}

function makeBadge(text, cls = '') {
  const badge = document.createElement('span');
  badge.className = `badge ${cls}`.trim();
  badge.textContent = text;
  return badge;
}

// 「◯年◯月末の残高」の行
function makeMonthRow(month, balance) {
  const li = document.createElement('li');
  li.className = 'month-row';
  const label = document.createElement('span');
  label.textContent = `${monthText(dateInMonth(month, 1))}末の残高`;
  const amt = document.createElement('span');
  amt.className = 'amount';
  setAmount(amt, balance);
  li.append(label, amt);
  return li;
}

function renderTransactions(txs, endMonth) {
  const list = $('#txList');
  list.replaceChildren();
  const today = todayStr();

  // 月末の行は、今月から一覧の最後の月まで。残高は過去の分も含めて上から順に足し引きする
  let balance = startTotal();
  let month = monthIndex(today);
  const closeMonthsBefore = (limit) => {
    for (; month < limit; month++) list.append(makeMonthRow(month, balance));
  };

  for (const t of txs) {
    closeMonthsBefore(monthIndex(t.date));
    balance += t.type === 'in' ? t.amount : -t.amount;

    const past = t.date < today;
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tx-row ${t.type}${past ? ' past' : ''}`;
    btn.addEventListener('click', () => (t.recurId ? openRecurDialog(t.recurId) : openTxDialog(t.id)));

    const f = formatDate(t.date);
    const date = document.createElement('span');
    date.className = 'tx-date';
    if (f.year) {
      const y = document.createElement('span');
      y.textContent = f.year;
      date.append(y);
    }
    const md = document.createElement('span');
    md.textContent = f.md;
    date.append(md);
    if (past || t.recurId) {
      const badges = document.createElement('span');
      badges.className = 'badges';
      if (past) badges.append(makeBadge('済'));
      if (t.recurId) badges.append(makeBadge('定期', 'recur'));
      date.append(badges);
    }

    const label = document.createElement('span');
    label.className = 'tx-label' + (t.label ? '' : ' no-label');
    label.textContent = t.label || '（項目なし）';

    const amt = document.createElement('span');
    amt.className = 'tx-amount amount';
    amt.textContent = (t.type === 'in' ? '+' : '−') + yen(t.amount);

    btn.append(date, label, amt);
    li.append(btn);
    list.append(li);
  }

  if (txs.length > 0) closeMonthsBefore(endMonth + 1);

  $('#txEmpty').hidden = txs.length > 0;
  $('#txCount').textContent = txs.length ? `（${txs.length}件）` : '';
}

function render() {
  const endMonth = lastMonth();
  const rows = allRows(endMonth);
  renderAccounts();
  renderRecurring();
  renderTransactions(rows, endMonth);
  $('#finalLabel').textContent = `${monthText(dateInMonth(endMonth, 1))}末の残高`;
  setAmount($('#finalBalance'), balanceOf(rows));
}

/* ---------- 折りたたみ（最初の合計額・定期引き落とし） ---------- */

document.querySelectorAll('[data-fold]').forEach((btn) =>
  btn.addEventListener('click', () => {
    const open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', String(open));
    document.getElementById(btn.dataset.fold).hidden = !open;
  })
);

/* ---------- ダイアログ共通 ---------- */

document.querySelectorAll('dialog [data-close]').forEach((b) =>
  b.addEventListener('click', () => b.closest('dialog').close())
);
// 背景タップで閉じる
document.querySelectorAll('dialog').forEach((dlg) =>
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  })
);
document.querySelectorAll('.amount-input').forEach((inp) =>
  inp.addEventListener('input', () => formatAmountInput(inp))
);

function showError(el, msg) {
  el.textContent = msg;
  el.hidden = !msg;
}

/* ---------- 入出金ダイアログ ---------- */

const txDialog = $('#txDialog');
const txForm = $('#txForm');
let editingTxId = null;

function openTxDialog(id = null) {
  editingTxId = id;
  const t = id ? data.transactions.find((x) => x.id === id) : null;
  $('#txDialogTitle').textContent = t ? '入出金を編集' : '入出金を追加';
  txForm.type.value = t ? t.type : 'out';
  txForm.date.value = t ? t.date : todayStr();
  txForm.label.value = t ? t.label : '';
  txForm.amount.value = t ? t.amount.toLocaleString('ja-JP') : '';
  $('#txDeleteBtn').hidden = !t;
  showError($('#txError'), '');
  txDialog.showModal();
  if (!t) txForm.label.focus();
}

txForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const date = txForm.date.value;
  const amount = parseAmount(txForm.amount.value);
  if (!isDateStr(date)) return showError($('#txError'), '日付を入力してください。');
  if (date > '2099-12-31') return showError($('#txError'), '日付は2099年までで入力してください。');
  if (!amount || amount <= 0) return showError($('#txError'), '金額を入力してください。');
  if (amount > MAX_AMOUNT) return showError($('#txError'), '金額が大きすぎます。');

  const values = {
    date,
    type: txForm.type.value === 'in' ? 'in' : 'out',
    label: txForm.label.value.trim().slice(0, 40),
    amount,
  };
  if (editingTxId) {
    const t = data.transactions.find((x) => x.id === editingTxId);
    if (t) Object.assign(t, values);
  } else {
    data.transactions.push({ id: uid(), seq: nextSeq(), ...values });
  }
  save();
  render();
  txDialog.close();
});

$('#txDeleteBtn').addEventListener('click', () => {
  const t = data.transactions.find((x) => x.id === editingTxId);
  if (!t) return;
  if (!confirm(`「${t.label || '（項目なし）'}」${yen(t.amount)} を削除しますか？`)) return;
  data.transactions = data.transactions.filter((x) => x.id !== editingTxId);
  save();
  render();
  txDialog.close();
});

$('#addTxBtn').addEventListener('click', () => openTxDialog());

/* ---------- 口座ダイアログ ---------- */

const accountDialog = $('#accountDialog');
const accountForm = $('#accountForm');
let editingAccountId = null;

function openAccountDialog(id = null) {
  editingAccountId = id;
  const a = id ? data.accounts.find((x) => x.id === id) : null;
  $('#accountDialogTitle').textContent = a ? '口座を編集' : '口座を追加';
  accountForm.name.value = a ? a.name : '';
  accountForm.balance.value = a ? Math.max(a.balance, 0).toLocaleString('ja-JP') : '';
  $('#accountDeleteBtn').hidden = !a;
  showError($('#accountError'), '');
  accountDialog.showModal();
  if (!a) accountForm.name.focus();
}

accountForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = accountForm.name.value.trim().slice(0, 30);
  const raw = accountForm.balance.value.trim();
  const balance = raw === '' ? 0 : parseAmount(raw);
  if (!name) return showError($('#accountError'), '口座名を入力してください。');
  if (Number.isNaN(balance)) return showError($('#accountError'), '残高は数字で入力してください。');
  if (balance > MAX_AMOUNT) return showError($('#accountError'), '金額が大きすぎます。');

  if (editingAccountId) {
    const a = data.accounts.find((x) => x.id === editingAccountId);
    if (a) Object.assign(a, { name, balance });
  } else {
    data.accounts.push({ id: uid(), name, balance });
  }
  save();
  render();
  accountDialog.close();
});

$('#accountDeleteBtn').addEventListener('click', () => {
  const a = data.accounts.find((x) => x.id === editingAccountId);
  if (!a) return;
  if (!confirm(`口座「${a.name}」を削除しますか？`)) return;
  data.accounts = data.accounts.filter((x) => x.id !== editingAccountId);
  save();
  render();
  accountDialog.close();
});

$('#addAccountBtn').addEventListener('click', () => openAccountDialog());

/* ---------- 定期引き落としダイアログ ---------- */

const recurDialog = $('#recurDialog');
const recurForm = $('#recurForm');
let editingRecurId = null;

for (let d = 1; d <= 31; d++) recurForm.day.add(new Option(`${d}日`, d));

// 「いつから引かれるか」を保存前に見せる
function updateRecurPreview() {
  const start = recurForm.start.value;
  const day = Number(recurForm.day.value);
  if (!isMonthStr(start)) {
    $('#recurPreview').textContent = '';
    return;
  }
  const idx = monthIndex(start);
  const step = Number(recurForm.interval.value);
  const days = [0, 1, 2].map((i) => {
    const [y, m, d] = dateInMonth(idx + step * i, day).split('-').map(Number);
    return i === 0 ? `${y}/${m}/${d}` : `${m}/${d}`;
  });
  $('#recurPreview').textContent =
    `引き落とし：${days.join('、')} …` + (day > 28 ? '（その日がない月は月末）' : '');
}
recurForm.addEventListener('input', updateRecurPreview);

function openRecurDialog(id = null) {
  editingRecurId = id;
  const r = id ? data.recurring.find((x) => x.id === id) : null;
  $('#recurDialogTitle').textContent = r ? '定期引き落としを編集' : '定期引き落としを追加';
  recurForm.label.value = r ? r.label : '';
  recurForm.amount.value = r ? r.amount.toLocaleString('ja-JP') : '';
  recurForm.interval.value = String(r ? r.interval : 1);
  recurForm.day.value = String(r ? r.day : new Date().getDate());
  recurForm.start.value = r ? r.start : todayStr().slice(0, 7);
  $('#recurDeleteBtn').hidden = !r;
  showError($('#recurError'), '');
  updateRecurPreview();
  recurDialog.showModal();
  if (!r) recurForm.label.focus();
}

recurForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const amount = parseAmount(recurForm.amount.value);
  const start = recurForm.start.value;
  if (!amount) return showError($('#recurError'), '金額を入力してください。');
  if (!isMonthStr(start)) return showError($('#recurError'), '開始月を入力してください。');
  if (start < '2000-01' || start > '2099-12') {
    return showError($('#recurError'), '開始月は2000年から2099年までで入力してください。');
  }

  const values = {
    label: recurForm.label.value.trim().slice(0, 40),
    amount,
    day: Number(recurForm.day.value),
    interval: Number(recurForm.interval.value),
    start,
  };
  if (editingRecurId) {
    const r = data.recurring.find((x) => x.id === editingRecurId);
    if (r) Object.assign(r, values);
  } else {
    data.recurring.push({ id: uid(), ...values });
  }
  save();
  render();
  recurDialog.close();
});

$('#recurDeleteBtn').addEventListener('click', () => {
  const r = data.recurring.find((x) => x.id === editingRecurId);
  if (!r) return;
  if (!confirm(`定期引き落とし「${r.label || '（項目なし）'}」を削除しますか？\n「済」の分も含めて、一覧と計算からすべて消えます。`)) return;
  data.recurring = data.recurring.filter((x) => x.id !== editingRecurId);
  save();
  render();
  recurDialog.close();
});

$('#addRecurBtn').addEventListener('click', () => openRecurDialog());

/* ---------- 設定 ---------- */

const settingsDialog = $('#settingsDialog');

const versionLabel = (v) => `バージョン ${v.replace('v', '')}`;

// 今使っている版は、保存されているキャッシュの名前（okanecho-app-v3-時刻）から分かる
async function currentVersion() {
  if (!('caches' in window)) return null;
  const found = (await caches.keys())
    .map((name) => name.match(/^okanecho-app-(v\d+)-(\d+)$/))
    .filter(Boolean)
    .sort((a, b) => Number(b[2]) - Number(a[2]));
  return found.length ? found[0][1] : null;
}

function setUpdateStatus(text) {
  $('#updateStatus').textContent = text;
  $('#updateStatus').hidden = !text;
}

for (const [date, text] of UPDATE_HISTORY) {
  const li = document.createElement('li');
  const time = document.createElement('time');
  time.dateTime = date;
  time.textContent = date.replaceAll('-', '/');
  li.append(time, text);
  $('#historyList').append(li);
}

$('#settingsBtn').addEventListener('click', async () => {
  setUpdateStatus('');
  settingsDialog.showModal();
  const v = await currentVersion().catch(() => null);
  $('#versionText').textContent = v ? versionLabel(v) : 'バージョン —';
});

/* ---------- 最新版にする（押したときだけ通信する） ---------- */

const UPDATED_KEY = 'okanecho-updated'; // 再読み込み後にメッセージを出すための一時的な印

// Service Worker に更新を頼み、結果を待つ
function requestUpdate(worker) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => resolve(e.data);
    setTimeout(() => resolve({ ok: false, offline: true }), 40000);
    worker.postMessage({ type: 'UPDATE' }, [channel.port2]);
  });
}

$('#updateBtn').addEventListener('click', async () => {
  const btn = $('#updateBtn');
  btn.disabled = true;
  setUpdateStatus('最新版を取得しています…');
  try {
    const reg = 'serviceWorker' in navigator && (await navigator.serviceWorker.getRegistration());
    if (!reg || !reg.active) {
      setUpdateStatus('更新の準備ができていません。アプリを開き直してからもう一度押してください。');
      return;
    }
    const result = await requestUpdate(reg.active);
    if (result.ok) {
      sessionStorage.setItem(UPDATED_KEY, result.version);
      location.reload();
    } else {
      setUpdateStatus(
        result.offline
          ? 'オフラインのため更新できませんでした'
          : '更新できませんでした。しばらくしてからもう一度押してください。'
      );
    }
  } finally {
    btn.disabled = false;
  }
});

$('#exportBtn').addEventListener('click', () => {
  const payload = { app: 'okanecho', exportedAt: new Date().toISOString(), ...data };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `okanecho-backup-${todayStr()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('バックアップを書き出しました（ダウンロードフォルダ）');
});

$('#importBtn').addEventListener('click', () => $('#importFile').click());

$('#importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const imported = normalize(JSON.parse(await file.text()));
    const msg =
      `口座 ${imported.accounts.length}件・入出金 ${imported.transactions.length}件・定期引き落とし ${imported.recurring.length}件 を読み込みます。\n` +
      '現在のデータはすべて置き換えられます。よろしいですか？';
    if (!confirm(msg)) return;
    data = imported;
    save();
    render();
    settingsDialog.close();
    showToast('データを読み込みました');
  } catch (err) {
    alert('読み込みに失敗しました。\n' + (err && err.message ? err.message : ''));
  }
});

$('#clearBtn').addEventListener('click', () => {
  if (!confirm('すべての口座・入出金・定期引き落としを消去します。\nこの操作は元に戻せません。よろしいですか？')) return;
  data = emptyData();
  save();
  render();
  settingsDialog.close();
  showToast('全データを消去しました');
});

/* ---------- トースト ---------- */

let toastTimer = null;
function showToast(text, ms = 2500) {
  const toast = $('#toast');
  $('#toastText').textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), ms);
}

/* ---------- 日付が変わったら「済」表示を更新 ---------- */

let lastDay = todayStr();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && todayStr() !== lastDay) {
    lastDay = todayStr();
    render();
  }
});

/* ---------- 他タブでの変更を反映 ---------- */

window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) {
    data = loadData();
    render();
  }
});

/* ---------- Service Worker ---------- */

// 登録は初回だけ。自動の更新チェックはしない（更新は「最新版にする」だけ）。
// updateViaCache: 'all' は、Chrome 自体が行う sw.js の確認をできるだけ減らすための指定
async function setupServiceWorker() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg && reg.updateViaCache === 'all') return;
  await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'all' });
}
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    setupServiceWorker().catch((err) => console.warn('SW登録失敗', err));
  });
}

render();

const updatedVersion = sessionStorage.getItem(UPDATED_KEY);
if (updatedVersion) {
  sessionStorage.removeItem(UPDATED_KEY);
  showToast(`最新版になりました（${versionLabel(updatedVersion).replace(' ', '')}）`, 5000);
}
