/* Guarda o site no aparelho, para abrir sem rede. Não toca nos pedidos ao Kamaitachi. */
const CACHE = "vf-calc-1";
const HOME = new URL("./", self.location).href;
const CHARTS = new URL("charts.json", self.location).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch(HOME, { cache: "reload" });
    const html = await page.clone().text();
    // Os nomes dos ficheiros mudam em cada versão: lê-os da própria página.
    const files = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|png|webmanifest))"/g)].map((m) => new URL(m[1], HOME).href);
    await cache.put(HOME, page);
    await cache.addAll([CHARTS, ...files]);
    for (const file of files.filter((f) => f.endsWith(".css"))) {
      const css = await (await cache.match(file)).text();
      await cache.addAll([...css.matchAll(/url\(["']?([^"')]+\.woff2)/g)].map((m) => new URL(m[1], file).href));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("vf-calc-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

const save = async (key, response) => {
  if (response.ok) await (await caches.open(CACHE)).put(key, response.clone());
  return response;
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // O plugin do jogo responde sempre com o estado do momento.
  if (url.pathname.startsWith("/companion/")) return;
  // As imagens das charts são grandes e já ficam na cache do browser.
  if (url.pathname.includes("/chart-img/")) return;
  if (request.method !== "GET" || url.origin !== self.location.origin || !url.href.startsWith(HOME)) return;
  if (request.mode === "navigate") {
    // Rede primeiro, para apanhar versões novas. "?user=" é sempre a mesma página.
    event.respondWith(fetch(request).then((r) => save(HOME, r)).catch(async () => (await caches.match(HOME)) ?? Response.error()));
  } else if (url.href === CHARTS) {
    // Rede primeiro também aqui: os mapas novos aparecem logo, e sem rede fica a última lista.
    event.respondWith(fetch(request).then((r) => save(CHARTS, r)).catch(async () => (await caches.match(CHARTS)) ?? Response.error()));
  } else {
    // ignoreVary: o servidor pode responder "Vary: Origin" e a cópia não seria encontrada.
    event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit ?? fetch(request).then((r) => save(request, r))));
  }
});
