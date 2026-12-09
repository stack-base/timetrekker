// sw.js — Unified Service Worker for TimeTrekker (Desktop, Mobile, Intelligence & Export)

const CACHE_NAME = 'timetrekker-unified-v2.0.0';
const OFFLINE_URL = './offline.html';

const CORE_ASSETS = [
    './',
    './application.html',
    './application_mobile.html',
    './intelligence.html',
    './export.html',
    './offline.html',
    './script_desktop.js',
    './script_mobile.js',
    './timetrekker_cache.js'
];

const EXTERNAL_ASSETS = [
    'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap',
    'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap',
    'https://stack-base.github.io/media/brand/timetrekker/timetrekker-icon.png',
    'https://actions.google.com/sounds/v1/weather/rain_heavy_loud.ogg',
    'https://actions.google.com/sounds/v1/ambiences/coffee_shop.ogg',
    'https://actions.google.com/sounds/v1/ambiences/forest_morning.ogg'
];

// Never intercept Firebase / Auth / Firestore network requests
const BYPASS_HOSTS = [
    'firestore.googleapis.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'firebase.googleapis.com',
    'firebaseinstallations.googleapis.com',
    'firebaselogging-pa.googleapis.com',
    'firebaseio.com'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            await Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url)));
            await Promise.allSettled(EXTERNAL_ASSETS.map((url) => cache.add(url)));
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : null)))
        )
    );
    return self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (BYPASS_HOSTS.some((host) => url.hostname.endsWith(host))) return;

    const isSameOrigin = url.origin === self.location.origin;
    const isCodeOrPage =
        req.mode === 'navigate' ||
        (isSameOrigin && /\.(html|js|css|json)$/i.test(url.pathname));

    // 1. HTML & JS: Network-first so updates load immediately, fallback to cache/offline.html
    if (isCodeOrPage) {
        event.respondWith(
            fetch(req)
                .then((networkRes) => {
                    if (networkRes && networkRes.status === 200) {
                        const copy = networkRes.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                    }
                    return networkRes;
                })
                .catch(async () => {
                    const cached = await caches.match(req);
                    if (cached) return cached;
                    if (req.mode === 'navigate') return caches.match(OFFLINE_URL);
                })
        );
        return;
    }

    // 2. Static media (icons, fonts, ambient sounds): Cache-first for instant playback
    event.respondWith(
        caches.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((networkRes) => {
                if (!networkRes || (networkRes.status !== 200 && networkRes.status !== 0)) {
                    return networkRes;
                }
                const copy = networkRes.clone();
                caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                return networkRes;
            });
        })
    );
});

// --- BACKGROUND ALARM LOGIC ---
let alarmTimeout;

self.addEventListener('message', (event) => {
    if (!event.data) return;

    if (event.data.type === 'START_ALARM') {
        clearTimeout(alarmTimeout);
        const timeRemaining = event.data.endTime - Date.now();

        if (timeRemaining > 0) {
            const label = event.data.taskTitle
                ? `${event.data.taskTitle} (${event.data.mode}) is complete.`
                : `Your ${event.data.mode} session is complete.`;

            alarmTimeout = setTimeout(() => {
                self.registration.showNotification("Time's Up!", {
                    body: label,
                    icon: 'https://stack-base.github.io/media/brand/timetrekker/timetrekker-icon.png',
                    vibrate: [200, 100, 200, 100, 200],
                    requireInteraction: true
                });
            }, timeRemaining);
        }
    } else if (event.data.type === 'CLEAR_ALARM') {
        clearTimeout(alarmTimeout);
    }
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil(
        clients.matchAll({ type: 'window' }).then((windowClients) => {
            if (windowClients.length > 0) {
                return windowClients[0].focus();
            }
            return clients.openWindow('./');
        })
    );
});