(function (global) {
  'use strict';

  const MAX_EXTENSIONS = 2;
  const NOT_DELIVERED_REASONS = [
    'Falta firma / huella',
    'Falta copia DNI',
    'Cliente ausente',
    'Pendiente de recojo'
  ];
  const DELIVERY_CHANNELS = [
    'Mesa de Partes / Oficina',
    'Entregado al Supervisor'
  ];
  const ZONES = ['Lima Norte', 'Lima Centro', 'Lima Sur', 'Callao', 'Provincias'];
  const EXTEND_OPTIONS = [
    { label: '+1 día', days: 1 },
    { label: '+2 días', days: 2 },
    { label: '+3 días', days: 3 },
    { label: '+4 días', days: 4 }
  ];

  // =========================================================
  // 1. LOGOTIPO OFICIAL CONTRATOS CLARO
  // =========================================================
  function renderAppLogo(size = 44) {
    return `<img src="./assets/logo.png" width="${size}" height="${size}" alt="Logo Contratos Claro" class="shrink-0 rounded-full object-contain select-none" style="width:${size}px;height:${size}px;filter:drop-shadow(0 4px 10px rgba(219,40,29,0.22));" />`;
  }

  // =========================================================
  // 2. MOTOR DE SONIDO (Web Audio API)
  // =========================================================
  const SoundFX = (() => {
    let ctx = null;
    let enabled = localStorage.getItem('cc_sound') !== 'off';
    let lastTickAt = 0;

    function ensureCtx() {
      if (!enabled) return null;
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }

    function tone(freq, startOffset, duration, type = 'sine', peakGain = 0.08, endFreq = null) {
      const c = ensureCtx();
      if (!c) return;
      const now = c.currentTime + startOffset;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peakGain, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    return {
      isEnabled: () => enabled,
      setEnabled: (v) => {
        enabled = !!v;
        try { localStorage.setItem('cc_sound', enabled ? 'on' : 'off'); } catch (_) {}
      },
      tap() {
        tone(920, 0, 0.022, 'triangle', 0.04, 340);
        tone(260, 0.008, 0.03, 'sine', 0.028, 160);
      },
      themeSwitch(isDark) { tone(isDark ? 520 : 660, 0, 0.09, 'sine', 0.05, isDark ? 380 : 840); },
      slideTick(progress = 0.5) {
        const nowMs = performance.now();
        if (nowMs - lastTickAt < 65) return;
        lastTickAt = nowMs;
        tone(430 + Math.round(progress * 380), 0, 0.028, 'sine', 0.026);
      },
      accept() {
        tone(698.46, 0.00, 0.16, 'sine', 0.085);
        tone(880.00, 0.07, 0.18, 'sine', 0.09);
        tone(1046.50, 0.14, 0.34, 'triangle', 0.095);
        tone(1396.91, 0.16, 0.28, 'sine', 0.038);
      },
      reject() {
        tone(392.00, 0.00, 0.14, 'triangle', 0.075);
        tone(311.13, 0.11, 0.24, 'triangle', 0.08);
      },
      login() {
        tone(523.25, 0.00, 0.13, 'sine', 0.068);
        tone(659.25, 0.08, 0.15, 'sine', 0.072);
        tone(783.99, 0.16, 0.26, 'sine', 0.078);
      },
      error() {
        tone(210, 0.00, 0.09, 'sawtooth', 0.045);
        tone(185, 0.10, 0.12, 'sawtooth', 0.045);
      },
      undo() {
        tone(620, 0.00, 0.09, 'triangle', 0.06, 480);
        tone(480, 0.07, 0.14, 'sine', 0.065, 560);
      },
      notify() {
        tone(880.00, 0.00, 0.14, 'sine', 0.09);
        tone(1174.66, 0.11, 0.24, 'triangle', 0.095);
        tone(1318.51, 0.22, 0.28, 'sine', 0.065);
      }
    };
  })();

  // =========================================================
  // 3. UTILIDADES DE FECHA Y HTML
  // =========================================================
  function getTodayIso() {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(new Date());
      const y = parts.find((p) => p.type === 'year').value;
      const m = parts.find((p) => p.type === 'month').value;
      const d = parts.find((p) => p.type === 'day').value;
      return `${y}-${m}-${d}`;
    } catch (_) {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }

  function isIsoDate(str) {
    return typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str);
  }

  function isoToDate(iso) {
    const safe = isIsoDate(iso) ? iso : getTodayIso();
    const [y, m, d] = safe.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function addDaysIso(iso, n) {
    const d = isoToDate(iso);
    d.setDate(d.getDate() + Number(n));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatShortDate(iso) {
    if (!iso) return '—';
    if (!isIsoDate(iso)) return String(iso);
    const d = isoToDate(iso);
    const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    return `${days[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function formatFriendlyDueDate(iso) {
    if (!iso) return 'Hoy';
    if (!isIsoDate(iso)) return String(iso);
    const today = getTodayIso();
    if (iso === today) return 'Hoy';
    if (iso === addDaysIso(today, 1)) return 'Mañana';
    if (iso < today) return `Vencido (${formatShortDate(iso)})`;
    return formatShortDate(iso);
  }

  function isOverdueOrToday(iso) {
    const today = getTodayIso();
    return !iso || (isIsoDate(iso) && iso <= today);
  }

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (s) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[s]));
  }

  // =========================================================
  // 4. CLIENTE API (JWT + FETCH + RECONEXIÓN SSE EN VIVO)
  // =========================================================
  function getApiBase() {
    const params = new URLSearchParams(window.location.search);
    const override = params.get('api');
    if (override && /^https?:\/\//i.test(override)) {
      return override.replace(/\/+$/, '');
    }
    const configured = (global.CC_CONFIG && global.CC_CONFIG.API_BASE_URL) || '';
    return configured.replace(/\/+$/, '');
  }

  function createApiClient(storageKeyPrefix) {
    const tokenKey = `${storageKeyPrefix}_token`;
    const userKey = `${storageKeyPrefix}_user`;

    let token = '';
    let user = null;
    try {
      token = localStorage.getItem(tokenKey) || '';
      const raw = localStorage.getItem(userKey);
      user = raw ? JSON.parse(raw) : null;
    } catch (_) {}

    function setSession(newToken, newUser) {
      token = newToken || '';
      user = newUser || null;
      try {
        if (token) localStorage.setItem(tokenKey, token);
        else localStorage.removeItem(tokenKey);
        if (user) localStorage.setItem(userKey, JSON.stringify(user));
        else localStorage.removeItem(userKey);
      } catch (_) {}
    }

    function clearSession() {
      setSession('', null);
    }

    async function request(path, options = {}) {
      const base = getApiBase();
      if (!base) {
        throw new Error('URL de la API no configurada.');
      }
      const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`${base}${path}`, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch (_) {
        data = { error: text || `Error HTTP ${res.status}` };
      }
      if (!res.ok) {
        const err = new Error(data.error || `Error HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    }

    return {
      getToken: () => token,
      getUser: () => user,
      setSession,
      clearSession,
      request,
      getApiBase
    };
  }

  function createLiveSync(api, { onSync, onForceLogout, onStatusChange }) {
    let es = null;
    let stopped = true;
    let retryTimer = null;
    let backoffMs = 1500;

    function setStatus(st) {
      if (onStatusChange) onStatusChange(st);
    }

    async function connect() {
      if (stopped || !api.getToken()) return;
      clearTimeout(retryTimer);
      if (es) {
        es.close();
        es = null;
      }

      try {
        const { sseToken } = await api.request('/auth/sse-token', { method: 'POST' });
        if (stopped) return;
        const url = `${api.getApiBase()}/events?ticket=${encodeURIComponent(sseToken)}`;
        es = new EventSource(url);

        es.addEventListener('connected', () => {
          backoffMs = 1500;
          setStatus('live');
        });

        es.addEventListener('sync', (ev) => {
          let payload = {};
          try { payload = JSON.parse(ev.data || '{}'); } catch (_) {}
          if (onSync) onSync(payload);
        });

        es.addEventListener('reconnect', () => {
          if (es) {
            es.close();
            es = null;
          }
          if (stopped) return;
          backoffMs = 1500;
          retryTimer = setTimeout(() => {
            connect();
          }, 300);
        });

        es.addEventListener('force_logout', (ev) => {
          let payload = {};
          try { payload = JSON.parse(ev.data || '{}'); } catch (_) {}
          stop();
          if (onForceLogout) onForceLogout(payload.reason || 'Tu sesión fue cerrada.');
        });

        es.onerror = () => {
          if (es) {
            es.close();
            es = null;
          }
          if (stopped) return;
          setStatus('reconnecting');
          retryTimer = setTimeout(() => {
            backoffMs = Math.min(backoffMs * 1.8, 15000);
            connect();
          }, backoffMs);
        };
      } catch (err) {
        if (stopped) return;
        if (err && (err.status === 401 || err.status === 403)) {
          stop();
          if (onForceLogout) onForceLogout(err.message || 'Sesión expirada.');
          return;
        }
        setStatus('reconnecting');
        retryTimer = setTimeout(() => {
          backoffMs = Math.min(backoffMs * 1.8, 15000);
          connect();
        }, backoffMs);
      }
    }

    function start() {
      stopped = false;
      backoffMs = 1500;
      setStatus('reconnecting');
      connect();
    }

    function stop() {
      stopped = true;
      clearTimeout(retryTimer);
      if (es) {
        es.close();
        es = null;
      }
      setStatus('offline');
    }

    document.addEventListener('visibilitychange', () => {
      if (!stopped && document.visibilityState === 'visible' && !es) {
        backoffMs = 1500;
        connect();
      }
    });

    return { start, stop };
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // =========================================================
  // 5. MOTOR DE NOTIFICACIONES (ANDROID NATIVO + WEB/PWA)
  // =========================================================
  const AppNotify = (() => {
    const PREF_KEY = 'cc_notif_enabled';

    function isNativeAndroid() {
      return Boolean(global.AndroidApp && typeof global.AndroidApp.notify === 'function');
    }

    function isEnabledPref() {
      try {
        return localStorage.getItem(PREF_KEY) !== 'off';
      } catch (_) {
        return true;
      }
    }

    function setEnabledPref(val) {
      try {
        localStorage.setItem(PREF_KEY, val ? 'on' : 'off');
      } catch (_) {}
      if (isNativeAndroid() && typeof global.AndroidApp.setNotificationsEnabled === 'function') {
        try { global.AndroidApp.setNotificationsEnabled(Boolean(val)); } catch (_) {}
      }
    }

    function getPermission() {
      if (isNativeAndroid() && typeof global.AndroidApp.getNotificationPermissionState === 'function') {
        try {
          return String(global.AndroidApp.getNotificationPermissionState() || 'granted');
        } catch (_) {
          return 'granted';
        }
      }
      if (typeof Notification === 'undefined') return 'unsupported';
      return Notification.permission; // 'granted' | 'default' | 'denied'
    }

    async function requestPermission() {
      if (isNativeAndroid() && typeof global.AndroidApp.requestNotificationPermission === 'function') {
        try {
          global.AndroidApp.requestNotificationPermission();
        } catch (_) {}
        return getPermission();
      }
      if (typeof Notification === 'undefined') return 'unsupported';
      if (Notification.permission === 'granted') return 'granted';
      try {
        return await Notification.requestPermission();
      } catch (_) {
        return Notification.permission;
      }
    }

    function vibrate(pattern = [140, 70, 140]) {
      try {
        if (navigator && typeof navigator.vibrate === 'function') {
          navigator.vibrate(pattern);
        }
      } catch (_) {}
    }

    function sendSystem({ id, title, body, tab = 'contracts', tag = '' }) {
      if (!isEnabledPref()) return false;
      const safeTitle = String(title || 'Contratos Claro');
      const safeBody = String(body || '');
      const safeTab = tab === 'regularization' ? 'regularization' : 'contracts';
      const safeTag = String(tag || id || Date.now());

      if (isNativeAndroid()) {
        try {
          global.AndroidApp.notify(safeTag, safeTitle, safeBody, safeTab);
          return true;
        } catch (_) {}
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const opts = {
          body: safeBody,
          icon: './assets/icon-192.png',
          badge: './assets/icon-192.png',
          tag: safeTag,
          renotify: true,
          vibrate: [160, 80, 160],
          data: { tab: safeTab, url: `./index.html?tab=${safeTab}` }
        };
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => {
              if (reg && typeof reg.showNotification === 'function') {
                return reg.showNotification(safeTitle, opts);
              }
              new Notification(safeTitle, opts);
            })
            .catch(() => {
              try { new Notification(safeTitle, opts); } catch (_) {}
            });
        } else {
          try { new Notification(safeTitle, opts); } catch (_) {}
        }
        return true;
      }
      return false;
    }

    function syncNativeSession(apiBase, token, userId) {
      if (isNativeAndroid() && typeof global.AndroidApp.syncSession === 'function') {
        try {
          global.AndroidApp.syncSession(String(apiBase || ''), String(token || ''), String(userId || ''));
        } catch (_) {}
      }
    }

    function clearNativeSession() {
      if (isNativeAndroid() && typeof global.AndroidApp.clearSession === 'function') {
        try {
          global.AndroidApp.clearSession();
        } catch (_) {}
      }
    }

    function syncNativeKnownContracts(mapObj) {
      if (isNativeAndroid() && typeof global.AndroidApp.syncKnownContracts === 'function') {
        try {
          global.AndroidApp.syncKnownContracts(JSON.stringify(mapObj || {}));
        } catch (_) {}
      }
    }

    function syncNativePushConfig(pushCfg) {
      if (!pushCfg || !pushCfg.broker || !pushCfg.topic) return;
      if (isNativeAndroid() && typeof global.AndroidApp.syncPushConfig === 'function') {
        try {
          global.AndroidApp.syncPushConfig(String(pushCfg.broker), String(pushCfg.topic));
        } catch (_) {}
      }
    }

    function isBackgroundPushSupported() {
      return Boolean(isNativeAndroid() && typeof global.AndroidApp.syncPushConfig === 'function');
    }

    function isBatteryOptimizationIgnored() {
      if (isNativeAndroid() && typeof global.AndroidApp.isBatteryOptimizationIgnored === 'function') {
        try {
          return Boolean(global.AndroidApp.isBatteryOptimizationIgnored());
        } catch (_) {}
      }
      return true;
    }

    function requestIgnoreBatteryOptimizations() {
      if (isNativeAndroid() && typeof global.AndroidApp.requestIgnoreBatteryOptimizations === 'function') {
        try {
          global.AndroidApp.requestIgnoreBatteryOptimizations();
          return true;
        } catch (_) {}
      }
      return false;
    }

    return {
      isNativeAndroid,
      isEnabledPref,
      setEnabledPref,
      getPermission,
      requestPermission,
      vibrate,
      sendSystem,
      syncNativeSession,
      clearNativeSession,
      syncNativeKnownContracts,
      syncNativePushConfig,
      isBackgroundPushSupported,
      isBatteryOptimizationIgnored,
      requestIgnoreBatteryOptimizations
    };
  })();

  // =========================================================
  // 6. ACTUALIZADOR INTEGRADO DEL APLICATIVO (APK + WEB/PWA)
  // =========================================================
  const APP_WEB_VERSION = '1.4.1';
  const APP_WEB_VERSION_CODE = 6;

  const AppUpdater = (() => {
    function getInstalledInfo() {
      const bridge = global.AndroidApp;
      if (bridge) {
        if (typeof bridge.getAppVersionCode === 'function' && typeof bridge.getAppVersionName === 'function') {
          try {
            const code = Number(bridge.getAppVersionCode()) || 0;
            const name = String(bridge.getAppVersionName() || APP_WEB_VERSION);
            return { isAndroidApk: true, versionCode: code, versionName: name, legacyApk: false };
          } catch (_) {}
        }
        return { isAndroidApk: true, versionCode: 3, versionName: '1.2.0 o anterior', legacyApk: true };
      }
      return {
        isAndroidApk: false,
        versionCode: APP_WEB_VERSION_CODE,
        versionName: APP_WEB_VERSION,
        legacyApk: false
      };
    }

    async function checkForUpdate() {
      const installed = getInstalledInfo();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration()
          .then((reg) => { if (reg) reg.update().catch(() => {}); })
          .catch(() => {});
      }

      const res = await fetch(`./version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' }
      });
      if (!res.ok) {
        throw new Error(`No se pudo consultar la versión (${res.status})`);
      }
      const remote = await res.json();
      const remoteCode = Number(remote.versionCode) || 0;
      const remoteName = String(remote.versionName || APP_WEB_VERSION);
      const hasApkUpdate = installed.isAndroidApk && remoteCode > installed.versionCode;
      const hasWebUpdate = !installed.isAndroidApk && (remoteCode > APP_WEB_VERSION_CODE || remoteName !== APP_WEB_VERSION);

      return {
        installed,
        remote: {
          versionCode: remoteCode,
          versionName: remoteName,
          apkUrl: String(remote.apkUrl || ''),
          externalApkUrl: String(remote.externalApkUrl || remote.apkUrl || ''),
          releaseNotes: String(remote.releaseNotes || ''),
          updatedAt: String(remote.updatedAt || '')
        },
        hasApkUpdate,
        hasWebUpdate,
        upToDate: !hasApkUpdate && !hasWebUpdate,
        checkedAt: Date.now()
      };
    }

    function downloadApkUpdate(remote) {
      const apkUrl = remote?.apkUrl || 'https://clarocontroloperativo.github.io/controlcontratos/downloads/ContratosClaro-v1.4.1.apk';
      const externalUrl = remote?.externalApkUrl || apkUrl;
      const bridge = global.AndroidApp;

      if (bridge && typeof bridge.openExternalUrl === 'function') {
        try {
          bridge.openExternalUrl(apkUrl);
          return true;
        } catch (_) {}
      }
      if (bridge) {
        // En versiones previas del APK (v1.1/v1.2) sin openExternalUrl, un host externo abre el navegador para descargar el APK
        window.location.href = externalUrl;
        return true;
      }
      const a = document.createElement('a');
      a.href = apkUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    }

    async function reloadApp() {
      const bridge = global.AndroidApp;
      if (bridge && typeof bridge.clearWebCacheAndReload === 'function') {
        try {
          bridge.clearWebCacheAndReload();
          return;
        } catch (_) {}
      }
      try {
        if ('caches' in global) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } else if (reg) {
            await reg.update();
          }
        }
      } catch (_) {}
      window.location.reload();
    }

    return {
      APP_WEB_VERSION,
      APP_WEB_VERSION_CODE,
      getInstalledInfo,
      checkForUpdate,
      downloadApkUpdate,
      reloadApp
    };
  })();

  global.CCShared = {
    MAX_EXTENSIONS,
    NOT_DELIVERED_REASONS,
    DELIVERY_CHANNELS,
    ZONES,
    EXTEND_OPTIONS,
    renderAppLogo,
    SoundFX,
    AppNotify,
    AppUpdater,
    getTodayIso,
    isIsoDate,
    isoToDate,
    addDaysIso,
    formatShortDate,
    formatFriendlyDueDate,
    isOverdueOrToday,
    escapeHtml,
    getApiBase,
    createApiClient,
    createLiveSync,
    registerServiceWorker
  };
})(window);
