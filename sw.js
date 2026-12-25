/**
 * Service worker: guarda las pantallas, estilos, tipografías e íconos para que la
 * app abra sin señal. Nunca guarda datos de personas ni respuestas de la API
 * (la API es POST a otro dominio y no pasa por aquí).
 *
 * VERSION la escribe herramientas/version-sw.js a partir del contenido de los
 * archivos: al cambiar cualquier archivo cambia la versión y los teléfonos se
 * actualizan la próxima vez que abran la app con señal.
 */
'use strict';

var VERSION = '2e65566b071b';
var PREFIJO = 'turbo2027-';
var CACHE = PREFIJO + VERSION;

var ARCHIVOS = [
  './',
  'index.html',
  'estilos.css',
  'config.js',
  'api.js',
  'cola.js',
  'app.js',
  'usuarios.js',
  'lideres.js',
  'mapa.js',
  'vendor/leaflet/leaflet.js',
  'vendor/leaflet/leaflet.css',
  'datos/zonas.geojson',
  'manifest.json',
  'fuentes/inter-latin.woff2',
  'fuentes/space-grotesk-latin.woff2',
  'iconos/icono-32.png',
  'iconos/icono-192.png',
  'iconos/icono-512.png',
  'iconos/icono-maskable-512.png',
  'iconos/apple-touch-icon.png'
];

self.addEventListener('install', function (evento) {
  evento.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // cache: 'reload' evita mezclar archivos viejos guardados por el navegador.
      return cache.addAll(ARCHIVOS.map(function (a) { return new Request(a, { cache: 'reload' }); }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (evento) {
  evento.waitUntil(
    caches.keys().then(function (nombres) {
      return Promise.all(nombres.filter(function (n) {
        return n.indexOf(PREFIJO) === 0 && n !== CACHE;
      }).map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (evento) {
  var solicitud = evento.request;
  if (solicitud.method !== 'GET') return;
  var url = new URL(solicitud.url);
  if (url.origin !== self.location.origin) return;

  // Abrir la app (con o sin #ruta): siempre la página guardada, para que abra rápido con mala señal.
  if (solicitud.mode === 'navigate') {
    evento.respondWith(
      caches.open(CACHE).then(function (cache) {
        return cache.match('index.html').then(function (guardada) {
          return guardada || fetch(solicitud);
        });
      })
    );
    return;
  }

  evento.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(solicitud, { ignoreSearch: true }).then(function (guardada) {
        return guardada || fetch(solicitud);
      });
    })
  );
});
