(function (Kost) {
  'use strict';

  const { $, esc } = Kost;

  Kost.FacilitiesView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-facilities" data-view="facilities">
          <section class="card" id="secFacs">
            <div class="card-head">
              <h2>Daftar fasilitas bersama</h2>
              <span class="text-xs-mute">Klik baris fasilitas untuk melihat grafik daya &amp; jam sibuk · PF lengkap di tab Kualitas Daya</span>
            </div>
            <div class="wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fasum</th>
                    <th>Lokasi</th>
                    <th>Status</th>
                    <th class="num">Daya</th>
                    <th class="num">Daya semu</th>
                    <th class="num">PF</th>
                    <th class="num">Tegangan</th>
                    <th class="num">Total kWh</th>
                    <th class="col-actions"></th>
                  </tr>
                </thead>
                <tbody id="tFac">
                  <tr><td colspan="9" class="text-mute">Memuat fasilitas...</td></tr>
                </tbody>
              </table>
            </div>
          </section>
        </section>
      `;
    },

    renderTable(facs, isAdmin) {
      const tbody = $('#tFac');
      if (!tbody) return;
      if (!facs || !facs.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-mute">Belum ada fasilitas terdaftar.</td></tr>';
        return;
      }

      tbody.innerHTML = facs.map(f => {
        const editBtn = isAdmin
          ? `<button type="button" class="btn sm ghost edit-fac-btn" data-edit="${esc(f.device_id)}" title="Ubah nama &amp; lokasi fasum">Ubah</button>`
          : '';

        return `
          <tr data-rowdev="${esc(f.device_id)}" class="row-click" title="Klik untuk memfokuskan grafik daya ${esc(f.name)}">
            <td><strong>${esc(f.name)}</strong></td>
            <td>${esc(f.location || '-')}</td>
            <td>
              <span class="dot ${f.online ? 'on' : ''}"></span>
              <span>${f.online ? 'Online' : 'Offline'}</span>
            </td>
            <td class="mono num">${f.p != null ? f.p.toFixed(0) + ' W' : '-'}</td>
            <td class="mono num">${f.s_va != null && f.rl ? f.s_va.toFixed(0) + ' VA' : '-'}</td>
            <td class="mono num">${f.pf != null ? `<span class="badge ${f.pf >= 0.95 ? 'ok' : f.pf >= 0.85 ? 'volt' : f.pf >= 0.7 ? 'warn' : 'err'}">${f.pf.toFixed(2)}</span>` : '-'}</td>
            <td class="mono num">${f.v != null && f.v > 0 ? f.v.toFixed(0) + ' V' : '-'}</td>
            <td class="mono num">${f.kwh != null ? f.kwh.toFixed(2) : '-'}</td>
            <td class="col-actions" onclick="event.stopPropagation()">${editBtn}</td>
          </tr>
        `;
      }).join('');
    },
  };
})(window.Kost = window.Kost || {});
