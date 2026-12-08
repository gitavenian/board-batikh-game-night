/**
 * TEMPORARY, DEVELOPMENT-ONLY phone connection diagnostics (LAN testing, 2026-12-08).
 * Not rendered at all in production builds. Even in development it stays invisible unless the page
 * is opened with `?diag=1`. Written as a plain old-style inline script, so it still reports when the
 * app's own JavaScript cannot start (e.g. an older phone browser). Shows only this phone's own
 * technical facts (browser, secure context, APIs, error messages, reachability of the game server) —
 * never the device token, cookies or any game data.
 */
const SCRIPT = `(function () {
  if (!/[?&]diag=1/.test(location.search)) return;
  var log = [];
  var t0 = Date.now();
  function add(msg) { log.push(((Date.now() - t0) / 1000).toFixed(1) + 's ' + msg); render(); }
  window.__bbDiag = add;
  window.addEventListener('error', function (e) { var el = e.target; if (el && el !== window && el.tagName) { add('LOAD ERROR: <' + el.tagName.toLowerCase() + '> ' + String(el.src || el.href || '').split('?')[0]); return; } add('JS ERROR: ' + (e.message || e.type) + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')); }, true);
  window.addEventListener('unhandledrejection', function (e) { add('PROMISE ERROR: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))); });
  var box;
  function render() {
    if (!document.body) return;
    if (!box) {
      box = document.createElement('pre');
      box.setAttribute('style', 'position:fixed;left:6px;right:6px;bottom:6px;max-height:55vh;overflow:auto;z-index:99999;margin:0;padding:8px;background:#fff;color:#000;font:11px/1.35 monospace;white-space:pre-wrap;word-break:break-all;border:2px solid #000;border-radius:8px;');
      document.body.appendChild(box);
    }
    box.textContent = 'BOARD BATIKH DIAGNOSTICS (dev only)\\n' + facts().join('\\n') + '\\n--- events ---\\n' + log.join('\\n');
  }
  function facts() {
    var server = location.protocol + '//' + location.hostname + ':4000';
    var ss = 'no';
    try { sessionStorage.setItem('bb-diag', '1'); sessionStorage.removeItem('bb-diag'); ss = 'yes'; } catch (e) { ss = 'BLOCKED: ' + e.message; }
    return [
      'page: ' + location.protocol + '//' + location.host + location.pathname,
      'server (expected): ' + server,
      'browser: ' + navigator.userAgent,
      'secure context: ' + (window.isSecureContext ? 'yes' : 'no (plain http — expected on LAN)'),
      'crypto.getRandomValues: ' + (window.crypto && crypto.getRandomValues ? 'yes' : 'MISSING'),
      'crypto.randomUUID: ' + (window.crypto && crypto.randomUUID ? 'yes' : 'no (not used by the app)'),
      'sessionStorage: ' + ss,
      'WebSocket: ' + (window.WebSocket ? 'yes' : 'MISSING'),
      'app started (hydrated): ' + (window.__bbHydrated ? 'yes' : 'not yet')
    ];
  }
  function probe() {
    var server = location.protocol + '//' + location.hostname + ':4000';
    add('checking ' + server + '/health …');
    try {
      var x = new XMLHttpRequest();
      x.open('GET', server + '/health');
      x.timeout = 6000;
      x.onload = function () { add('HTTP /health → ' + x.status); };
      x.onerror = function () { add('HTTP /health → network error (blocked, unreachable or CORS)'); };
      x.ontimeout = function () { add('HTTP /health → TIMEOUT (port 4000 unreachable?)'); };
      x.send();
    } catch (e) { add('HTTP probe failed: ' + e.message); }
    try {
      var wsUrl = server.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket';
      add('opening raw WebSocket ' + wsUrl);
      var ws = new WebSocket(wsUrl);
      var done = false;
      ws.onopen = function () { add('WebSocket OPEN (handshake accepted)'); };
      ws.onmessage = function (m) { if (!done) { done = true; add('WebSocket first message: ' + String(m.data).slice(0, 40)); ws.close(); } };
      ws.onerror = function () { add('WebSocket ERROR (refused: origin, network or firewall)'); };
      ws.onclose = function (c) { add('WebSocket closed code=' + c.code); };
    } catch (e) { add('WebSocket probe failed: ' + e.message); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { render(); probe(); }); else { render(); probe(); }
  setInterval(render, 1500);
})();`;

export function DevDiagnostics() {
  if (process.env.NODE_ENV === 'production') return null;
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}

/** Reports an app-side connection event to the diagnostics panel, when it is open. */
export function diag(message: string): void {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return;
  (window as unknown as { __bbDiag?: (m: string) => void }).__bbDiag?.(message);
}
