(function (Kost) {
  'use strict';

  // Font bawaan Chart.js disamakan dengan tema Node Fasum
  if (typeof Chart !== 'undefined' && Chart.defaults?.font) {
    Chart.defaults.font.family = "'Space Grotesk', 'IBM Plex Sans', system-ui, sans-serif";
  }

  // DOM Query Helpers
  Kost.$ = s => document.querySelector(s);
  Kost.$$ = s => document.querySelectorAll(s);

  // HTML Escape to prevent XSS (Aturan Keamanan PRD 9)
  Kost.esc = function (s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  };

  // Currency Formatter: Indonesian Rupiah (id-ID)
  Kost.rp = function (n) {
    if (n === null || n === undefined || isNaN(n)) return 'Rp0';
    return 'Rp' + Math.round(n).toLocaleString('id-ID');
  };

  // Date/Time Formatter (WIB UTC+7)
  Kost.tm = function (t) {
    if (!t) return '-';
    return new Date(t).toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'short',
      timeStyle: 'short',
    });
  };

  // Time-only Clock Formatter (WIB UTC+7)
  Kost.tmClock = function (t) {
    if (!t) return '-';
    return new Date(t).toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // Read CSS custom property value
  Kost.css = function (v) {
    return getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  };

  // Reason Codes (PRD 7.3)
  Kost.REASON_MAP = {
    0: { label: 'Tap kartu', cls: 'ok' },
    1: { label: 'Batas 6 jam', cls: 'warn' },
    2: { label: 'Idle 15 menit', cls: 'warn' },
    3: { label: 'Daya berlebih', cls: 'err' },
    4: { label: 'Sensor gagal', cls: 'err' },
    5: { label: 'Mati listrik', cls: 'muted' },
    9: { label: 'Ditutup server', cls: 'muted' },
  };

  // Format Session End Reason Badge
  Kost.fmtReason = function (s) {
    if (!s.t_out) {
      return '<span class="badge ok">Berjalan</span>';
    }
    const r = Kost.REASON_MAP[s.reason] || { label: 'Kode ' + s.reason, cls: 'muted' };
    return `<span class="badge ${r.cls}">${Kost.esc(r.label)}</span>`;
  };

  // Format Countdown Timer (PRD 5.1 & 7.2)
  Kost.fmtCountdown = function (sec) {
    if (sec === null || sec === undefined || isNaN(sec)) return '-';
    if (sec < 0) {
      const over = Math.abs(sec);
      const m = Math.floor(over / 60);
      const s = over % 60;
      return `+${m}m ${String(s).padStart(2, '0')}d`;
    }
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      const rm = m % 60;
      return `${h}j ${String(rm).padStart(2, '0')}m ${String(s).padStart(2, '0')}d`;
    }
    return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}d`;
  };

  // Centralized API fetch helper with JSON and error handling
  Kost.api = async function (url, options = {}) {
    const fetchOptions = {
      headers: {
        'Content-Type': 'application/json',
      },
      ...options,
    };
    if (fetchOptions.body && typeof fetchOptions.body === 'object') {
      fetchOptions.body = JSON.stringify(fetchOptions.body);
    }

    const res = await fetch(url, fetchOptions);
    if (!res.ok) {
      let errDetail = '';
      try {
        const errJson = await res.json();
        errDetail = errJson.error || errJson.message || '';
      } catch (_) {
        errDetail = await res.text().catch(() => '');
      }
      const err = new Error(errDetail || `HTTP ${res.status}`);
      err.status = res.status;
      err.detail = errDetail;
      throw err;
    }
    return await res.json();
  };

  // Export Array of Objects to CSV and trigger browser download (PRD 11)
  Kost.exportToCsv = function (filename, headers, rows) {
    if (!rows || !rows.length) return false;
    const escapeCsvCell = val => {
      const s = String(val ?? '');
      if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const lines = [];
    lines.push(headers.map(h => escapeCsvCell(h.label)).join(','));

    for (const row of rows) {
      lines.push(headers.map(h => escapeCsvCell(h.getter ? h.getter(row) : row[h.key])).join(','));
    }

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  };

})(window.Kost = window.Kost || {});
