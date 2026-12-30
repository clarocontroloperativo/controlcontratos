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
  // 1. LOGOTIPO CORPORATIVO BLANCO Y ROJO (SVG)
  // =========================================================
  function renderAppLogo(size = 44, uid = 'logo') {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Logo ControlContratos" class="shrink-0">
        <defs>
          <linearGradient id="${uid}_bg" x1="6" y1="4" x2="74" y2="76" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#EF4444"/>
            <stop offset="52%" stop-color="#DC2626"/>
            <stop offset="100%" stop-color="#991B1B"/>
          </linearGradient>
          <linearGradient id="${uid}_gloss" x1="40" y1="4" x2="40" y2="40" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <rect x="4" y="4" width="72" height="72" rx="20" fill="url(#${uid}_bg)"/>
        <rect x="5" y="5" width="70" height="35" rx="19" fill="url(#${uid}_gloss)"/>
        <rect x="4.75" y="4.75" width="70.5" height="70.5" rx="19.25" stroke="#FFFFFF" stroke-opacity="0.26" stroke-width="1.5"/>
        <path d="M21 18C21 15.7909 22.7909 14 25 14H44L55.5 25.5V56C55.5 58.2091 53.7091 60 51.5 60H25C22.7909 60 21 58.2091 21 56V18Z" fill="#FFFFFF"/>
        <path d="M44 14L55.5 25.5H47C45.3431 25.5 44 24.1569 44 22.5V14Z" fill="#FCA5A5"/>
        <rect x="27" y="29" width="19" height="3.2" rx="1.6" fill="#DC2626"/>
        <rect x="27" y="36.5" width="21" height="2.6" rx="1.3" fill="#F87171" fill-opacity="0.75"/>
        <rect x="27" y="43" width="15" height="2.6" rx="1.3" fill="#FCA5A5"/>
        <path d="M27 52.5C29.5 49.5 31.5 54 34 51.5C36 49.5 37.5 52.5 40 51" stroke="#B91C1C" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="56" cy="55" r="15" fill="#FFFFFF" stroke="#B91C1C" stroke-width="2.6"/>
        <circle cx="56" cy="55" r="11.5" fill="#DC2626"/>
        <path d="M50.5 55.2L54.2 58.9L61.8 51.2" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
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

  global.CCShared = {
    MAX_EXTENSIONS,
    NOT_DELIVERED_REASONS,
    DELIVERY_CHANNELS,
    ZONES,
    EXTEND_OPTIONS,
    renderAppLogo,
    SoundFX,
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
