/*
 * iPhone への通知を受け取るサービスワーカー（設計判断 252）。
 * 通知を出すことと、押したら画面を開くことだけをする（画面やデータをためない）。
 * Safari は、受け取った通知を必ず出さないと許可を取り消すので、中身が読めなくても出す
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** このサイトの中の行き先だけを開く */
function safeUrl(value) {
  const home = new URL("/home", self.location.origin).href;
  if (typeof value !== "string") return home;
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.href : home;
  } catch {
    return home;
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    // 読めないときは、下の決まった文で出す
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Sakini", {
      body: data.body || "新しいお知らせがあります。",
      icon: "/icons/sakini-192.png",
      data: { url: safeUrl(data.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data?.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => "navigate" in client);
      if (open) {
        try {
          await open.focus();
          await open.navigate(url);
          return;
        } catch {
          // 動かせないときは、新しく開く
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
