// Keeps the whole app on the phone so it opens with no signal. Raise V with every change to any file here.
const V = 'visits-10';
const FILES = ['./', 'app.css', 'app.js', 'words.js', 'report.js', 'settings.js', 'manifest.json', 'icon.png', 'img/logo.png', 'img/symbol.png', 'img/symbol-rev.png',
  'lib/jspdf.umd.min.js', 'lib/pdf.min.mjs', 'lib/pdf.worker.min.mjs', 'lib/sans-400.ttf', 'lib/sans-600.ttf', 'lib/sans-700.ttf',
  ...['FoxitDingbats.pfb', 'FoxitFixed.pfb', 'FoxitFixedBold.pfb', 'FoxitFixedBoldItalic.pfb', 'FoxitFixedItalic.pfb', 'FoxitSerif.pfb', 'FoxitSerifBold.pfb', 'FoxitSerifBoldItalic.pfb', 'FoxitSerifItalic.pfb', 'FoxitSymbol.pfb', 'LiberationSans-Bold.ttf', 'LiberationSans-BoldItalic.ttf', 'LiberationSans-Italic.ttf', 'LiberationSans-Regular.ttf'].map(f => 'lib/standard_fonts/' + f)];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(K => Promise.all(K.filter(k => k.startsWith('visits-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? new URL('./', self.registration.scope).href : u.origin + u.pathname;
  e.respondWith(caches.open(V).then(c => c.match(key)).then(r => r || fetch(e.request)));
});
