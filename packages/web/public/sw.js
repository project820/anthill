self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function notificationURL(value) {
  if (typeof value !== 'string' || !/^\/(?!\/)[^\\\s\x00-\x1f\x7f]*$/.test(value)) return new URL('/', self.location.origin);
  const url = new URL(value, self.location.origin);
  return url.origin === self.location.origin ? url : new URL('/', self.location.origin);
}

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { /* Show a notification even when the payload is unreadable. */ }
  const title = typeof message?.title === 'string' && message.title.trim() ? message.title : 'Anthill';
  event.waitUntil(self.registration.showNotification(title, {
    ...(typeof message?.lang === 'string' && { lang: message.lang }),
    body: typeof message?.body === 'string' ? message.body : '',
    tag: typeof message?.tag === 'string' ? message.tag : undefined,
    icon: '/icon-192.png',
    data: { url: notificationURL(message?.url).href.slice(self.location.origin.length) },
  }));
});

function openIn(client, url, time, alreadyThere) {
  return new Promise(resolve => {
    let channel, done = false;
    function finish(took) {
      done = true;
      clearTimeout(timer);
      channel?.port1.close();
      resolve(took);
    }
    const timer = setTimeout(() => finish(false), time);
    Promise.resolve().then(() => client.focus()).then(() => {
      if (done) return;
      if (alreadyThere) { finish(true); return; }
      channel = new MessageChannel();
      channel.port1.onmessage = event => finish(event.data === true);
      client.postMessage({ type: 'anthill-open', url: url.href.slice(url.origin.length) }, [channel.port2]);
    }).catch(() => {
      channel?.port2.close();
      finish(false);
    });
  });
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = notificationURL(event.notification.data?.url);
  event.waitUntil((async () => {
    const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .filter(client => new URL(client.url).origin === url.origin)
      .sort((a, b) => Number(b.url === url.href) - Number(a.url === url.href));
    const until = Date.now() + 1000;
    for (const [i, client] of windows.entries()) {
      const time = Math.max(0, (until - Date.now()) / (windows.length - i));
      if (time && await openIn(client, url, time, client.url === url.href)) return;
    }
    await self.clients.openWindow(url.href);
  })());
});

// Renew subscriptions in settings, where the page has the credentials.
