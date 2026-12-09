const CACHE_NAME = 'sendaverde-v53';

// Las URLs llevan ?v=53 porque asi las pide index.html/app.js (cache.match compara la URL completa).
// Al subir de version, cambiar el numero aca, en index.html y en app.js (buscar "v=46").
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/style.css?v=53',
  '/js/01-estado.js?v=53',
  '/js/02-utilidades.js?v=53',
  '/js/03-api-y-sesion.js?v=53',
  '/js/04-mapa-paneles-dem.js?v=53',
  '/js/05-geometria-y-urls.js?v=53',
  '/js/06-alertas-clima.js?v=53',
  '/js/07-auth-y-feedback.js?v=53',
  '/js/08-clima-y-sol.js?v=53',
  '/js/09-datos-y-capas.js?v=53',
  '/js/10-anegamientos.js?v=53',
  '/js/11-lugares-y-busqueda.js?v=53',
  '/js/12-inspector-y-gps.js?v=53',
  '/js/13-eventos.js?v=53',
  '/js/14-ruteo.js?v=53',
  '/js/15-accesibilidad.js?v=53',
  '/js/16-arranque.js?v=53',
  '/grafo_america.json?v=53',
  '/refugios.json?v=53',
  '/comercios.json?v=53',
  '/manifest.json',
  '/icons/icon-192.png',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
  '/vendor/leaflet-rotate/leaflet-rotate-src.js',
  '/vendor/leaflet/images/layers.png',
  '/vendor/leaflet/images/layers-2x.png',
  '/vendor/leaflet/images/marker-icon.png',
  '/vendor/leaflet/images/marker-icon-2x.png',
  '/vendor/leaflet/images/marker-shadow.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // allSettled: si un archivo falla (ej. 404) no se cae toda la instalacion del SW
      .then((cache) => Promise.allSettled(CORE_ASSETS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Dejar pasar peticiones externas (ArcGIS, tiles, APIs, etc.) sin interceptar
  // para que las evalúe directamente la política normal del documento (img-src / connect-src).
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }

      return fetch(request)
        .then((networkResponse) => {
          if (
            !networkResponse ||
            networkResponse.status !== 200 ||
            networkResponse.type !== 'basic'
          ) {
            return networkResponse;
          }

          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, responseToCache);
          });

          return networkResponse;
        })
        .catch(() =>
          request.mode === 'navigate' ? caches.match('/index.html') : Response.error()
        );
    })
  );
});