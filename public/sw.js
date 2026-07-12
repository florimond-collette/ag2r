// Activate new SW immediately on install (don't wait for all tabs to close)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Fire-and-forget telemetry — works even with no open tabs (returns the fetch promise to allow event.waitUntil)
function trackEvent(event, payload = {}) {
  return fetch('/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, ...payload }),
  }).catch((err) => {
    console.warn('[SW Telemetry] Failed to send telemetry:', err);
  });
}

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      // Fall through to defaults
      console.debug('[SW Push] Payload parse failed, using fallback.');
    }
  }

  const title = data.title || 'AG2R';
  const tag = data.tag || 'ag2r-attention';
  const options = {
    body: data.body || 'Session needs your attention',
    icon: data.icon || '/ag2r-icon.png',
    badge: '/ag2r-badge.png',
    tag,
    data: { url: data.url, conversationId: data.conversationId },
    requireInteraction: true,
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const url = event.notification.data?.url;
  const conversationId = event.notification.data?.conversationId;

  // Track telemetry safely by ensuring it runs within the event lifetime
  const telemetryPromise = trackEvent('push_clicked', { conversationId });

  const navigationPromise = clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
    // If an AG2R window is already open, tell it to navigate and focus it
    if (windowClients.length > 0) {
      const target = windowClients[0];
      target.postMessage({
        type: conversationId ? 'navigate-conversation' : 'open-sidebar',
        conversationId,
      });
      return target.focus();
    }

    // No open window — open one (URL already has ?sidebar=open&conversationId=<id>). Same-origin checked to mitigate open redirect.
    if (url) {
      try {
        const parsedUrl = new URL(url, self.location.origin);
        if (parsedUrl.origin === self.location.origin) {
          return clients.openWindow(parsedUrl.href);
        } else {
          console.warn('[SW Security] Blocked cross-origin redirect to:', url);
        }
      } catch (e) {
        console.warn('[SW] Invalid notification URL:', url);
      }
    }
    
    // Default fallback to app root if no URL or blocked
    return clients.openWindow('/');
  });

  event.waitUntil(Promise.all([telemetryPromise, navigationPromise]));
});

self.addEventListener('notificationclose', (event) => {
  const conversationId = event.notification.data?.conversationId;
  // Ensure telemetry is kept alive until completion
  event.waitUntil(trackEvent('push_dismissed', { conversationId }));
});
