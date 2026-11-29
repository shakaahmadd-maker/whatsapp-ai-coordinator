// Service Worker push & notification click handlers imported by VitePWA Workbox

self.addEventListener('push', function (event) {
  if (!event.data) return;

  var payload = {};
  try {
    payload = event.data.json();
  } catch (_) {
    payload = {
      title: 'Coordinator Studio',
      body: event.data.text(),
    };
  }

  var title = typeof payload.title === 'string' && payload.title ? payload.title : 'Coordinator Studio';
  var body = typeof payload.body === 'string' && payload.body ? payload.body : 'New message received.';
  var url = typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/';
  var tag = typeof payload.tag === 'string' && payload.tag ? payload.tag : 'ut-studio-alert';

  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: tag,
      renotify: true,
      vibrate: [180, 80, 180],
      data: {
        url: url,
        phone: payload.phone || '',
        channel: payload.channel || '',
      },
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = (event.notification && event.notification.data) || {};
  var targetPath = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if ('focus' in client) {
          client.postMessage({
            type: 'OPEN_CHAT',
            phone: data.phone || '',
            channel: data.channel || '',
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetPath);
      }
    })
  );
});
