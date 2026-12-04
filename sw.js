// Service worker: riceve le notifiche e apre la pagina giusta al tocco
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { testo: e.data ? e.data.text() : "" }; }
  const url = new URL(d.percorso || "./", self.registration.scope).href;
  const titolo = d.titolo || "Nuova foto";
  e.waitUntil(
    self.registration.showNotification(titolo, {
      body: d.testo || "",
      icon: "icona-192.png",
      tag: d.tag || undefined,
      data: { url },
    }).catch(() => self.registration.showNotification(titolo, { body: d.testo || "", data: { url } })),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || self.registration.scope;
  e.waitUntil((async () => {
    const finestre = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const f of finestre) {
      if (f.url.startsWith(self.registration.scope)) {
        try { await f.navigate(url); } catch { /* niente */ }
        return f.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
