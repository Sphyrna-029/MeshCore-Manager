// Loaded into the generated service worker (importScripts in electron.vite.config.mts). Browsers that cannot show a
// page notification (Chrome on Android) show it through the service worker; a click focuses the app and opens the chat.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const conv = event.notification.data && event.notification.data.conv
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const client = windows[0]
      if (!client) return self.clients.openWindow(self.registration.scope)
      await client.focus()
      if (conv) client.postMessage({ type: 'open-conversation', conv })
    })(),
  )
})
