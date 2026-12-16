// Runs in claude.ai's MAIN world at document_start (see manifest). The army
// keeps Claude's tab in the background while it streams, and claude.ai then
// fires a "Claude is waiting for your input" browser notification for every
// round of every run. That noise is the site's, not ours -- but since the
// army is the one causing it, the army mutes it: Notification is stubbed
// before the app code can grab it. Scoped to claude.ai only; every other
// site keeps its notifications.
try {
  const Muted = function MutedNotification() { return { close() {}, onclick: null, onshow: null, onerror: null, onclose: null }; };
  Muted.permission = 'denied';
  Muted.requestPermission = (cb) => { const p = Promise.resolve('denied'); if (cb) try { cb('denied'); } catch { /* caller's problem */ } return p; };
  Muted.maxActions = 0;
  Object.defineProperty(window, 'Notification', { value: Muted, configurable: true, writable: true });
} catch { /* site keeps its notifications; harmless */ }
