(function (Kost) {
  'use strict';

  const { $, esc, api } = Kost;
  let heatmapData = null;
  let pinnedCell = null;

  function describeCell(dIdx, hIdx) {
    if (!heatmapData) return '';
    const dayName = heatmapData.days[dIdx];
    const cell = heatmapData.matrix[dIdx]?.[hIdx] || { count: 0, norm: 0 };
    const curHr = String(hIdx).padStart(2, '0');
    const nextHr = String((hIdx + 1) % 24).padStart(2, '0');
    const perWeek = (cell.count / (heatmapData.weeks || 4)).toFixed(1);
    const density = cell.count === 0
      ? 'Lengang (belum ada sesi)'
      : (cell.norm >= 0.8 ? 'Jam puncak ramai' : (cell.norm >= 0.4 ? 'Cukup ramai' : 'Sepi'));
    return `${dayName} ${curHr}:00–${nextHr}:00 WIB · ${cell.count} pemakaian (${perWeek}x/minggu) · Status: ${density}`;
  }

  Kost.HeatmapView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-heatmap" data-view="heatmap">
          <section class="card" id="secHeatmap">
            <div class="card-head">
              <h2>Peta jam sibuk fasum (7 hari &times; 24 jam WIB)</h2>
              <div class="row">
                <select id="hmDev" aria-label="Filter fasum heatmap">
                  <option value="all">Semua fasum</option>
                </select>
                <select id="hmWeeks" aria-label="Rentang minggu heatmap">
                  <option value="2">2 minggu terakhir</option>
                  <option value="4" selected>4 minggu terakhir</option>
                  <option value="8">8 minggu terakhir</option>
                </select>
              </div>
            </div>

            <div class="hm-rec">
              <span id="hmNowStatus">Memeriksa kepadatan jam saat ini...</span>
              <span id="hmBestToday">Rekomendasi jam mencuci hari ini: <b>-</b></span>
            </div>

            <div class="hm-summary">
              <span>Paling ramai: <b id="hmBusy">-</b></span>
              <span>Paling sepi (06:00–22:00): <b id="hmQuiet">-</b></span>
              <span>Basis data: <b id="hmTotal">0 sesi valid</b></span>
            </div>

            <div class="wrap hm-scroll-wrap">
              <table class="hm-table" aria-label="Matriks jam sibuk 7 hari kali 24 jam">
                <thead id="hmHead"></thead>
                <tbody id="hmBody"></tbody>
              </table>
            </div>

            <div class="hm-inspector" id="hmInspector">
              <span id="hmTip">Arahkan atau ketuk sel pada matriks di atas untuk mengunci detail jam sibuk.</span>
              <button type="button" class="btn sm ghost hide" id="btnClearPin">Lepas kunci sel</button>
            </div>

            <div class="hm-foot">
              <div class="hm-legend">
                <span>Sepi (0)</span>
                <span class="hm-swatch hm-0" title="0 pemakaian"></span>
                <span class="hm-swatch hm-1" title="Kepadatan rendah"></span>
                <span class="hm-swatch hm-2" title="Kepadatan sedang"></span>
                <span class="hm-swatch hm-3" title="Kepadatan tinggi"></span>
                <span class="hm-swatch hm-4" title="Puncak pemakaian"></span>
                <span>Ramai (maks <span id="hmMax">0</span>)</span>
              </div>
              <span class="text-xs-mute">Garis tepi hijau menandai jam WIB saat ini</span>
            </div>
          </section>
        </section>
      `;
    },

    updatePinUI() {
      document.querySelectorAll('.hm-cell.pinned').forEach(el => el.classList.remove('pinned'));
      if (!pinnedCell) {
        $('#btnClearPin')?.classList.add('hide');
        return;
      }
      const el = document.querySelector(`.hm-cell[data-d="${pinnedCell.d}"][data-h="${pinnedCell.h}"]`);
      if (el) el.classList.add('pinned');
      $('#hmTip').textContent = 'Terkunci: ' + describeCell(pinnedCell.d, pinnedCell.h);
      $('#btnClearPin')?.classList.remove('hide');
    },

    clearPin() {
      pinnedCell = null;
      this.updatePinUI();
      if ($('#hmTip')) {
        $('#hmTip').textContent = 'Arahkan atau ketuk sel pada matriks di atas untuk mengunci detail jam sibuk.';
      }
    },

    togglePin(d, h) {
      if (pinnedCell && pinnedCell.d === d && pinnedCell.h === h) {
        pinnedCell = null;
      } else {
        pinnedCell = { d, h };
      }
      this.updatePinUI();
    },

    initEvents() {
      $('#hmWeeks').onchange = () => this.load();
      $('#hmDev').onchange = () => this.load();
      $('#btnClearPin').onclick = () => this.clearPin();

      document.addEventListener('mouseover', e => {
        if (pinnedCell) return;
        const cell = e.target.closest('.hm-cell');
        if (cell?.dataset?.hmtip) {
          $('#hmTip').textContent = cell.dataset.hmtip;
        }
      });

      document.addEventListener('focusin', e => {
        if (pinnedCell) return;
        const cell = e.target.closest('.hm-cell');
        if (cell?.dataset?.hmtip) {
          $('#hmTip').textContent = cell.dataset.hmtip;
        }
      });

      document.addEventListener('keydown', e => {
        const cell = e.target.closest('.hm-cell');
        if (cell && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          this.togglePin(+cell.dataset.d, +cell.dataset.h);
        }
      });
    },

    async load() {
      try {
        const w = $('#hmWeeks')?.value || 4;
        const dev = $('#hmDev')?.value || 'all';
        const h = await api(`/api/heatmap/peak-hours?weeks=${encodeURIComponent(w)}&device_id=${encodeURIComponent(dev)}`);
        heatmapData = h;

        $('#hmBusy').textContent = h.busiest ? h.busiest.label : 'Belum ada data';
        $('#hmQuiet').textContent = h.quietest ? h.quietest.label : '-';
        $('#hmTotal').textContent = `${h.total_sessions} sesi valid (${h.weeks} minggu)`;
        $('#hmMax').textContent = h.max_count;

        const wibNow = new Date(Date.now() + 7 * 3600000);
        const curDow = (wibNow.getUTCDay() + 6) % 7; // 0=Senin .. 6=Minggu
        const curHr = wibNow.getUTCHours();
        const todayRow = h.matrix[curDow] || [];
        const nowCell = todayRow[curHr] || { count: 0, norm: 0 };
        const nowState = nowCell.count === 0 ? 'Lengang' : (nowCell.norm >= 0.75 ? 'Ramai' : 'Sedang');

        $('#hmNowStatus').innerHTML = `Sekarang (<b>${esc(h.days[curDow])} ${String(curHr).padStart(2, '0')}:00 WIB</b>): <span class="badge ${nowCell.count === 0 ? 'ok' : (nowCell.norm >= 0.75 ? 'warn' : 'muted')}">${nowState} (${nowCell.count} sesi historis)</span>`;

        // Find quietest 3 slots during reasonable hours (06:00 - 21:00)
        const quietSlots = [];
        for (let hr = 6; hr <= 21; hr++) {
          quietSlots.push({ hr, count: todayRow[hr]?.count || 0 });
        }
        quietSlots.sort((a, b) => a.count - b.count || a.hr - b.hr);
        const best3 = quietSlots.slice(0, 3)
          .map(s => `${String(s.hr).padStart(2, '0')}:00 (${s.count}x)`)
          .join(', ');
        $('#hmBestToday').innerHTML = `Jam paling lengang hari ini (${esc(h.days[curDow])}): <b>${best3}</b>`;

        const hrs = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
        $('#hmHead').innerHTML = `
          <tr>
            <th class="hm-day">Hari</th>
            ${hrs.map((hr, idx) => `<th class="hm-hr ${idx === curHr ? 'now' : ''}">${hr}</th>`).join('')}
          </tr>
        `;

        $('#hmBody').innerHTML = h.days.map((dayName, dIdx) => {
          const row = h.matrix[dIdx] || [];
          const isToday = dIdx === curDow;
          const cells = hrs.map((hr, hIdx) => {
            const cell = row[hIdx] || { count: 0, norm: 0 };
            const n = cell.norm;
            const lvl = cell.count === 0 ? 0 : (n <= 0.33 ? 1 : (n <= 0.66 ? 2 : (n < 0.9 ? 3 : 4)));
            const isNow = isToday && hIdx === curHr;
            const tip = describeCell(dIdx, hIdx);
            return `
              <td>
                <div class="hm-cell hm-${lvl} ${isNow ? 'now-cell' : ''}"
                  tabindex="0"
                  role="button"
                  data-d="${dIdx}"
                  data-h="${hIdx}"
                  title="${esc(tip)}"
                  data-hmtip="${esc(tip)}">
                  ${cell.count || ''}
                </div>
              </td>
            `;
          }).join('');

          return `
            <tr>
              <th class="hm-day ${isToday ? 'today' : ''}">
                ${esc(dayName.slice(0, 3))}${isToday ? ' •' : ''}
              </th>
              ${cells}
            </tr>
          `;
        }).join('');

        this.updatePinUI();
      } catch (err) {
        console.error('Gagal memuat heatmap:', err);
      }
    },
  };
})(window.Kost = window.Kost || {});
