// swreset=1 is a one-shot recovery link for a stale PWA shell. Remove
// workers and Cache Storage only; preserve the student's auth and study data.
(function () {
  var url = new URL(window.location.href);
  if (url.searchParams.get('swreset') === '1') {
    url.searchParams.delete('swreset');
    var destination = url.pathname + (url.search ? url.search : '') + url.hash;
    Promise.resolve().then(async function () {
      try {
        if ('serviceWorker' in navigator) {
          var registrations = await navigator.serviceWorker.getRegistrations();
          await Promise.all(registrations.map(function (registration) {
            return registration.unregister();
          }));
        }
        if ('caches' in window) {
          var cacheNames = await window.caches.keys();
          await Promise.all(cacheNames.map(function (name) {
            return window.caches.delete(name);
          }));
        }
      } catch (error) {
        console.warn('[JUPEB] cache recovery could not clear every entry:', error);
      }
      window.location.replace(destination);
    });
    return;
  }

  // Keep the worker for browser push notifications. App updates are
  // delivered as normal website deployments and signed Android releases.
  if (location.hostname !== 'localhost' && 'serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(function (error) {
        console.warn('[JUPEB] service worker registration skipped:', error);
      });
    });
  }

  // If the entry bundle fails to load (or throws before mounting React),
  // show a recoverable screen instead of leaving a blank white page.
  (function () {
    var root = document.getElementById('root');
    if (!root) return;
    var fallbackShown = false;
    function showBootFallback() {
      if (fallbackShown || window.__RUTEX_BOOTED__ || root.childElementCount > 0) return;
      fallbackShown = true;
      var wrapper = document.createElement('div');
      wrapper.id = 'rutex-boot-fallback';
      wrapper.setAttribute('style', 'min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#14171c;color:#f5f5f5;font-family:system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;text-align:center');
      wrapper.innerHTML = '<div style="max-width:360px"><div style="font-size:18px;font-weight:700;margin-bottom:8px">Rutex Master is taking too long to open</div><div style="font-size:13px;line-height:1.6;color:#b8bec8;margin-bottom:18px">This can happen after an update or on a weak connection. Try again, or repair the cached website files without touching your account or study data.</div><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button id="rutex-boot-retry" type="button" style="border:0;border-radius:12px;padding:10px 16px;background:#D4A34C;color:#14171c;font-size:13px;font-weight:700;cursor:pointer">Try again</button><button id="rutex-boot-repair" type="button" style="border:1px solid #3a414c;border-radius:12px;padding:10px 16px;background:#20242b;color:#f5f5f5;font-size:13px;font-weight:600;cursor:pointer">Repair &amp; reload</button></div></div>';
      root.appendChild(wrapper);
      var retry = document.getElementById('rutex-boot-retry');
      var repair = document.getElementById('rutex-boot-repair');
      if (retry) retry.addEventListener('click', function () { window.location.reload(); });
      if (repair) repair.addEventListener('click', function () {
        var next = new URL(window.location.href);
        next.searchParams.set('swreset', '1');
        window.location.replace(next.toString());
      });
    }
    window.addEventListener('error', function (event) {
      var target = event && event.target;
      if (target && target.tagName === 'SCRIPT') {
        window.setTimeout(showBootFallback, 100);
      }
    }, true);
    // 25s: slow 3G and older Android devices can need well over 10s to
    // download and parse the entry chunks. Firing while the app is still
    // loading makes it look broken and sends users to Repair & reload, which
    // only makes the next load slower. Real script load errors still show
    // this screen immediately via the error listener above.
    window.setTimeout(function () {
      if (!window.__RUTEX_BOOTED__) showBootFallback();
    }, 25000);
  })();
})();
