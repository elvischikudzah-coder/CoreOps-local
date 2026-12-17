// JavaScript the desktop shell runs inside Vantora pages.

/// Runs in every Vantora page before it starts:
///  • keeps download links alive long enough for the app to save them (the web app frees them at once);
///  • passes desktop shortcuts (zoom, reload, back/forward) to the app, since key presses inside the
///    page never reach Flutter.
const pageScript = r'''
(() => {
  if (window.__vantoraDesktop) return;
  window.__vantoraDesktop = true;
  document.documentElement.dataset.desktop = '1';
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (u) => setTimeout(() => revoke(u), 120000);
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    let k = null;
    if (mod && (e.key === '=' || e.key === '+')) k = 'zoomIn';
    else if (mod && e.key === '-') k = 'zoomOut';
    else if (mod && e.key === '0') k = 'zoomReset';
    else if (mod && !e.shiftKey && e.key.toLowerCase() === 'r') k = 'reload';
    else if ((e.altKey && e.key === 'ArrowLeft') || (e.metaKey && e.key === '[')) k = 'back';
    else if ((e.altKey && e.key === 'ArrowRight') || (e.metaKey && e.key === ']')) k = 'forward';
    else if (e.key === 'F5') k = 'reload';
    else if (e.altKey && e.key === 'Home') k = 'home';
    if (k && window.flutter_inappwebview) { e.preventDefault(); window.flutter_inappwebview.callHandler('desktopKey', k); }
  }, true);
  // Mouse side buttons (back / forward), like in a browser.
  const side = (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.type === 'mouseup' && window.flutter_inappwebview) window.flutter_inappwebview.callHandler('desktopKey', e.button === 3 ? 'back' : 'forward');
  };
  // The page's look (background colour, dark or light, style) so the app's own bar and window
  // edges match it: e.g. the soft grey of Neumorphic instead of a white bar.
  let lastLook = '';
  const look = () => {
    if (!window.flutter_inappwebview || !document.body) return;
    const root = document.documentElement;
    let bg = getComputedStyle(root).backgroundColor;
    if (!bg || bg === 'transparent' || /rgba\(.*,\s*0\)$/.test(bg)) bg = getComputedStyle(document.body).backgroundColor;
    const v = JSON.stringify([bg, root.dataset.theme === 'dark', root.dataset.style || 'glass']);
    if (v === lastLook) return;
    lastLook = v;
    window.flutter_inappwebview.callHandler('desktopLook', ...JSON.parse(v));
  };
  new MutationObserver(look).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-style', 'class', 'style'] });
  window.addEventListener('DOMContentLoaded', look);
  window.addEventListener('load', look);
  window.addEventListener('flutterInAppWebViewPlatformReady', look);
  setTimeout(look, 1500);
  window.addEventListener('mousedown', side, true);
  window.addEventListener('mouseup', side, true);
  // Two-finger touchpad scrolling, passed in by the app (Windows sends it as a pan gesture the web
  // view doesn't scroll by itself): scrolls the panel, table or list under the pointer, or the page.
  const canScroll = (el, dx, dy) => {
    const s = getComputedStyle(el);
    const y = /(auto|scroll|overlay)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1 &&
      ((dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) || (dy < 0 && el.scrollTop > 0));
    const x = /(auto|scroll|overlay)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1 &&
      ((dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) || (dx < 0 && el.scrollLeft > 0));
    return (Math.abs(dy) >= Math.abs(dx) ? y : x) || x || y;
  };
  window.__coScroll = (dx, dy, px, py) => {
    const z = parseFloat(document.documentElement.style.zoom || '1') || 1;
    let el = document.elementFromPoint(px / z, py / z);
    while (el && el !== document.body && el !== document.documentElement && !canScroll(el, dx, dy)) el = el.parentElement;
    if (!el || el === document.body || el === document.documentElement) el = document.scrollingElement || document.documentElement;
    el.scrollBy({ left: dx / z, top: dy / z, behavior: 'instant' });
  };
})();
''';

/// Reads a URL through the signed-in page (same cookies) and returns it as a data: URL.
const fetchAsData = r'''
const r = await fetch(url, { credentials: 'include' });
if (!r.ok) throw new Error('HTTP ' + r.status);
const b = await r.blob();
const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });
return { data, disposition: r.headers.get('content-disposition') || '' };
''';

const unreadNotifications = r'''
const r = await fetch('/api/notifications?unread=true', { credentials: 'include' });
if (!r.ok) return null;
return await r.json();
''';

