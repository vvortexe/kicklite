/// user-kick-lite.js
// Kick Lite as a uBlock Origin user scriptlet. Filter: kick.com##+js(user-kick-lite.js)

(() => {
  'use strict';
  if (window.__kickLite) return;
  window.__kickLite = true;

  /* ------------------------------------------------------------------ *
   * Settings
   * ------------------------------------------------------------------ */
  const KEY = 'kickLite:settings';
  const KICK_GREEN = '#53fc18';
  const DEFAULTS = {
    autoQuality: true,
    qualityCap: 0,          // 0 = best available, otherwise max height (e.g. 720)
    stopPreviews: true,     // pause autoplay previews on home/browse pages
    autoClaim: true,
    claimEveryMin: 5,
    staticEmotes: true,
    accentOn: false,
    accent: KICK_GREEN,
    recolorAll: true,       // also recolor "success" greens, not just the brand green
    reduceEffects: true,    // kill animations/transitions/backdrop blur
    blockTelemetry: true,   // in-page tracker blocking (backup for uBlock Origin)
    blockStripe: true,      // block Stripe.js (breaks subs / Kicks purchases)
  };
  const S = (() => {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch { return { ...DEFAULTS }; }
  })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
  const log = (...a) => console.debug('%c[Kick Lite]', 'color:#53fc18', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const onReady = (fn) => (document.readyState === 'loading'
    ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn());

  function addStyle(css, id) {
    let el = id && document.getElementById(id);
    if (!el) {
      el = document.createElement('style');
      if (id) el.id = id;
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = css;
    return el;
  }

  /* ------------------------------------------------------------------ *
   * Telemetry blocking (runs at document-start, before Kick's code)
   * uBlock Origin does the heavy lifting; this catches anything it misses.
   * ------------------------------------------------------------------ */
  const TRACKER_RE = new RegExp([
    'googletagmanager\\.com', 'google-analytics\\.com', 'analytics\\.google\\.com',
    'doubleclick\\.net', 'googlesyndication\\.com', 'adtrafficquality\\.google',
    'google\\.com/(pagead|ccm|rmkt)', 'imasdk\\.googleapis\\.com',
    'connect\\.facebook\\.net', 'facebook\\.com/tr',
    'analytics\\.tiktok\\.com', 'tiktokw\\.us', 'quora\\.com',
    'criteo\\.(com|net)', 'openx(cdn)?\\.net', 'creativecdn\\.com', 'delivrfy\\.cloud',
    'analytics\\.yahoo\\.com', '2mdn\\.net',
    'datadoghq', 'browser-intake', 'litix\\.io', 'mux\\.com',
    'kick\\.com/datazoom/', 'datazoom\\.io', 'kick\\.com/om/', '\\.on\\.aws/events',
    'sentry\\.io', 'ingest\\.sentry',
  ].join('|'), 'i');
  const STRIPE_RE = /(^|\/\/)([\w-]+\.)*stripe\.(com|network)\//i;
  const isBlocked = (url) => {
    if (!url || !S.blockTelemetry) return false;
    const u = String(url);
    return TRACKER_RE.test(u) || (S.blockStripe && STRIPE_RE.test(u));
  };

  if (S.blockTelemetry) {
    const fail = (el, url) => {
      log('blocked', url);
      setTimeout(() => { try { el.dispatchEvent(new Event('error')); } catch {} }, 0);
    };
    for (const [Ctor, prop] of [[HTMLScriptElement, 'src'], [HTMLIFrameElement, 'src'], [HTMLImageElement, 'src']]) {
      const d = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
      if (!d || !d.set) continue;
      Object.defineProperty(Ctor.prototype, prop, {
        ...d,
        set(v) { if (isBlocked(v)) return fail(this, v); return d.set.call(this, v); },
      });
    }
    const setAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if ((name === 'src' || name === 'href') && isBlocked(value) &&
          (this instanceof HTMLScriptElement || this instanceof HTMLIFrameElement ||
           this instanceof HTMLImageElement || this instanceof HTMLLinkElement)) {
        return fail(this, value);
      }
      return setAttr.call(this, name, value);
    };
    if (navigator.sendBeacon) {
      const beacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = (url, data) => (isBlocked(url) ? true : beacon(url, data));
    }
  }

  /* ------------------------------------------------------------------ *
   * SPA navigation events
   * ------------------------------------------------------------------ */
  for (const m of ['pushState', 'replaceState']) {
    const orig = history[m];
    history[m] = function (...a) {
      const r = orig.apply(this, a);
      window.dispatchEvent(new Event('kl:nav'));
      return r;
    };
  }
  window.addEventListener('popstate', () => window.dispatchEvent(new Event('kl:nav')));

  /* ------------------------------------------------------------------ *
   * Auto highest quality
   * ------------------------------------------------------------------ */
  // Kick stores the per-tab choice in sessionStorage as the height ("1080", "720", ...).
  try { if (S.autoQuality) sessionStorage.setItem('stream_quality', String(S.qualityCap || 1080)); } catch {}

  const parseQ = (t) => {
    const m = /(\d{3,4})p(\d{2,3})?/i.exec(t || '');
    return m ? { h: +m[1], fps: +(m[2] || 30) } : null;
  };
  let qBusy = false;
  let qDoneKey = '';

  function waitFor(fn, timeout = 1500, step = 50) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function tick() {
        const v = fn();
        if (v || Date.now() - t0 > timeout) return resolve(v || null);
        setTimeout(tick, step);
      })();
    });
  }

  async function ensureQuality(force = false) {
    if (!S.autoQuality || qBusy) return;
    const video = document.querySelector('#video-player') || document.querySelector('#injected-channel-player video');
    if (!video || video.readyState < 2) return;
    const player = video.closest('#injected-channel-player') || video.parentElement?.parentElement?.parentElement;
    if (!player) return;
    const key = location.pathname + '|' + (video.currentSrc || '');
    if (!force && key === qDoneKey) return;

    qBusy = true;
    const focusBack = document.activeElement;
    // Hide Kick's menu (desktop dropdown) / drawer (narrow layout) while we operate it.
    const hide = addStyle('[data-radix-popper-content-wrapper],[data-vaul-drawer],[data-vaul-overlay]{opacity:0!important;pointer-events:none!important}', 'kl-qhide');
    const ITEM = '[role^="menuitem"],[role="radio"]';
    const esc = (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    // The row that belongs to a single option (so "Login required" badges next to it are seen).
    const rowOf = (el) => {
      let r = el;
      while (r.parentElement && r.parentElement.querySelectorAll(ITEM).length === 1) r = r.parentElement;
      return r;
    };
    try {
      // Player controls only mount while the pointer is over the video.
      const rect = video.getBoundingClientRect();
      for (const type of ['pointerover', 'pointerenter', 'pointermove', 'mousemove']) {
        video.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2, pointerType: 'mouse' }));
      }
      await waitFor(() => player.querySelector('button[aria-label]'), 1000);
      const btns = [...player.querySelectorAll('button')];
      const triggers = [
        ...btns.filter((b) => /qual|calidad|qualit|jakość|kalite/i.test(b.getAttribute('aria-label') || '')),
        ...btns.filter((b) => b.getAttribute('aria-haspopup') === 'menu' && !/qual/i.test(b.getAttribute('aria-label') || '')),
      ];
      for (const t of triggers) {
        if (t.getAttribute('aria-haspopup') === 'menu') {
          t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
        } else {
          t.click();
        }
        const box = await waitFor(() =>
          (t.id && document.querySelector(`[role="menu"][aria-labelledby="${CSS.escape(t.id)}"]`)) ||
          [...document.querySelectorAll('[role="dialog"][data-state="open"],[role="menu"][data-state="open"]')]
            .find((d) => [...d.querySelectorAll(ITEM)].some((i) => parseQ(i.value || i.textContent))));
        if (!box) continue;
        const opts = [...box.querySelectorAll(ITEM)].map((el) => {
          const row = rowOf(el);
          return {
            el,
            label: (el.value || el.textContent || '').trim(),
            q: parseQ(el.value || el.textContent),
            locked: /login|required|subscribe/i.test(row.textContent) || el.hasAttribute('data-disabled') ||
                    el.disabled || el.getAttribute('aria-disabled') === 'true',
            checked: el.getAttribute('aria-checked') === 'true',
          };
        }).filter((o) => o.q);
        if (!opts.length) { esc(box); await sleep(150); continue; }
        const best = opts
          .filter((o) => !o.locked && (!S.qualityCap || o.q.h <= S.qualityCap))
          .sort((a, b) => b.q.h - a.q.h || b.q.fps - a.q.fps)[0];
        if (best && !best.checked) {
          best.el.click();
          log('quality ->', best.label);
        }
        await sleep(150);
        if (box.isConnected && box.getAttribute('data-state') === 'open') esc(box);
        qDoneKey = key;
        break;
      }
    } catch (e) {
      log('quality error', e);
    } finally {
      await sleep(250);
      hide.remove();
      if (focusBack && focusBack !== document.body && document.contains(focusBack)) {
        try { focusBack.focus({ preventScroll: true }); } catch {}
      }
      qBusy = false;
    }
  }

  let qTimer = 0;
  const queueQuality = (force) => { clearTimeout(qTimer); qTimer = setTimeout(() => ensureQuality(force), 1500); };
  document.addEventListener('playing', (e) => { if (e.target?.id === 'video-player') queueQuality(false); }, true);
  window.addEventListener('kl:nav', () => { qDoneKey = ''; queueQuality(false); });
  setInterval(() => ensureQuality(false), 20000);

  /* ------------------------------------------------------------------ *
   * Stop autoplay previews on listing pages (saves a lot of CPU/GPU)
   * ------------------------------------------------------------------ */
  const isListingPage = () => {
    const p = location.pathname.replace(/\/+$/, '') || '/';
    return p === '/' || /^\/(browse|categor(y|ies)|following)(\/|$)/i.test(p);
  };
  document.addEventListener('play', (e) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (S.stopPreviews && isListingPage()) { v.pause(); v.muted = true; return; }
    // Decorative looping videos (reward/streak animations etc.)
    if (S.reduceEffects && v.id !== 'video-player' && v.loop && !v.closest('#injected-channel-player')) v.pause();
  }, true);

  /* ------------------------------------------------------------------ *
   * Auto-claim: drops + daily / weekly challenges
   * ------------------------------------------------------------------ */
  const API = 'https://web.kick.com/api';
  const getCookie = (n) => {
    const m = document.cookie.match(new RegExp('(?:^|; )' + n.replace(/[.$?*|{}()[\]\\/+^-]/g, '\\$&') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  };
  async function api(path, method = 'GET', body) {
    const token = getCookie('session_token');
    if (!token) throw new Error('not logged in');
    const res = await fetch(API + path, {
      method,
      credentials: 'include',
      cache: 'no-cache',
      headers: {
        Accept: 'application/json',
        'x-app-platform': 'web',
        Authorization: 'Bearer ' + token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 120)}`);
    try { return JSON.parse(text); } catch { return null; }
  }
  // Claim history (persisted, newest first, capped)
  const HKEY = 'kickLite:history';
  const HSEEN = 'kickLite:historySeen';
  const HMAX = 300;
  const readHistory = () => { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { return []; } };
  function record(type, name, ok = true, detail = '') {
    const h = readHistory();
    h.unshift({ t: Date.now(), type, name: String(name || '').slice(0, 120), ok, detail: String(detail || '').slice(0, 160), ch: location.pathname.split('/')[1] || '' });
    try { localStorage.setItem(HKEY, JSON.stringify(h.slice(0, HMAX))); } catch {}
    updateBadges();
    if (shadow?.querySelector('.hist.open')) renderHistory();
  }
  const unseenCount = () => {
    const seen = Number(localStorage.getItem(HSEEN) || 0);
    return readHistory().filter((e) => e.ok && e.t > seen).length;
  };

  function walk(o, fn, seen = new Set()) {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    fn(o);
    for (const v of Object.values(o)) walk(v, fn, seen);
  }

  async function claimDrops() {
    const inv = await api('/v1/drops/progress');
    const todo = [];
    walk(inv, (c) => {
      if (c.id == null || !Array.isArray(c.rewards)) return;
      for (const r of c.rewards) {
        if (r && r.id != null && !r.claimed && Number(r.progress) >= 1) {
          todo.push({ reward_id: r.id, campaign_id: c.id, name: r.name || c.name });
        }
      }
    });
    let n = 0;
    for (const d of todo) {
      try {
        await api('/v1/drops/claim', 'POST', { reward_id: d.reward_id, campaign_id: d.campaign_id });
        n++;
        record('Drop', d.name || d.reward_id);
        toast(`Claimed drop: ${d.name || d.reward_id}`);
      } catch (e) { log('drop claim failed', e); record('Drop', d.name || d.reward_id, false, e.message); }
      await sleep(700);
    }
    return n;
  }

  async function claimChallenges() {
    const found = new Map();
    for (const q of ['', '?recurrence=daily', '?recurrence=weekly']) {
      try {
        const j = await api('/v1/gamification/challenges' + q);
        walk(j, (o) => {
          if (o.id != null && typeof o.status === 'string' &&
              ('recurrence' in o || 'active_period' in o || 'condition_type' in o)) found.set(o.id, o);
        });
      } catch (e) { log('challenges fetch failed', e); }
    }
    let n = 0;
    for (const c of found.values()) {
      if (c.status !== 'claimable') continue;
      try {
        await api(`/v1/gamification/challenges/${encodeURIComponent(c.id)}/claim`, 'POST');
        n++;
        const kind = c.recurrence ? c.recurrence[0].toUpperCase() + c.recurrence.slice(1).replace('_', '-') : 'Reward';
        record(kind, c.title || c.name || c.id);
        toast(`Claimed ${kind.toLowerCase()} reward: ${c.title || c.name || c.id}`);
      } catch (e) { log('challenge claim failed', e); record(c.recurrence || 'Reward', c.title || c.name || c.id, false, e.message); }
      await sleep(700);
    }
    return n;
  }

  // Fallback: click any visible "Claim" button Kick renders (chat drop banner, reward popovers).
  function clickClaimButtons() {
    let n = 0;
    for (const b of document.querySelectorAll('button:not([disabled])')) {
      const t = b.textContent.trim();
      if (/^claim( (reward|drop|now))?$/i.test(t) && b.offsetParent !== null && !b.closest('#kl-host')) {
        const ctx = (b.closest('[role="group"],[role="dialog"],li,article')?.innerText || '').replace(/\s+/g, ' ').replace(/claim.*$/i, '').trim();
        b.click();
        record('Button', ctx || 'Claim button on page');
        n++;
      }
    }
    return n;
  }

  let claimStatus = 'Not run yet';
  let claiming = false;
  async function runClaims(manual = false) {
    if (claiming || (!S.autoClaim && !manual)) return;
    if (!getCookie('session_token')) {
      claimStatus = 'Log in to Kick to auto-claim';
      renderStatus();
      return;
    }
    claiming = true;
    let drops = 0, ch = 0, dom = 0;
    try { drops = await claimDrops(); } catch (e) { log(e); }
    try { ch = await claimChallenges(); } catch (e) { log(e); }
    try { dom = clickClaimButtons(); } catch (e) { log(e); }
    claiming = false;
    claimStatus = `Last check ${new Date().toLocaleTimeString()} — drops: ${drops}, daily/weekly: ${ch}, buttons: ${dom}`;
    if (manual && !(drops + ch + dom)) toast('Nothing to claim right now');
    renderStatus();
  }
  let claimTimer = 0;
  function scheduleClaims() {
    clearInterval(claimTimer);
    if (!S.autoClaim) return;
    claimTimer = setInterval(runClaims, Math.max(1, S.claimEveryMin) * 60000);
  }
  onReady(() => { setTimeout(runClaims, 8000); scheduleClaims(); });

  /* ------------------------------------------------------------------ *
   * Static (non-animated) emotes
   * ------------------------------------------------------------------ */
  const EMOTE_SEL = 'img[src*="files.kick.com/emotes/"]';
  const stills = new Map();
  function stillOf(url) {
    if (!stills.has(url)) {
      stills.set(url, (async () => {
        const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!r.ok) return null;
        const blob = await r.blob();
        if (!/gif|webp|apng/i.test(blob.type)) return null; // already static
        const bmp = await createImageBitmap(blob);           // first frame only
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d').drawImage(bmp, 0, 0);
        bmp.close();
        const png = await new Promise((res) => c.toBlob(res, 'image/png'));
        return png ? URL.createObjectURL(png) : null;
      })().catch(() => null));
    }
    return stills.get(url);
  }
  async function freeze(img) {
    const src = img.getAttribute('src');
    if (!src || src.startsWith('blob:')) return;
    img.dataset.klOrig = src;
    const still = await stillOf(src);
    if (still && S.staticEmotes && img.getAttribute('src') === src) img.src = still;
  }
  function freezeIn(root) {
    if (!S.staticEmotes) return;
    if (root.matches?.(EMOTE_SEL)) freeze(root);
    else if (root.getElementsByTagName && root.getElementsByTagName('img').length) root.querySelectorAll(EMOTE_SEL).forEach(freeze);
  }
  function unfreezeAll() {
    document.querySelectorAll('img[data-kl-orig]').forEach((img) => {
      if (img.getAttribute('src')?.startsWith('blob:')) img.src = img.dataset.klOrig;
    });
  }

  /* ------------------------------------------------------------------ *
   * Accent color (replaces Kick green everywhere)
   * ------------------------------------------------------------------ */
  const ctx2d = document.createElement('canvas').getContext('2d');
  function toHex(v) {
    if (!v || !/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(v)) return null;
    ctx2d.fillStyle = '#010203';
    ctx2d.fillStyle = v;
    const h = String(ctx2d.fillStyle).toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(h)) return null;
    return h === '#010203' && !/^#010203$/i.test(v) ? null : h;
  }
  function hexToHsl(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
  }
  function hslToHex(h, s, l) {
    s = Math.min(1, Math.max(0, s));
    l = Math.min(1, Math.max(0, l));
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
    return '#' + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  const luminance = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };

  let greenVars = null;
  function scanGreenVars() {
    const cs = getComputedStyle(document.documentElement);
    const out = [];
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (!p.startsWith('--') || p.startsWith('--kl-')) continue;
      const hex = toHex(cs.getPropertyValue(p).trim());
      if (!hex) continue;
      const [h, s, l] = hexToHsl(hex);
      if (h >= 80 && h <= 150 && s >= 0.45 && l >= 0.15 && l <= 0.92) out.push({ p, hex, s, l });
    }
    return out;
  }
  function applyAccent() {
    const el = document.getElementById('kl-accent');
    if (!S.accentOn) { el?.remove(); return; }
    if (!document.documentElement || !document.styleSheets.length) return;
    if (!greenVars || !greenVars.length) greenVars = scanGreenVars();
    const target = toHex(S.accent) || KICK_GREEN;
    const [th, ts, tl] = hexToHsl(target);
    const [, bs, bl] = hexToHsl(KICK_GREEN);
    const decl = [];
    for (const v of greenVars) {
      const brandish = /brand|neon|voltgreen|identity/i.test(v.p) || v.hex === KICK_GREEN;
      if (!brandish && !S.recolorAll) continue;
      const nv = v.hex === KICK_GREEN ? target : hslToHex(th, ts * (v.s / bs), v.l + (tl - bl));
      decl.push(`${v.p}:${nv}!important`);
    }
    const fg = luminance(target) > 0.4 ? '#090b0f' : '#ffffff';
    decl.push(`--color-brand-fg-default:${fg}!important`, `--edge-color-brand-fg-default:${fg}!important`, `--kl-accent:${target}`);
    const rot = Math.round(th - hexToHsl(KICK_GREEN)[0]);
    const logoFilter = ts < 0.12 ? `grayscale(1) brightness(${(0.4 + tl * 1.4).toFixed(2)})` : `hue-rotate(${rot}deg)`;
    addStyle(`
      :root:root, :root:root body { ${decl.join(';')} }
      #nprogress .bar { background: ${target} !important; }
      #nprogress .peg { box-shadow: 0 0 10px ${target}, 0 0 5px ${target} !important; }
      #nprogress .spinner-icon { border-top-color: ${target} !important; border-left-color: ${target} !important; }
      [fill="#53fc18" i] { fill: ${target} !important; }
      [stroke="#53fc18" i] { stroke: ${target} !important; }
      img[src*="kick-logo"] { filter: ${logoFilter}; }
      ::selection { background: ${target}; color: ${fg}; }
    `, 'kl-accent');
  }

  /* ------------------------------------------------------------------ *
   * Performance CSS
   * ------------------------------------------------------------------ */
  function applyPerf() {
    if (!S.reduceEffects) { document.getElementById('kl-perf')?.remove(); return; }
    addStyle(`
      *, *::before, *::after {
        animation-duration: .001ms !important; animation-delay: 0s !important;
        animation-iteration-count: 1 !important;
        transition-duration: .001ms !important; transition-delay: 0s !important;
        scroll-behavior: auto !important;
      }
      * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
      [id^="div-gpt-ad"], iframe[id^="google_ads_iframe"] { display: none !important; }
    `, 'kl-perf');
  }

  /* ------------------------------------------------------------------ *
   * Settings panel (Shadow DOM so Kick's CSS can't touch it)
   * ------------------------------------------------------------------ */
  let host, shadow, toastBox;
  const SWATCHES = ['#53fc18', '#00e1ff', '#3b82f6', '#8b5cf6', '#ff4fd8', '#ff3b3b', '#ff8a00', '#ffd400', '#ffffff'];

  function ensureHost() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.id = 'kl-host';
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;inset:auto;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: Inter, system-ui, sans-serif; }
        .back { position: fixed; inset: 0; background: rgba(0,0,0,.55); display: none; align-items: center; justify-content: center; }
        .back.open { display: flex; }
        .panel { width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow: auto; background: #111418;
          color: #e7e9ee; border: 1px solid #2a2f37; border-radius: 16px; padding: 18px 18px 14px; box-shadow: 0 20px 60px rgba(0,0,0,.6); }
        h2 { margin: 0 0 4px; font-size: 18px; display: flex; align-items: center; justify-content: space-between; }
        h3 { margin: 16px 0 6px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #8b93a1; }
        label.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 0; font-size: 14px; cursor: pointer; }
        .sub { color: #8b93a1; font-size: 12px; display: block; margin-top: 2px; }
        input[type=checkbox] { appearance: none; width: 36px; height: 20px; border-radius: 20px; background: #2a2f37; position: relative; flex: none; cursor: pointer; transition: background .15s; }
        input[type=checkbox]::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: left .15s; }
        input[type=checkbox]:checked { background: var(--acc); }
        input[type=checkbox]:checked::after { left: 18px; }
        select, button { background: #1b1f25; color: #e7e9ee; border: 1px solid #2a2f37; border-radius: 8px; padding: 6px 10px; font-size: 13px; cursor: pointer; }
        button.primary { background: var(--acc); color: var(--accfg); border-color: transparent; font-weight: 600; }
        .x { background: none; border: none; font-size: 20px; color: #8b93a1; padding: 0 4px; }
        .colors { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 6px 0; }
        .sw { width: 26px; height: 26px; border-radius: 50%; border: 2px solid #2a2f37; padding: 0; }
        .sw.on { border-color: #fff; }
        input[type=color] { width: 40px; height: 30px; border: none; background: none; padding: 0; cursor: pointer; }
        .status { font-size: 12px; color: #8b93a1; margin: 6px 0 0; }
        .foot { margin-top: 14px; font-size: 12px; color: #8b93a1; display: flex; justify-content: space-between; align-items: center; }
        .toasts { position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; }
        .hlist { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .hlist li { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; padding: 8px 10px; background: #1b1f25; border-radius: 10px; font-size: 13px; }
        .tag { grid-row: span 2; align-self: center; font-size: 11px; font-weight: 700; padding: 3px 7px; border-radius: 6px; background: var(--acc); color: var(--accfg); text-transform: uppercase; }
        .tag.bad { background: #ff3b3b; color: #fff; }
        .hname { overflow-wrap: anywhere; }
        .hmeta { color: #8b93a1; font-size: 11px; }
        .empty { color: #8b93a1; font-size: 13px; padding: 16px 0; text-align: center; }
        .row2 { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
        .toast { background: #111418; color: #e7e9ee; border: 1px solid var(--acc); border-radius: 10px; padding: 10px 14px; font-size: 13px; box-shadow: 0 8px 24px rgba(0,0,0,.5); }
      </style>
      <div class="back" part="back">
        <div class="panel" role="dialog" aria-label="Kick Lite settings">
          <h2>Kick Lite <button class="x" data-act="close" aria-label="Close">×</button></h2>

          <h3>Video</h3>
          <label class="row"><span>Auto-select highest quality</span><input type="checkbox" data-k="autoQuality"></label>
          <label class="row"><span>Max quality</span>
            <select data-k="qualityCap"><option value="0">Best available</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="360">360p</option></select></label>
          <label class="row"><span>Stop autoplay previews<span class="sub">Home, browse and category pages</span></span><input type="checkbox" data-k="stopPreviews"></label>

          <h3>Rewards</h3>
          <label class="row"><span>Auto-claim drops + daily/weekly rewards</span><input type="checkbox" data-k="autoClaim"></label>
          <label class="row"><span>Check every</span>
            <select data-k="claimEveryMin"><option value="2">2 min</option><option value="5">5 min</option><option value="10">10 min</option><option value="15">15 min</option><option value="30">30 min</option></select></label>
          <div class="row2"><button data-act="claim">Claim now</button><button data-act="history">Claim history</button></div>
          <p class="status" data-status></p>

          <h3>Chat</h3>
          <label class="row"><span>Static emotes<span class="sub">Freeze animated emotes on their first frame</span></span><input type="checkbox" data-k="staticEmotes"></label>

          <h3>Theme</h3>
          <label class="row"><span>Custom accent color</span><input type="checkbox" data-k="accentOn"></label>
          <div class="colors" data-swatches></div>
          <label class="row"><span>Also recolor success greens</span><input type="checkbox" data-k="recolorAll"></label>

          <h3>Performance & privacy</h3>
          <label class="row"><span>Reduce animations & blur</span><input type="checkbox" data-k="reduceEffects"></label>
          <label class="row"><span>Block trackers in-page<span class="sub">Backup for uBlock Origin · reload to apply</span></span><input type="checkbox" data-k="blockTelemetry"></label>
          <label class="row"><span>Block Stripe<span class="sub">Breaks buying subs/Kicks · reload to apply</span></span><input type="checkbox" data-k="blockStripe"></label>

          <div class="foot"><span>Alt+K opens this panel</span><button data-act="reset">Reset all</button></div>
        </div>
      </div>
      <div class="back hist">
        <div class="panel" role="dialog" aria-label="Auto-claim history">
          <h2>Claim history <button class="x" data-act="hclose" aria-label="Close">×</button></h2>
          <p class="status" data-hsum></p>
          <div class="row2">
            <button class="primary" data-act="hclaim">Claim now</button>
            <select data-hfilter><option value="ok">Claimed only</option><option value="all">Include failures</option></select>
            <button data-act="hclear">Clear</button>
          </div>
          <ul class="hlist"></ul>
        </div>
      </div>
      <div class="toasts"></div>`;
    document.documentElement.appendChild(host);
    toastBox = shadow.querySelector('.toasts');
    shadow.querySelectorAll('.back').forEach((back) => {
      back.addEventListener('click', (e) => { if (e.target === back) { closePanel(); closeHistory(); } });
    });
    shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePanel(); closeHistory(); } e.stopPropagation(); });
    shadow.querySelector('[data-act=history]').onclick = () => { closePanel(); openHistory(); };
    shadow.querySelector('[data-act=hclose]').onclick = closeHistory;
    shadow.querySelector('[data-act=hclaim]').onclick = () => runClaims(true);
    shadow.querySelector('[data-hfilter]').onchange = renderHistory;
    shadow.querySelector('[data-act=hclear]').onclick = () => {
      if (!confirm('Clear the Kick Lite claim history?')) return;
      try { localStorage.removeItem(HKEY); } catch {}
      renderHistory();
      updateBadges();
    };

    shadow.querySelectorAll('[data-k]').forEach((el) => {
      el.addEventListener('change', () => {
        const k = el.dataset.k;
        S[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
        save();
        onSettingChanged(k);
      });
    });
    shadow.querySelector('[data-act=close]').onclick = closePanel;
    shadow.querySelector('[data-act=claim]').onclick = () => runClaims(true);
    shadow.querySelector('[data-act=reset]').onclick = () => {
      Object.assign(S, DEFAULTS);
      save();
      Object.keys(S).forEach(onSettingChanged);
      syncPanel();
    };
    syncPanel();
  }

  function renderSwatches() {
    const box = shadow.querySelector('[data-swatches]');
    box.innerHTML = '';
    for (const c of SWATCHES) {
      const b = document.createElement('button');
      b.className = 'sw' + (S.accent.toLowerCase() === c ? ' on' : '');
      b.style.background = c;
      b.title = c;
      b.onclick = () => setAccent(c);
      box.appendChild(b);
    }
    const pick = document.createElement('input');
    pick.type = 'color';
    pick.value = toHex(S.accent) || KICK_GREEN;
    pick.title = 'Pick any color';
    pick.oninput = () => setAccent(pick.value, false);
    pick.onchange = () => setAccent(pick.value);
    box.appendChild(pick);
  }
  function setAccent(c, rerender = true) {
    S.accent = c;
    S.accentOn = true;
    save();
    applyAccent();
    paintPanelAccent();
    shadow.querySelector('[data-k=accentOn]').checked = true;
    if (rerender) renderSwatches();
  }
  function paintPanelAccent() {
    const acc = S.accentOn ? (toHex(S.accent) || KICK_GREEN) : KICK_GREEN;
    host.style.setProperty('--acc', acc);
    host.style.setProperty('--accfg', luminance(acc) > 0.4 ? '#090b0f' : '#ffffff');
  }
  function syncPanel() {
    shadow.querySelectorAll('[data-k]').forEach((el) => {
      if (el.type === 'checkbox') el.checked = !!S[el.dataset.k];
      else el.value = String(S[el.dataset.k]);
    });
    renderSwatches();
    paintPanelAccent();
    renderStatus();
  }
  function renderStatus() {
    const el = shadow?.querySelector('[data-status]');
    if (el) el.textContent = claimStatus;
    if (shadow?.querySelector('.hist.open')) renderHistory();
  }
  function openPanel() { ensureHost(); syncPanel(); shadow.querySelector('.back:not(.hist)').classList.add('open'); }
  function closePanel() { shadow?.querySelector('.back:not(.hist)').classList.remove('open'); }

  function openHistory() {
    ensureHost();
    paintPanelAccent();
    renderHistory();
    shadow.querySelector('.hist').classList.add('open');
    try { localStorage.setItem(HSEEN, String(Date.now())); } catch {}
    updateBadges();
  }
  function closeHistory() { shadow?.querySelector('.hist')?.classList.remove('open'); }
  function renderHistory() {
    if (!shadow) return;
    const all = readHistory();
    const mode = shadow.querySelector('[data-hfilter]').value;
    const items = mode === 'all' ? all : all.filter((e) => e.ok);
    const ok = all.filter((e) => e.ok);
    const weekAgo = Date.now() - 7 * 864e5;
    shadow.querySelector('[data-hsum]').textContent =
      `${ok.length} claimed total · ${ok.filter((e) => e.t > weekAgo).length} in the last 7 days · ${claimStatus}`;
    const ul = shadow.querySelector('.hlist');
    ul.textContent = '';
    if (!items.length) {
      const li = document.createElement('div');
      li.className = 'empty';
      li.textContent = S.autoClaim ? 'Nothing claimed yet. Rewards show up here as they get claimed.' : 'Auto-claim is off (turn it on in settings).';
      ul.appendChild(li);
      return;
    }
    for (const e of items) {
      const li = document.createElement('li');
      const tag = document.createElement('span');
      tag.className = 'tag' + (e.ok ? '' : ' bad');
      tag.textContent = e.ok ? e.type : 'Failed';
      const name = document.createElement('span');
      name.className = 'hname';
      name.textContent = e.ok ? e.name : `${e.type}: ${e.name}`;
      const meta = document.createElement('span');
      meta.className = 'hmeta';
      meta.textContent = new Date(e.t).toLocaleString() + (e.ch ? ` · on /${e.ch}` : '') + (e.ok ? '' : ` · ${e.detail}`);
      li.append(tag, name, meta);
      ul.appendChild(li);
    }
  }
  function updateBadges() {
    const n = unseenCount();
    document.querySelectorAll('.kl-hist-badge').forEach((b) => {
      b.textContent = n > 99 ? '99+' : String(n);
      b.style.display = n ? 'flex' : 'none';
    });
  }

  function toast(msg) {
    log(msg);
    if (!document.documentElement) return;
    ensureHost();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    toastBox.appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }

  function onSettingChanged(k) {
    switch (k) {
      case 'autoQuality': case 'qualityCap':
        try { sessionStorage.setItem('stream_quality', String(S.qualityCap || 1080)); } catch {}
        if (S.autoQuality) ensureQuality(true);
        break;
      case 'autoClaim': case 'claimEveryMin': scheduleClaims(); if (S.autoClaim) runClaims(); break;
      case 'staticEmotes': if (S.staticEmotes) freezeIn(document.body); else unfreezeAll(); break;
      case 'accentOn': case 'accent': case 'recolorAll': applyAccent(); if (shadow) paintPanelAccent(); break;
      case 'reduceEffects': applyPerf(); break;
      default: break;
    }
  }

  // Gear button in Kick's top bar (falls back to a small floating button).
  const GEAR = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const GIFT = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';
  const BADGE_CSS = 'position:absolute;top:2px;right:2px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:#ff3b3b;color:#fff;font:700 10px/16px system-ui,sans-serif;display:none;align-items:center;justify-content:center;pointer-events:none;';
  function makeBtn(cls, icon, title, onClick, baseClass) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls + ' ' + (baseClass || '');
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = icon;
    b.style.position = 'relative';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); });
    return b;
  }
  function historyBtn(baseClass) {
    const b = makeBtn('kl-hist', GIFT, 'Auto-claim history', openHistory, baseClass);
    const badge = document.createElement('span');
    badge.className = 'kl-hist-badge';
    badge.style.cssText = BADGE_CSS;
    b.appendChild(badge);
    return b;
  }
  function ensureNavButton() {
    const anchors = [...document.querySelectorAll('[data-testid="navbar-display-language"]')].filter((a) => a.offsetParent !== null);
    for (const a of anchors) {
      if (a.parentElement.querySelector(':scope > .kl-gear')) continue;
      a.parentElement.insertBefore(historyBtn(a.className), a);
      a.parentElement.insertBefore(makeBtn('kl-gear', GEAR, 'Kick Lite settings (Alt+K)', openPanel, a.className), a);
      updateBadges();
    }
    let fab = document.getElementById('kl-fab');
    if (!anchors.length && !fab && document.body) {
      fab = document.createElement('div');
      fab.id = 'kl-fab';
      fab.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483645;display:flex;gap:6px;opacity:.8';
      const style = 'width:36px;height:36px;border-radius:50%;border:1px solid #2a2f37;background:#111418;color:#e7e9ee;display:flex;align-items:center;justify-content:center;cursor:pointer;';
      const h = historyBtn('');
      const g = makeBtn('kl-gear', GEAR, 'Kick Lite settings (Alt+K)', openPanel, '');
      h.style.cssText += style;
      g.style.cssText += style;
      fab.append(h, g);
      document.body.appendChild(fab);
      updateBadges();
    } else if (anchors.length && fab) fab.remove();
  }
  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyK') { e.preventDefault(); openPanel(); }
  }, true);

  /* ------------------------------------------------------------------ *
   * Boot
   * ------------------------------------------------------------------ */
  applyPerf();
  onReady(() => {
    applyPerf();
    applyAccent();
    freezeIn(document.body);
    ensureNavButton();
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes') {
          if (S.staticEmotes && m.target.matches?.(EMOTE_SEL)) freeze(m.target);
          continue;
        }
        for (const n of m.addedNodes) if (n.nodeType === 1) freezeIn(n);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    setInterval(ensureNavButton, 2000);
  });
  window.addEventListener('load', () => { greenVars = null; applyAccent(); });
  window.addEventListener('kl:nav', () => setTimeout(() => { ensureNavButton(); if (S.accentOn && !greenVars?.length) { greenVars = null; applyAccent(); } }, 800));
})();
