// Ancienne adresse (GitHub Pages) : ce service worker remplace celui de l'appli, efface son cache, se retire
// et recharge les pages ouvertes, qui affichent alors la redirection vers https://rugbeo.pages.dev.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
})()));
