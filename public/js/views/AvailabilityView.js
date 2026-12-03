(function (Kost) {
  'use strict';

  const { $, esc, tmClock, fmtCountdown, api } = Kost;
  let availData = [];
  let focusedDev = null;

  Kost.AvailabilityView = {
    mount() {
      return `
        <section class="view-panel" id="view-availability" data-view="availability">
          <section class="card" id="secAvail">
            <div class="card-head">
              <div class="row">
                <h2>Status ketersediaan &amp; estimasi selesai</h2>
                <span class="badge muted" id="availSummaryBadge">Memeriksa...</span>
              </div>
              <span class="text-xs-mute" id="availStamp">Hitung mundur langsung tiap detik</span>
            </div>
            <div class="avail-grid" id="availGrid">
              <div class="empty-note">Memuat data ketersediaan...</div>
            </div>
          </section>

          <section class="card" id="secActiveQuick">
            <div class="card-head">
              <h2>Sedang aktif sekarang</h2>
              <span class="badge muted" id="activeCountBadge">0 aktif</span>
            </div>
            <div class="wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fasum</th>
                    <th>Pengguna</th>
                    <th>Sejak</th>
                    <th class="num">kWh</th>
                  </tr>
                </thead>
                <tbody id="tActive">
                  <tr><td colspan="4" class="text-mute">Memuat sesi aktif...</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card" id="secQuickGuide">
            <div class="card-head">
              <h2>Panduan operasional fasilitas bersama</h2>
              <span class="text-xs-mute">Alur penggunaan mesin cuci bersama</span>
            </div>
            <div class="fc-top">
              <div class="fc-stat">
                <small>1. Mulai sesi</small>
                <b>Tap Kartu RFID</b>
                <small>Tempelkan kartu RFID terdaftar pada sensor node fasum untuk menyalakan listrik mesin cuci.</small>
              </div>
              <div class="fc-stat">
                <small>2. Pengaman otomatis</small>
                <b>Idle 15m / Maks 6j</b>
                <small>Relay otomatis memutus arus bila daya &lt; 5 W selama 15 menit atau durasi mencapai batas maksimal 6 jam.</small>
              </div>
              <div class="fc-stat">
                <small>3. Perencanaan waktu</small>
                <b>Peta Jam Sibuk</b>
                <small>Gunakan tab Peta Jam Sibuk untuk mencari waktu mencuci yang paling sepi dan bebas antrean.</small>
              </div>
            </div>
          </section>
        </section>
      `;
    },

    setFocusedDevice(devId) {
      focusedDev = devId;
      this.render();
    },

    render() {
      const grid = $('#availGrid');
      if (!grid) return;
      const now = Date.now();

      if (!availData || !availData.length) {
        grid.innerHTML = '<div class="empty-note">Belum ada fasilitas yang terdaftar pada sistem.</div>';
        if ($('#availSummaryBadge')) {
          $('#availSummaryBadge').textContent = '0 fasum';
          $('#availSummaryBadge').className = 'badge muted';
        }
        return;
      }

      const freeCount = availData.filter(f => f.status !== 'Terpakai').length;
      const sumBadge = $('#availSummaryBadge');
      if (sumBadge) {
        sumBadge.textContent = freeCount > 0
          ? `${freeCount} dari ${availData.length} fasum kosong`
          : 'Semua fasum sedang terpakai';
        sumBadge.className = 'badge ' + (freeCount > 0 ? 'ok' : 'warn');
      }

      grid.innerHTML = availData.map(f => {
        const isBusy = f.status === 'Terpakai';
        const remSec = isBusy && f.est_selesai ? Math.floor((f.est_selesai - now) / 1000) : null;
        const isOver = isBusy && remSec !== null && remSec < 0;
        const isSel = focusedDev === f.device_id;

        // Non-color indicators: explicit text badges and dots
        const stateBadge = isBusy
          ? '<span class="badge warn">Terpakai</span>'
          : (f.online ? '<span class="badge ok">Kosong</span>' : '<span class="badge muted">Kosong · Offline</span>');

        const connBadge = `<span class="conn-tag"><span class="dot ${f.online ? 'on' : ''}"></span>${f.online ? 'Online' : 'Offline'}</span>`;
        const focusBtn = `<button type="button" class="btn sm ghost" data-focusdev="${esc(f.device_id)}">Lihat grafik &amp; jam sibuk</button>`;

        if (!isBusy) {
          return `
            <article class="avail-card ${isSel ? 'selected' : ''}">
              <div class="row-between">
                <strong>${esc(f.name)}</strong>
                <div class="row">${connBadge}${stateBadge}</div>
              </div>
              <div class="avail-main free">${f.online ? 'Kosong — Siap pakai' : 'Kosong (Alat offline)'}</div>
              <div class="avail-meta">
                <span>Rata-rata cuci: <b>~${f.avg_duration_min} mnt</b>${f.sample_count < 3 ? ' (default)' : ''}</span>
                <span class="mono">Tegangan: ${f.v != null && f.v > 0 ? f.v.toFixed(0) + ' V' : '-'}</span>
              </div>
              <div class="avail-meta">
                <span>${esc(f.location || 'Area fasilitas bersama')}</span>
                ${focusBtn}
              </div>
            </article>
          `;
        }

        // Active / Busy washing machine
        const totalDurMs = Math.max(60000, (f.avg_duration_min || 60) * 60000);
        const elapsedMs = Math.max(0, now - (f.since || now));
        const cyclePct = Math.min(100, Math.round((elapsedMs / totalDurMs) * 100));
        const estTag = f.t_est ? '<span class="est-tag" title="Waktu perkiraan master">~ perkiraan</span>' : '';

        return `
          <article class="avail-card busy ${isSel ? 'selected' : ''}">
            <div class="row-between">
              <strong>${esc(f.name)}</strong>
              <div class="row">${connBadge}${stateBadge}</div>
            </div>
            <div class="avail-main ${isOver ? 'over' : ''}" data-est="${f.est_selesai}" data-since="${f.since}" data-dur="${totalDurMs}">
              ${fmtCountdown(remSec)}
            </div>
            <div class="cycle-track" title="Progres estimasi siklus (${cyclePct}%)">
              <div class="cycle-bar ${isOver ? 'over' : (f.likely_done ? 'done' : '')}" data-cyclebar style="width:${cyclePct}%"></div>
            </div>
            ${f.likely_done ? '<div class="avail-notice">Kemungkinan sudah selesai (daya &lt; 5 W), menunggu diambil</div>' : ''}
            <div class="avail-meta">
              <span>Pengguna: <b class="mono">${esc(f.user)}${f.unit ? ' (' + esc(f.unit) + ')' : ''}</b></span>
              <span>Mulai: <b>${tmClock(f.since)}</b>${estTag} &middot; Est: <b>${tmClock(f.est_selesai)}</b></span>
            </div>
            <div class="avail-meta">
              <span class="mono">Daya: ${f.p != null ? f.p.toFixed(0) + ' W' : '-'} &middot; PF ${f.pf != null ? f.pf.toFixed(2) : '—'} &middot; ${(f.kwh || 0).toFixed(3)} kWh</span>
              ${focusBtn}
            </div>
          </article>
        `;
      }).join('');
    },

    async load() {
      try {
        availData = await api('/api/availability');
        this.render();
      } catch (err) {
        console.error('Gagal memuat ketersediaan:', err);
      }
    },

    tick(now) {
      if (!availData || !availData.some(f => f.status === 'Terpakai')) return;
      document.querySelectorAll('[data-est]').forEach(el => {
        const est = +el.dataset.est;
        const since = +el.dataset.since || now;
        const dur = +el.dataset.dur || 3600000;
        const rem = Math.floor((est - now) / 1000);
        el.textContent = fmtCountdown(rem);
        el.classList.toggle('over', rem < 0);

        const bar = el.parentElement?.querySelector('[data-cyclebar]');
        if (bar) {
          const pct = Math.min(100, Math.round((Math.max(0, now - since) / dur) * 100));
          bar.style.width = pct + '%';
          bar.classList.toggle('over', rem < 0);
        }
      });
    },
  };
})(window.Kost = window.Kost || {});
