/* 残高確認 Service Worker（キャッシュ専用・更新は手動だけ）
 *
 * ★ アプリのファイルを変更したら、次の2つを必ず行ってください。
 *   1. 下の CACHE_VERSION の数字を1つ上げる（例：'v4' → 'v5'）
 *   2. history.js の一番上に、更新履歴を1行追加する
 *
 * 通信するのは次の2つの場面だけです。
 *   - 初めてアプリを開いたとき（ファイルを端末に保存するため）
 *   - 設定の「最新版にする」を押したとき
 * それ以外は、キャッシュにないファイルでもネットに取りに行きません。
 *
 * 「最新版にする」は、公開中の sw.js から下の CACHE_VERSION と ASSETS を
 * 文字として読み取ります。この2つの書き方（形）は変えないでください。
 */
const CACHE_VERSION = 'v4';

const ASSETS = [
  './',
  './index.html',
  './style.css',
  './history.js',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
];

// キャッシュ名：okanecho-app-v3-（保存した時刻）
const CACHE_PREFIX = 'okanecho-app-';
// すべてのファイルを保存し終えた印。これがないキャッシュは使わない
const READY_MARK = './__ready';
const FETCH_TIMEOUT = 30000;

const savedAt = (name) => Number(name.slice(name.lastIndexOf('-') + 1));

// いま使うキャッシュ（保存が完了しているもののうち、一番新しいもの）
async function currentCache() {
  const names = (await caches.keys())
    .filter((name) => name.startsWith(CACHE_PREFIX))
    .sort((a, b) => savedAt(b) - savedAt(a));
  for (const name of names) {
    const cache = await caches.open(name);
    if (await cache.match(READY_MARK)) return { name, cache };
  }
  return null;
}

// 必ず GitHub Pages の最新ファイルを取る（途中のキャッシュを避けるため ?t= を付ける）
async function fetchLatest(url, signal) {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store', signal });
  if (!res.ok || res.redirected) throw new Error(`取得失敗: ${url} (${res.status})`);
  return res;
}

// 全ファイルを新しいキャッシュに保存し、成功したら古いキャッシュを消す。
// 1つでも失敗したら、今のキャッシュには何も影響しない
async function download(version, assets, signal) {
  const files = await Promise.all(
    assets.map(async (url) => [url, await fetchLatest(url, signal)])
  );
  const name = `${CACHE_PREFIX}${version}-${Date.now()}`;
  try {
    const cache = await caches.open(name);
    await Promise.all(files.map(([url, res]) => cache.put(url, res)));
    await cache.put(READY_MARK, new Response('ok'));
  } catch (err) {
    await caches.delete(name);
    throw err;
  }
  await deleteCachesExcept(name);
}

async function deleteCachesExcept(keep) {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith('okanecho-') && name !== keep)
      .map((name) => caches.delete(name))
  );
}

// 「最新版にする」の処理
async function updateApp() {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT);
  try {
    const text = await (await fetchLatest('./sw.js', abort.signal)).text();
    const version = text.match(/^const CACHE_VERSION = '(v\d+)';/m);
    const list = text.match(/^const ASSETS = \[([^\]]*)\];/m);
    const assets = list ? [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
    if (!version || assets.length === 0) throw new Error('sw.js を読み取れませんでした');
    await download(version[1], assets, abort.signal);
    return { ok: true, version: version[1] };
  } catch (err) {
    console.warn('更新失敗', err);
    // fetch は通信できないとき TypeError、時間切れのとき AbortError になる
    return { ok: false, offline: err.name === 'TypeError' || err.name === 'AbortError' };
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      // Chrome が自動で新しい sw.js を見つけた場合はここで終わり。
      // ファイルは取りに行かず、画面も今の版のまま変わらない
      if (await currentCache()) return;
      await download(CACHE_VERSION, ASSETS);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'UPDATE' || !event.ports[0]) return;
  event.waitUntil(updateApp().then((result) => event.ports[0].postMessage(result)));
});

// キャッシュだけで応答する。見つからなくてもネットには取りに行かない
self.addEventListener('fetch', (event) => {
  event.respondWith(respond(event.request));
});

async function respond(req) {
  const current = await currentCache();
  if (current && req.method === 'GET') {
    const hit =
      (await current.cache.match(req, { ignoreSearch: true })) ||
      (req.mode === 'navigate' && (await current.cache.match('./index.html')));
    if (hit) return hit;
  }
  if (!current && req.mode === 'navigate') return recoveryPage();
  return new Response('', { status: 504, statusText: 'Not in cache' });
}

// 万一キャッシュが端末から消えていた場合の画面（ボタンを押したときだけ通信する）
function recoveryPage() {
  return new Response(
    `<!DOCTYPE html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>残高確認</title>
<body style="font-family:system-ui;padding:24px;line-height:1.7">
<p>アプリのファイルが端末から消えています。<br>ネットにつないで、下のボタンを押してください。</p>
<button style="font-size:18px;padding:14px 22px">最新版にする</button><p id="msg"></p>
<script>
document.querySelector('button').onclick = async () => {
  const msg = document.getElementById('msg');
  msg.textContent = '取得しています…';
  const reg = await navigator.serviceWorker.getRegistration();
  const ch = new MessageChannel();
  ch.port1.onmessage = (e) => {
    if (e.data.ok) location.reload();
    else msg.textContent = '取得できませんでした。通信状態を確認してください。';
  };
  reg.active.postMessage({ type: 'UPDATE' }, [ch.port2]);
};
</script>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
