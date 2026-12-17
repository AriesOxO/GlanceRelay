'use strict';
const version = 'pulsedesk-ui-1.1-layout2';
const assets = ['/', '/style.css', '/core.js', '/features.js', '/protection.js', '/app.js', '/manifest.webmanifest', '/icon.svg'];
self.addEventListener('install', event => event.waitUntil(caches.open(version).then(cache => cache.addAll(assets)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== version).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => { if (event.request.method !== 'GET' || new URL(event.request.url).pathname.startsWith('/api/')) return; event.respondWith(fetch(event.request).catch(() => caches.match(event.request).then(response => response || caches.match('/')))); });
