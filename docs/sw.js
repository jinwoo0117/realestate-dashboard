// 앱 껍데기(화면 파일)는 저장해 두고, 데이터(data/)는 항상 새로 받되 인터넷이 안 되면 마지막에 받은 걸 보여줘요.
const VER = "v5";
const SHELL = ["./", "index.html", "calc.js", "eligibility.js", "public-notes.json", "app.js", "terms.js", "style.css", "manifest.webmanifest", "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css", "icons/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open("shell-" + VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.endsWith(VER)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // 지도 그림 등 바깥 파일은 브라우저에 맡김
  // 화면 파일·데이터 모두 '새로 받기 우선, 안 되면 저장본'
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open((u.pathname.includes("/data/") ? "data-" : "shell-") + VER).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r
    // 저장본도 없을 때: 화면을 여는 요청에만 첫 화면을 주고, 데이터에는 실패를 그대로 알려요 (HTML을 데이터로 읽는 오류 방지)
    || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
