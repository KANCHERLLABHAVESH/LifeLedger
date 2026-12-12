// Only same-origin app paths are accepted. "//host" is protocol-relative and would leave the app.
function safePath(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : null;
}

self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() ?? '' }; }
  const title = typeof payload.title === 'string' ? payload.title : 'LifeLedger reminder';
  const body = typeof payload.body === 'string' ? payload.body : 'You have a warranty update.';
  const url = safePath(payload.url) ?? '/notifications';
  const notificationId = typeof payload.data?.notificationId === 'string' ? payload.data.notificationId : null;
  event.waitUntil(self.registration.showNotification(title, { body, data: { url, notificationId }, tag: typeof payload.tag === 'string' ? payload.tag : undefined }));
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    let oldSubscriptionToken;
    try { oldSubscriptionToken = event.oldSubscription ? JSON.stringify(event.oldSubscription.toJSON()) : undefined; } catch { oldSubscriptionToken = undefined; }
    for (const client of clients) client.postMessage({ type: 'lifeledger-push-subscription-change', oldSubscriptionToken });
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = safePath(event.notification.data?.url);
  if (!target) return;
  const notificationId = typeof event.notification.data?.notificationId === 'string' ? event.notification.data.notificationId : null;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
    const existing = clients.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      try {
        // navigate() rejects for tabs this worker does not control; fall back to a new window.
        const navigated = await existing.navigate(target);
        if (navigated) {
          if (notificationId) navigated.postMessage({ type: 'lifeledger-notification-open', notificationId });
          return navigated.focus();
        }
      } catch { /* fall through */ }
    }
    const opened = await self.clients.openWindow(target);
    if (opened && notificationId) opened.postMessage({ type: 'lifeledger-notification-open', notificationId });
    return opened;
  }));
});
