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

function emptyData() {
  return { version: 1, accounts: [], transactions: [] };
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
  return { version: 1, accounts, transactions };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : emptyData();
  } catch (e) {
    console.error(e);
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

function finalBalance() {
  return data.transactions.reduce((s, t) => s + (t.type === 'in' ? t.amount : -t.amount), startTotal());
}

function sortedTransactions() {
  return [...data.transactions].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq
  );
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
    li.textContent = '口座がありません。「＋ 口座を追加」から登録してください。';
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

function renderTransactions() {
  const list = $('#txList');
  list.replaceChildren();
  const today = todayStr();
  const txs = sortedTransactions();

  for (const t of txs) {
    const past = t.date < today;
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tx-row ${t.type}${past ? ' past' : ''}`;
    btn.addEventListener('click', () => openTxDialog(t.id));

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
    if (past) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = '済';
      date.append(badge);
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

  $('#txEmpty').hidden = txs.length > 0;
  $('#txCount').textContent = txs.length ? `（${txs.length}件）` : '';
}

function render() {
  renderAccounts();
  renderTransactions();
  setAmount($('#finalBalance'), finalBalance());
}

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

/* ---------- 設定 ---------- */

const settingsDialog = $('#settingsDialog');

$('#settingsBtn').addEventListener('click', async () => {
  settingsDialog.showModal();
  // バージョンは sw.js のキャッシュ名から表示する
  let ver = '';
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      const k = keys.find((x) => x.startsWith('okanecho-'));
      if (k) ver = k.replace('okanecho-', '');
    }
  } catch (_) { /* 無視 */ }
  $('#versionText').textContent = ver ? `おかね帳 ${ver}` : 'おかね帳';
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
      `口座 ${imported.accounts.length}件・入出金 ${imported.transactions.length}件 を読み込みます。\n` +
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
  if (!confirm('すべての口座と入出金を消去します。\nこの操作は元に戻せません。よろしいですか？')) return;
  data = emptyData();
  save();
  render();
  settingsDialog.close();
  showToast('全データを消去しました');
});

/* ---------- トースト ---------- */

let toastTimer = null;
function showToast(text, actionLabel = null, onAction = null) {
  const toast = $('#toast');
  const btn = $('#toastAction');
  $('#toastText').textContent = text;
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || '';
  btn.onclick = onAction;
  toast.hidden = false;
  clearTimeout(toastTimer);
  if (!actionLabel) toastTimer = setTimeout(() => (toast.hidden = true), 2500);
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

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // 初回インストール時は何もしない
    showToast('新しいバージョンがあります', '更新', () => location.reload());
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW登録失敗', err));
  });
}

render();
