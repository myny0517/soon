/* ============================================================
   작업 일지 · 오프라인(PWA) 서비스 워커
   ------------------------------------------------------------
   · 모든 경로를 상대 경로(./)로만 다뤄서 /worklog/, /ilji/, 루트 /
     어디에 올려도 그대로 동작한다. (sw.js 위치가 곧 앱의 기준 경로)
   · 앱 셸 5개 파일을 install 때 미리 캐시하고, 화면 이동은 캐시 우선
     → 비행기 모드·지하철에서도 첫 화면이 바로 열린다.
   · 파일을 고쳐 다시 올릴 때는 아래 VERSION을 올리면 된다(v1 → v2).
     activate에서 예전 캐시를 지우고 install에서 새로 담는다.
   ============================================================ */

var VERSION = "v2";
var CACHE_NAME = "hj-worklog-" + VERSION;
var CACHE_PREFIX = "hj-worklog-";

/* 앱 셸: 이 5개만 있으면 오프라인에서 화면 전체가 뜬다 */
var APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png"
];

/* ---------- install: 앱 셸 미리 담기 ---------- */
self.addEventListener("install", function (event) {
  event.waitUntil((async function () {
    var cache = await caches.open(CACHE_NAME);
    /* 하나가 실패해도 나머지는 담기도록 파일별로 처리(404·오프라인 설치 대비) */
    await Promise.all(APP_SHELL.map(async function (url) {
      try {
        var res = await fetch(new Request(url, { cache: "reload", credentials: "same-origin" }));
        if (res && (res.ok || res.type === "opaque")) {
          await cache.put(url, res.clone());
        }
      } catch (err) {
        /* 이 파일은 다음 접속 때 담는다 */
      }
    }));
    await self.skipWaiting();
  })());
});

/* ---------- activate: 예전 버전 캐시 정리 ---------- */
self.addEventListener("activate", function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (key) {
      if (key !== CACHE_NAME && key.indexOf(CACHE_PREFIX) === 0) {
        return caches.delete(key);
      }
      return null;
    }));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.disable(); } catch (err) {}
    }
    await self.clients.claim();
  })());
});

/* 새 버전으로 바로 넘어가기 */
self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/* ---------- 아이콘: base64 텍스트로만 올라간 호스팅 대응 ----------
   파일 자체가 PNG면 그대로 돌려주고, 아이콘 자리가 base64 글자로 저장돼 있으면
   (예: CodeSandbox는 바이너리 업로드를 글자로 저장) 실제 PNG 바이트로 바꿔 준다. */
async function iconResponse(url, res) {
  if (!/(^|\/)icon-(192|512)\.png$/.test(url.pathname) || !res) return res;
  try {
    var buf = await res.clone().arrayBuffer();
    var head = new Uint8Array(buf.slice(0, 4));
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
      return res;  /* 이미 진짜 PNG */
    }
    var txt = new TextDecoder().decode(buf).replace(/\s+/g, "");
    if (txt.indexOf("data:") === 0) txt = txt.split(",")[1] || "";
    var bin = atob(txt);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    if (!(out[0] === 0x89 && out[1] === 0x50)) return res;
    return new Response(out, { headers: { "Content-Type": "image/png", "Cache-Control": "max-age=86400" } });
  } catch (err) {
    return res;
  }
}

/* ---------- fetch: 캐시 우선, 없으면 네트워크 ---------- */
self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;  /* 외부 요청은 건드리지 않는다 */

  var isDoc = req.mode === "navigate" || req.destination === "document";

  event.respondWith((async function () {
    var cache = await caches.open(CACHE_NAME);

    /* 1) 캐시에 있으면 바로 (검색어 ?v=1·#해시가 붙어도 같은 파일로 본다) */
    var hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return iconResponse(url, hit);

    /* 2) 화면 이동은 index.html 캐시로 (하위 경로·쿼리와 무관하게 100% 열리도록) */
    if (isDoc) {
      var idx = await cache.match("./index.html", { ignoreSearch: true });
      if (!idx) idx = await cache.match("./", { ignoreSearch: true });
      if (idx) return idx;
    }

    /* 3) 네트워크 */
    try {
      var res = await fetch(req);
      if (res && res.ok && res.type === "basic") {
        cache.put(req, res.clone()).catch(function () {});
      }
      return iconResponse(url, res);
    } catch (err) {
      /* 4) 오프라인 마지막 보루 */
      var fb = await cache.match("./index.html", { ignoreSearch: true });
      if (!fb) fb = await cache.match("./", { ignoreSearch: true });
      if (isDoc && fb) return fb;

      var icon = await cache.match("./icon-192.png", { ignoreSearch: true });
      if (icon) return iconResponse(url, icon);

      return new Response("오프라인 상태입니다. 홈 화면의 ‘작업일지’ 아이콘으로 다시 열어 주세요.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
  })());
});
