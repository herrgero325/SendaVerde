const CACHE_STATIC = "sendaverde-static-v44";
const CACHE_DYNAMIC = "sendaverde-dynamic-v44";

const ASSETS_ESENCIALES = [
  "./",
  "./index.html",
  "./index.html?v=44",
  "./style.css?v=44",
  "./app.js?v=44",
  "./grafo_america.json?v=44",
  "./refugios.json?v=44",
  "./comercios.json?v=44",
  "./manifest.json",
  "./escudo_rivadavia.jpg"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_STATIC).then((cache) => cache.addAll(ASSETS_ESENCIALES))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_STATIC && k !== CACHE_DYNAMIC)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // 1. Endpoint /api/estado: red primero, respaldo de ultima respuesta cacheada si cae la conexion
  if (url.pathname.endsWith("/api/estado")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_DYNAMIC).then((c) => c.put("./api-estado-ultimo.json", clone));
          }
          return res;
        })
        .catch(() =>
          caches.match("./api-estado-ultimo.json").then(
            (cached) =>
              cached ||
              new Response(
                JSON.stringify({
                  reportesVecinos: {},
                  reportesSombraMeta: {},
                  reportesClimaComercios: {},
                  reportesAnegamientosActivos: [],
                  historialAnegamientos: {}
                }),
                { headers: { "Content-Type": "application/json" } }
              )
          )
        )
    );
    return;
  }

  // 2. Otros endpoints /api/: siempre red directa (auth, POSTs, alertas en vivo)
  if (url.pathname.includes("/api/")) {
    return;
  }

  // 3. Archivos locales de la app y JSONs del grafo: Cache-First + actualizacion en segundo plano
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req, { ignoreSearch: false }).then((cached) => {
        const fetchPromise = fetch(req)
          .then((netRes) => {
            if (netRes && netRes.ok) {
              const copy = netRes.clone();
              caches.open(CACHE_STATIC).then((c) => c.put(req, copy));
            }
            return netRes;
          })
          .catch(() => null);

        if (cached) return cached;
        return fetchPromise.then(
          (netRes) =>
            netRes ||
            caches.match(req, { ignoreSearch: true }) ||
            (req.mode === "navigate" ? caches.match("./index.html") : Response.error())
        );
      })
    );
    return;
  }

  // 4. Tiles satelitales / de transporte y assets externos (Leaflet CDN si aun no esta local)
  if (
    url.hostname.includes("arcgisonline.com") ||
    url.hostname.includes("unpkg.com")
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((netRes) => {
            if (netRes && (netRes.ok || netRes.type === "opaque")) {
              const copy = netRes.clone();
              caches.open(CACHE_DYNAMIC).then((c) => c.put(req, copy));
            }
            return netRes;
          })
          .catch(() => cached || Response.error());
      })
    );
  }
});