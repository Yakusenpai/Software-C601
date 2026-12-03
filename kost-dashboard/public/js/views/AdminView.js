(function (Kost) {
  'use strict';

  const { $, esc, rp, tm, fmtReason, api, Toast, Modal, exportToCsv } = Kost;
  let adminCards = [];
  let adminSessions = [];
  let onTariffSavedCb = null;

  Kost.AdminView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-admin" data-view="admin">
          <div id="adminArea" class="admin-stack">
            <!-- RFID Cards Management Card -->
            <section class="card">
              <div class="card-head">
                <h2>Kelola kartu RFID &amp; penghuni</h2>
                <span class="text-xs-mute">Akses kendali relay fasilitas umum</span>
              </div>

              <form id="fAddCard" class="admin-form-row">
                <input id="cUid" placeholder="UID (mis. A1:B2:C3:D4)" required class="mono" autocomplete="off">
                <input id="cName" placeholder="Nama penghuni" required autocomplete="off">
                <input id="cUnit" placeholder="Kamar (wajib, mis. K-101)" required class="input-unit" autocomplete="off">
                <button type="submit" class="btn pri" id="cSave">Simpan kartu</button>
              </form>

              <div id="rej" class="hide rej-alert"></div>

              <div class="filter-bar">
                <div class="filter-search-wrap">
                  <input id="cardSearch" type="search" placeholder="Cari nama penghuni, kamar, atau UID...">
                </div>
                <div class="row">
                  <select id="cardStatusFilter" aria-label="Filter status kartu">
                    <option value="all">Semua kartu</option>
                    <option value="active">Aktif</option>
                    <option value="inactive">Nonaktif</option>
                    <option value="nounit">Belum isi kamar</option>
                  </select>
                  <span class="badge muted" id="cardCountInfo">0 kartu</span>
                </div>
              </div>

              <div class="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>UID</th>
                      <th>Nama</th>
                      <th>Kamar</th>
                      <th>Status</th>
                      <th class="col-actions">Tindakan</th>
                    </tr>
                  </thead>
                  <tbody id="tCards">
                    <tr><td colspan="5" class="text-mute">Memuat kartu...</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

            <!-- Tariff & Facility Setting Card -->
            <section class="card">
              <div class="card-head">
                <h2>Pengaturan tarif listrik</h2>
                <span class="text-xs-mute">Dasar kalkulasi biaya pemakaian fasum</span>
              </div>
              <form id="fTariff" class="admin-form-row">
                <div class="input-with-unit">
                  <input id="tarIn" type="number" step="1" min="100" placeholder="Tarif Rp/kWh" class="mono" required>
                  <span class="unit-addon">Rp/kWh</span>
                </div>
                <button type="submit" class="btn pri" id="tarSave">Simpan tarif</button>
              </form>
              <p class="text-mute mt-8">
                Tips: Untuk mengubah nama atau lokasi fasilitas (mis. Lt. 1 ke Lt. 2), klik tombol <b>Ubah</b> pada tab <b>Daftar Fasilitas</b>.
              </p>
            </section>

            <!-- Session History Card -->
            <section class="card">
              <div class="card-head">
                <div class="row">
                  <h2>Riwayat sesi pemakaian (100 terakhir)</h2>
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
            Toast.ok(`Kartu untuk ${name} (${unit}) berhasil disimpan.`);
            $('#cUid').value = '';
            $('#cName').value = '';
            $('#cUnit').value = '';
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

    renderCards() {
      const q = ($('#cardSearch')?.value || '').trim().toLowerCase();
      const stFilter = $('#cardStatusFilter')?.value || 'all';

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
        tbody.innerHTML = '<tr><td colspan="5" class="text-mute">Tidak ada kartu yang cocok dengan pencarian / filter.</td></tr>';
        return;
      }

      tbody.innerHTML = filtered.map(x => `
        <tr>
          <td class="mono"><strong>${esc(x.uid)}</strong></td>
          <td>${esc(x.name)}</td>
          <td>
            ${x.unit
              ? esc(x.unit)
              : `<button type="button" data-fillunit="${esc(x.uid)}" data-name="${esc(x.name)}" class="badge warn badge-btn">Isi kamar</button>`}
          </td>
          <td>
            <span class="badge ${x.active ? 'ok' : 'muted'}">${x.active ? 'Aktif' : 'Nonaktif'}</span>
          </td>
          <td class="col-actions">
            <div class="row">
              <button type="button" class="btn sm" data-tog="${esc(x.uid)}" data-a="${x.active}">
                ${x.active ? 'Nonaktifkan' : 'Aktifkan'}
              </button>
              <button type="button" class="btn sm ghost" data-filtersess="${esc(x.uid)}" title="Filter sesi kartu ini">
                Riwayat
              </button>
              <button type="button" class="btn sm danger" data-del="${esc(x.uid)}" data-name="${esc(x.name)}" title="Hapus kartu dari sistem">
                Hapus
              </button>
            </div>
          </td>
        </tr>
      `).join('');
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

        if (overview?.tariff && $('#tarIn')) {
          $('#tarIn').value = overview.tariff;
        }

        // Last rejected card banner
        const rj = $('#rej');
        if (rj) {
          if (overview?.lastRejected) {
            rj.classList.remove('hide');
            rj.innerHTML = `
              <span>Kartu terakhir ditolak: <b class="mono">${esc(overview.lastRejected.uid)}</b> pada fasum <b>${esc(overview.lastRejected.dev)}</b></span>
              <button type="button" class="btn sm" data-use="${esc(overview.lastRejected.uid)}">Pakai UID ini</button>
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
