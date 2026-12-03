(function (Kost) {
  'use strict';

  const { $, esc, rp, tm, fmtReason, api, Toast, Modal, exportToCsv } = Kost;
  let adminCards = [];
  let adminSessions = [];
  let currentOverview = null;
  let onTariffSavedCb = null;

  function calculateCardUsageStats(cards, sessions) {
    const map = new Map();
    for (const c of cards) {
      map.set(c.uid, { count: 0, kwh: 0, cost: 0, lastUsed: null });
    }
    for (const s of sessions) {
      if (!s.uid) continue;
      const cur = map.get(s.uid) || { count: 0, kwh: 0, cost: 0, lastUsed: null };
      cur.count++;
      cur.kwh += +s.kwh || 0;
      cur.cost += +s.cost || 0;
      const sTime = s.t_out || s.t_in;
      if (sTime && (!cur.lastUsed || sTime > cur.lastUsed)) {
        cur.lastUsed = sTime;
      }
      map.set(s.uid, cur);
    }
    return map;
  }

  Kost.AdminView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-admin" data-view="admin">
          <div id="adminArea" class="admin-stack">

            <!-- 1. Form Pendaftaran Kartu RFID Baru & Alert Kartu Ditolak -->
            <section class="card" id="secCardRegistration">
              <div class="card-head">
                <div>
                  <h2>Pendaftaran Kartu RFID Baru</h2>
                  <span class="text-xs-mute">Daftarkan kartu penghuni agar memiliki akses ke fasilitas bersama</span>
                </div>
              </div>

              <!-- Banner Kartu Ditolak Terakhir (Untuk Memudahkan Pendaftaran) -->
              <div id="rej" class="hide rej-alert"></div>

              <form id="fAddCard" class="admin-form-row">
                <input id="cUid" placeholder="UID Kartu (mis. 05:84:1C:09:A7:E1:00)" required class="mono" autocomplete="off">
                <input id="cName" placeholder="Nama lengkap penghuni" required autocomplete="off">
                <input id="cUnit" placeholder="Kamar (mis. K-101)" required class="input-unit" autocomplete="off">
                <button type="submit" class="btn pri" id="cSave">
                  ${Kost.ICONS.check || ''} <span>Simpan Kartu</span>
                </button>
              </form>
            </section>

            <!-- 2. Rekap Pemakaian & Biaya Per UID / Kamar -->
            <section class="card" id="secCardList">
              <div class="card-head">
                <div>
                  <h2>Daftar Kartu &amp; Rekap Biaya Per UID / Kamar</h2>
                  <span class="text-xs-mute">Akumulasi penggunaan energi dan tagihan per penghuni kost</span>
                </div>
                <span class="badge muted" id="cardCountInfo">0 kartu</span>
              </div>

              <!-- KPI Ringkasan Kartu & Konsumsi -->
              <div class="fc-top mb-10">
                <div class="fc-stat">
                  <small>Total Kartu Terdaftar</small>
                  <b class="mono" id="statCardTotal">0</b>
                  <small id="statCardActive">0 aktif</small>
                </div>
                <div class="fc-stat">
                  <small>Total Konsumsi Terakumulasi</small>
                  <b class="mono lead" id="statKwhTotal">0.00 kWh</b>
                  <small>dari seluruh sesi pengguna</small>
                </div>
                <div class="fc-stat">
                  <small>Total Tagihan Listrik</small>
                  <b class="mono" id="statCostTotal">Rp0</b>
                  <small id="statTariffNote">Tarif: Rp1.352/kWh</small>
                </div>
              </div>

              <div class="filter-bar">
                <div class="filter-search-wrap">
                  <input id="cardSearch" type="search" placeholder="Cari UID, nama penghuni, atau kamar...">
                </div>
                <div class="row">
                  <select id="cardStatusFilter" aria-label="Filter status kartu">
                    <option value="all">Semua status</option>
                    <option value="active">Aktif</option>
                    <option value="inactive">Nonaktif</option>
                    <option value="nounit">Belum isi kamar</option>
                  </select>
                </div>
              </div>

              <div class="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>UID</th>
                      <th>Nama</th>
                      <th>Kamar</th>
                      <th class="num">Sesi</th>
                      <th class="num">Total kWh</th>
                      <th class="num">Total Biaya</th>
                      <th>Terakhir Pakai</th>
                      <th>Status</th>
                      <th class="col-actions">Tindakan</th>
                    </tr>
                  </thead>
                  <tbody id="tCards">
                    <tr><td colspan="9" class="text-mute">Memuat kartu...</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

            <!-- 3. Pengaturan Tarif Listrik -->
            <section class="card">
              <div class="card-head">
                <h2>Pengaturan Tarif Listrik</h2>
                <span class="text-xs-mute">Tarif dasar pengali biaya listrik fasilitas bersama</span>
              </div>
              <form id="fTariff" class="admin-form-row">
                <div class="input-with-unit">
                  <input id="tarIn" type="number" step="1" min="100" placeholder="Tarif Rp/kWh" class="mono" required>
                  <span class="unit-addon">Rp/kWh</span>
                </div>
                <button type="submit" class="btn pri" id="tarSave">Simpan Tarif</button>
              </form>
              <p class="text-mute mt-8">
                Tips: Untuk mengubah nama atau lokasi fisik fasilitas (mis. Mesin Cuci Lt. 1), klik tombol <b>Ubah</b> pada tab <b>Daftar Fasilitas</b>.
              </p>
            </section>

            <!-- 4. Riwayat Sesi (100 Terakhir) -->
            <section class="card">
              <div class="card-head">
                <div class="row">
                  <h2>Riwayat Sesi Pemakaian (100 Terakhir)</h2>
                  <span class="badge muted" id="sessSummaryBadge">0 sesi</span>
                </div>
                <button type="button" class="btn sm" id="btnExportCsv" title="Unduh data riwayat sesi ke berkas CSV">
                  ${Kost.ICONS.download || ''} <span>Ekspor CSV</span>
                </button>
              </div>

              <div class="filter-bar">
                <div class="filter-search-wrap">
                  <input id="sessSearch" type="search" placeholder="Cari nama, kamar, UID, atau fasum...">
                </div>
                <div class="row">
                  <select id="sessDevFilter" aria-label="Filter fasum riwayat sesi">
                    <option value="all">Semua fasum</option>
                  </select>
                  <select id="sessReasonFilter" aria-label="Filter alasan berakhir">
                    <option value="all">Semua alasan</option>
                    <option value="running">Sedang berjalan</option>
                    <option value="0">Tap kartu (normal)</option>
                    <option value="1">Batas 6 jam</option>
                    <option value="2">Idle 15 menit</option>
                    <option value="3">Daya berlebih</option>
                    <option value="4">Sensor gagal</option>
                    <option value="5">Mati listrik</option>
                    <option value="9">Ditutup server</option>
                  </select>
                  <button type="button" class="btn sm ghost hide" id="btnResetSessFilter">Reset filter</button>
                </div>
              </div>

              <div class="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Pengguna</th>
                      <th>Fasum</th>
                      <th>Waktu Masuk (WIB)</th>
                      <th>Waktu Keluar (WIB)</th>
                      <th class="num">kWh</th>
                      <th class="num">Biaya</th>
                      <th>Alasan Berakhir</th>
                    </tr>
                  </thead>
                  <tbody id="tSess">
                    <tr><td colspan="7" class="text-mute">Memuat riwayat sesi...</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

          </div>
        </section>
      `;
    },

    initEvents({ onTariffSaved }) {
      onTariffSavedCb = onTariffSaved;

      // Add Card form submission
      $('#fAddCard')?.addEventListener('submit', async e => {
        e.preventDefault();
        const uid = ($('#cUid')?.value || '').trim();
        const name = ($('#cName')?.value || '').trim();
        const unit = ($('#cUnit')?.value || '').trim();

        if (!uid || !name || !unit) {
          Toast.warn('UID, Nama penghuni, dan Kamar wajib diisi.');
          return;
        }

        try {
          const res = await api('/api/admin/cards', {
            method: 'POST',
            body: { uid, name, unit },
          });
          if (res.ok) {
            Toast.ok(`Kartu untuk ${name} (${unit}) berhasil didaftarkan.`);
            $('#cUid').value = '';
            $('#cName').value = '';
            $('#cUnit').value = '';
            // Hide rejected alert if the registered card matches the rejected one
            if (currentOverview?.lastRejected?.uid === uid) {
              $('#rej')?.classList.add('hide');
            }
            await this.load(true);
          } else {
            Toast.err(res.error || 'Gagal menyimpan kartu.');
          }
        } catch (err) {
          Toast.err(err.detail || err.message || 'Gagal menyimpan kartu.');
        }
      });

      // Save Tariff submission
      $('#fTariff')?.addEventListener('submit', async e => {
        e.preventDefault();
        const t = parseFloat($('#tarIn')?.value);
        if (!(t > 0)) {
          Toast.warn('Masukkan tarif yang valid (harus lebih besar dari 0).');
          return;
        }

        try {
          const res = await api('/api/admin/tariff', {
            method: 'PUT',
            body: { tariff: t },
          });
          if (res.ok) {
            Toast.ok(`Tarif listrik berhasil diperbarui ke ${rp(t)}/kWh.`);
            if (onTariffSavedCb) onTariffSavedCb(t);
          } else {
            Toast.err(res.error || 'Gagal menyimpan tarif.');
          }
        } catch (err) {
          Toast.err(err.detail || err.message || 'Gagal menyimpan tarif.');
        }
      });

      // Card search & filter
      $('#cardSearch')?.addEventListener('input', () => this.renderCards());
      $('#cardStatusFilter')?.addEventListener('change', () => this.renderCards());

      // Session search & filter
      $('#sessSearch')?.addEventListener('input', () => this.renderSessions());
      $('#sessDevFilter')?.addEventListener('change', () => this.renderSessions());
      $('#sessReasonFilter')?.addEventListener('change', () => this.renderSessions());
      $('#btnResetSessFilter')?.addEventListener('click', () => {
        if ($('#sessSearch')) $('#sessSearch').value = '';
        if ($('#sessDevFilter')) $('#sessDevFilter').value = 'all';
        if ($('#sessReasonFilter')) $('#sessReasonFilter').value = 'all';
        this.renderSessions();
      });

      // CSV Export
      $('#btnExportCsv')?.addEventListener('click', () => {
        const filtered = this.getFilteredSessions();
        if (!filtered.length) {
          Toast.warn('Tidak ada sesi yang dapat diekspor dengan filter saat ini.');
          return;
        }

        const headers = [
          { label: 'UID Kartu', key: 'uid' },
          { label: 'Nama Penghuni', key: 'name' },
          { label: 'Kamar / Unit', key: 'unit' },
          { label: 'Fasilitas', key: 'device_id' },
          { label: 'Waktu Masuk', getter: s => tm(s.t_in) },
          { label: 'Waktu Keluar', getter: s => s.t_out ? tm(s.t_out) : 'Sedang berjalan' },
          { label: 'Energi (kWh)', getter: s => s.kwh != null ? s.kwh.toFixed(4) : '0' },
          { label: 'Biaya (Rp)', getter: s => s.cost != null ? Math.round(s.cost) : '0' },
          { label: 'Alasan Berakhir', getter: s => s.reason_label || (s.t_out ? `Kode ${s.reason}` : 'Berjalan') },
          { label: 'Waktu Perkiraan Master', getter: s => s.t_est ? 'Ya (te=1)' : 'Tidak' },
        ];

        const dateStr = new Date().toISOString().slice(0, 10);
        const filename = `riwayat-sesi-kost-${dateStr}.csv`;
        const ok = exportToCsv(filename, headers, filtered);
        if (ok) {
          Toast.ok(`Berhasil mengunduh ${filtered.length} riwayat sesi ke ${filename}`);
        }
      });
    },

    populateUidForm(uid) {
      if (!uid) return;
      const uidInput = $('#cUid');
      if (uidInput) {
        uidInput.value = uid;
        $('#cName')?.focus();
        $('#secCardRegistration')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        Toast.info(`UID ${uid} dimasukkan ke formulir pendaftaran.`);
      }
    },

    renderCards() {
      const q = ($('#cardSearch')?.value || '').trim().toLowerCase();
      const stFilter = $('#cardStatusFilter')?.value || 'all';

      const statsMap = calculateCardUsageStats(adminCards, adminSessions);

      // Calculate global stats across all cards
      let totalKwhAll = 0;
      let totalCostAll = 0;
      let activeCount = 0;

      for (const c of adminCards) {
        if (c.active) activeCount++;
        const s = statsMap.get(c.uid);
        if (s) {
          totalKwhAll += s.kwh;
          totalCostAll += s.cost;
        }
      }

      if ($('#statCardTotal')) $('#statCardTotal').textContent = adminCards.length;
      if ($('#statCardActive')) $('#statCardActive').textContent = `${activeCount} aktif`;
      if ($('#statKwhTotal')) $('#statKwhTotal').textContent = `${totalKwhAll.toFixed(3)} kWh`;
      if ($('#statCostTotal')) $('#statCostTotal').textContent = rp(totalCostAll);
      if ($('#statTariffNote') && currentOverview?.tariff) {
        $('#statTariffNote').textContent = `Tarif: ${rp(currentOverview.tariff)}/kWh`;
      }

      const filtered = adminCards.filter(x => {
        if (stFilter === 'active' && !x.active) return false;
        if (stFilter === 'inactive' && x.active) return false;
        if (stFilter === 'nounit' && x.unit && x.unit.trim()) return false;
        if (!q) return true;
        const hay = `${x.uid || ''} ${x.name || ''} ${x.unit || ''}`.toLowerCase();
        return hay.includes(q);
      });

      if ($('#cardCountInfo')) {
        $('#cardCountInfo').textContent = `${filtered.length} dari ${adminCards.length} kartu`;
      }

      const tbody = $('#tCards');
      if (!tbody) return;

      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-mute">Tidak ada kartu yang cocok dengan pencarian / filter.</td></tr>';
        return;
      }

      const currentTariff = currentOverview?.tariff || 1352;

      tbody.innerHTML = filtered.map(x => {
        const stats = statsMap.get(x.uid) || { count: 0, kwh: 0, cost: 0, lastUsed: null };

        // Generate pre-composed WhatsApp E-Billing Text (Proposal Capstone Fitur 5)
        const waMsg = [
          `Halo *${x.name || 'Penghuni'}* (Kamar *${x.unit || '-'}*),`,
          `Berikut rincian pemakaian listrik fasilitas umum kost:`,
          `• Total Pemakaian: ${stats.count} sesi mencuci`,
          `• Total Energi: ${stats.kwh.toFixed(3)} kWh`,
          `• Total Tagihan: ${rp(stats.cost)} (Tarif ${rp(currentTariff)}/kWh)`,
          `Terima kasih!`,
        ].join('\n');
        const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(waMsg)}`;

        return `
          <tr>
            <td class="mono"><strong>${esc(x.uid)}</strong></td>
            <td><strong>${esc(x.name)}</strong></td>
            <td>
              ${x.unit
                ? `<span class="badge muted">${esc(x.unit)}</span>`
                : `<button type="button" data-fillunit="${esc(x.uid)}" data-name="${esc(x.name)}" class="badge warn badge-btn">Isi kamar</button>`}
            </td>
            <td class="mono num">${stats.count > 0 ? `${stats.count}x` : '-'}</td>
            <td class="mono num">${stats.kwh > 0 ? stats.kwh.toFixed(3) : '-'}</td>
            <td class="mono num"><strong>${stats.cost > 0 ? rp(stats.cost) : '-'}</strong></td>
            <td class="text-xs-mute">${stats.lastUsed ? tm(stats.lastUsed) : '-'}</td>
            <td>
              <span class="badge ${x.active ? 'ok' : 'muted'}">${x.active ? 'Aktif' : 'Nonaktif'}</span>
            </td>
            <td class="col-actions">
              <div class="row" style="justify-content: flex-end;">
                <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn sm ghost" title="Kirim rincian tagihan via WhatsApp">
                  ${Kost.ICONS.chat || ''} WA
                </a>
                <button type="button" class="btn sm" data-tog="${esc(x.uid)}" data-a="${x.active}">
                  ${x.active ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
                <button type="button" class="btn sm ghost" data-filtersess="${esc(x.uid)}" title="Filter sesi kartu ini di tabel bawah">
                  Riwayat
                </button>
                <button type="button" class="btn sm danger" data-del="${esc(x.uid)}" data-name="${esc(x.name)}" title="Hapus kartu">
                  Hapus
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    },

    getFilteredSessions() {
      const q = ($('#sessSearch')?.value || '').trim().toLowerCase();
      const devF = $('#sessDevFilter')?.value || 'all';
      const rF = $('#sessReasonFilter')?.value || 'all';

      return adminSessions.filter(x => {
        if (devF !== 'all' && x.device_id !== devF) return false;
        if (rF === 'running' && x.t_out) return false;
        if (rF !== 'all' && rF !== 'running' && (!x.t_out || String(x.reason) !== rF)) return false;
        if (!q) return true;
        const hay = `${x.uid || ''} ${x.name || ''} ${x.unit || ''} ${x.device_id || ''}`.toLowerCase();
        return hay.includes(q);
      });
    },

    renderSessions() {
      const q = ($('#sessSearch')?.value || '').trim().toLowerCase();
      const devF = $('#sessDevFilter')?.value || 'all';
      const rF = $('#sessReasonFilter')?.value || 'all';
      const hasFilter = q !== '' || devF !== 'all' || rF !== 'all';
      $('#btnResetSessFilter')?.classList.toggle('hide', !hasFilter);

      const filtered = this.getFilteredSessions();
      const totKwh = filtered.reduce((a, x) => a + (+x.kwh || 0), 0);
      const totCost = filtered.reduce((a, x) => a + (+x.cost || 0), 0);

      if ($('#sessSummaryBadge')) {
        $('#sessSummaryBadge').textContent = `${filtered.length} sesi · ${totKwh.toFixed(2)} kWh · ${rp(totCost)}`;
      }

      const tbody = $('#tSess');
      if (!tbody) return;

      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-mute">Tidak ada sesi yang cocok dengan kriteria filter.</td></tr>';
        return;
      }

      tbody.innerHTML = filtered.map(x => {
        const estBadge = x.t_est ? '<span class="est-tag" title="Waktu perkiraan master">~ perkiraan</span>' : '';
        const userLabel = x.name
          ? `<strong>${esc(x.name)}</strong>${x.unit ? ' <span class="text-mute">(' + esc(x.unit) + ')</span>' : ''}`
          : `<span class="mono">${esc(x.uid)}</span>`;

        return `
          <tr>
            <td>${userLabel}</td>
            <td>${esc(x.device_id)}</td>
            <td>${tm(x.t_in)}${estBadge}</td>
            <td>${x.t_out ? tm(x.t_out) : '<span class="badge ok">Sedang berjalan</span>'}${x.t_out ? estBadge : ''}</td>
            <td class="mono num">${x.kwh != null ? x.kwh.toFixed(3) : '-'}</td>
            <td class="mono num">${x.t_out ? rp(x.cost) : 'berjalan'}</td>
            <td>${fmtReason(x)}</td>
          </tr>
        `;
      }).join('');
    },

    async load(isAdmin) {
      if (!isAdmin) return;
      try {
        const [cards, sessions, overview] = await Promise.all([
          api('/api/admin/cards'),
          api('/api/admin/sessions'),
          api('/api/overview'),
        ]);

        adminCards = cards || [];
        adminSessions = sessions || [];
        currentOverview = overview || null;

        if (overview?.tariff && $('#tarIn')) {
          $('#tarIn').value = overview.tariff;
        }

        // Last rejected card alert inside AdminView
        const rj = $('#rej');
        if (rj) {
          if (overview?.lastRejected) {
            rj.classList.remove('hide');
            rj.innerHTML = `
              <div class="row" style="flex: 1;">
                <span class="badge err">Kartu Ditolak</span>
                <span>Kartu terakhir ditolak pada sensor: <b class="mono">${esc(overview.lastRejected.uid)}</b> di <b>${esc(overview.lastRejected.dev)}</b></span>
              </div>
              <button type="button" class="btn sm pri" data-use="${esc(overview.lastRejected.uid)}">
                ${Kost.ICONS.edit || ''} <span>Daftarkan Kartu Ini</span>
              </button>
            `;
          } else {
            rj.classList.add('hide');
          }
        }

        this.renderCards();
        this.renderSessions();
      } catch (err) {
        console.error('Gagal memuat data admin:', err);
      }
    },
  };
})(window.Kost = window.Kost || {});
