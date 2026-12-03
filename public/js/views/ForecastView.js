(function (Kost) {
  'use strict';

  const { $, rp, css, api } = Kost;
  let forecastChart = null;
  let forecastData = null;
  let simTariff = null;

  Kost.ForecastView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-forecast" data-view="forecast">
          <section class="card" id="secForecast">
            <div class="card-head">
              <div class="row">
                <h2>Proyeksi tagihan akhir bulan</h2>
                <span class="badge muted" id="fcMonth">-</span>
                <span class="badge warn hide" id="fcBadgeLim">Data terbatas</span>
              </div>
              <div class="row">
                <select id="fcDev" aria-label="Filter fasum proyeksi">
                  <option value="all">Semua fasum</option>
                </select>
                <span class="text-xs-mute" id="fcTariffInfo"></span>
              </div>
            </div>

            <div id="fcEmpty" class="empty-note hide">
              Belum ada sesi pemakaian valid (&ge; 60 detik) dalam 7 hari terakhir. Proyeksi akan dihitung otomatis setelah fasilitas digunakan.
            </div>

            <div class="fc-top">
              <div class="fc-stat">
                <small>Proyeksi tagihan akhir bulan</small>
                <b class="lead mono" id="fcProjRp">Rp0</b>
                <small id="fcProjKwh">0.00 kWh total proyeksi</small>
              </div>
              <div class="fc-stat">
                <small>Terpakai bulan ini sejauh ini</small>
                <b class="mono" id="fcSoFarRp">Rp0</b>
                <small id="fcSoFarKwh">0.00 kWh</small>
              </div>
              <div class="fc-stat">
                <small>Rata-rata tertimbang (7 hari)</small>
                <b class="mono" id="fcAvgDaily">0.000 kWh/hr</b>
                <small id="fcWindowNote">0 dari 7 hari aktif</small>
              </div>
            </div>

            <div class="sim-box">
              <div class="sim-controls">
                <label for="fcBudgetIn"><strong>Target anggaran/bln:</strong></label>
                <div class="stepper-group">
                  <button type="button" class="btn sm" id="btnBudgetDown" title="Kurangi Rp10.000">-10rb</button>
                  <input id="fcBudgetIn" type="number" min="10000" step="5000" value="75000" class="mono input-budget">
                  <button type="button" class="btn sm" id="btnBudgetUp" title="Tambah Rp10.000">+10rb</button>
                </div>
                <label for="fcSimTariff">Simulasi tarif (Rp/kWh):</label>
                <input id="fcSimTariff" type="number" min="100" step="10" class="mono w-tariff">
                <button type="button" class="btn sm ghost hide" id="btnResetSim">Reset tarif</button>
              </div>
              <div class="row">
                <span class="badge ok" id="fcBudgetStatus">Aman</span>
                <span class="text-xs-mute" id="fcQuotaAllowance"></span>
              </div>
            </div>

            <div class="prog-wrap">
              <div class="prog-head">
                <span id="fcProgLeft">Hari berjalan</span>
                <span id="fcProgRight">Sisa hari</span>
              </div>
              <div class="prog-track">
                <div class="prog-bar" id="fcProgBar"></div>
              </div>
            </div>

            <div class="chart-container">
              <canvas id="cForecast"></canvas>
            </div>

            <div class="chart-note">
              <span id="fcPointInfo">Klik atau arahkan titik grafik untuk rincian harian (kWh dan perkiraan biaya).</span>
              <span class="mono" id="fcRateCompare"></span>
            </div>
          </section>
        </section>
      `;
    },

    initEvents(getActiveTariff) {
      const savedBudget = +localStorage.getItem('kost_budget') || 75000;
      $('#fcBudgetIn').value = savedBudget;

      if (typeof Chart !== 'undefined') {
        const teal = css('--teal') || '#0f6b63';
        const amber = css('--amber') || '#b87100';
        const mute = css('--mute') || '#525e59';
        const line = css('--line') || '#d2d8d1';

        forecastChart = new Chart($('#cForecast'), {
          type: 'line',
          data: {
            labels: [],
            datasets: [
              {
                label: 'Aktual (kWh)',
                data: [],
                borderColor: teal,
                backgroundColor: teal + '22',
                tension: 0.15,
                pointRadius: 3,
                pointHoverRadius: 6,
                fill: true,
              },
              {
                label: 'Proyeksi (kWh)',
                data: [],
                borderColor: amber,
                borderDash: [5, 4],
                tension: 0,
                pointRadius: 3,
                pointHoverRadius: 6,
                fill: false,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'index', intersect: false },
            onClick: (evt, els) => {
              if (!els.length || !forecastData?.daily) return;
              const d = forecastData.daily[els[0].index];
              if (!d) return;
              const trf = simTariff || forecastData.tariff || getActiveTariff();
              $('#fcPointInfo').textContent = `${d.projected ? 'Proyeksi' : 'Aktual'} tanggal ${d.date}: ${d.kwh.toFixed(3)} kWh (~${rp(d.kwh * trf)})`;
            },
            plugins: {
              legend: {
                display: true,
                labels: {
                  boxWidth: 14,
                  font: { family: "'Space Grotesk', 'IBM Plex Sans', sans-serif", size: 12 },
                  color: css('--ink') || '#1c2321',
                },
              },
            },
            scales: {
              x: {
                ticks: {
                  maxTicksLimit: 14,
                  font: { family: "'JetBrains Mono', 'IBM Plex Mono', monospace", size: 11 },
                  color: mute,
                },
                grid: { color: line },
              },
              y: {
                beginAtZero: true,
                ticks: {
                  font: { family: "'JetBrains Mono', 'IBM Plex Mono', monospace", size: 11 },
                  color: mute,
                },
                grid: { color: line },
              },
            },
          },
        });
      }

      $('#fcDev').onchange = () => this.load();
      $('#fcBudgetIn').oninput = () => this.render();
      $('#btnBudgetDown').onclick = () => {
        $('#fcBudgetIn').value = Math.max(10000, (+($('#fcBudgetIn').value) || 75000) - 10000);
        this.render();
      };
      $('#btnBudgetUp').onclick = () => {
        $('#fcBudgetIn').value = (+($('#fcBudgetIn').value) || 75000) + 10000;
        this.render();
      };
      $('#fcSimTariff').oninput = () => {
        const v = +($('#fcSimTariff').value);
        simTariff = v > 0 ? v : null;
        this.render();
      };
      $('#btnResetSim').onclick = () => {
        simTariff = null;
        if (forecastData) $('#fcSimTariff').value = forecastData.tariff;
        this.render();
      };
    },

    resetSimTariff(newActiveTariff) {
      simTariff = null;
      if ($('#fcSimTariff')) $('#fcSimTariff').value = newActiveTariff;
    },

    render() {
      if (!forecastData) return;
      const f = forecastData;
      const trf = simTariff && simTariff > 0 ? simTariff : f.tariff;
      const isSim = simTariff && Math.abs(simTariff - f.tariff) >= 1;
      $('#btnResetSim')?.classList.toggle('hide', !isSim);

      const projRp = Math.round(f.projected_kwh * trf);
      const soFarRp = Math.round(f.kwh_so_far * trf);
      const budget = Math.max(1000, +($('#fcBudgetIn').value) || 75000);
      localStorage.setItem('kost_budget', String(budget));

      $('#fcMonth').textContent = f.month_label || 'Bulan berjalan';
      $('#fcTariffInfo').textContent = isSim
        ? `Simulasi ${rp(trf)}/kWh (aktif: ${rp(f.tariff)})`
        : `Tarif aktif ${rp(f.tariff)}/kWh`;

      // Confidence badge
      const lim = $('#fcBadgeLim');
      if (f.window_days_used > 0 && f.window_days_used < 3) {
        lim.textContent = `Belum cukup data untuk proyeksi akurat (${f.window_days_used}/7 hari aktif)`;
        lim.classList.remove('hide');
      } else if (f.window_days_used > 0 && f.window_days_used < 7) {
        lim.textContent = `Data terbatas (${f.window_days_used}/7 hari)`;
        lim.classList.remove('hide');
      } else if (f.day_of_month <= 2) {
        lim.textContent = 'Awal bulan (tren 7 hari lintas bulan)';
        lim.classList.remove('hide');
      } else {
        lim.classList.add('hide');
      }

      const hasHistory = f.window_days_used > 0 || f.kwh_so_far > 0;
      $('#fcEmpty')?.classList.toggle('hide', hasHistory);

      $('#fcProjRp').textContent = rp(projRp);
      $('#fcProjKwh').textContent = `${f.projected_kwh.toFixed(2)} kWh total proyeksi`;
      $('#fcSoFarRp').textContent = rp(soFarRp);
      $('#fcSoFarKwh').textContent = `${f.kwh_so_far.toFixed(2)} kWh`;
      $('#fcAvgDaily').textContent = `${f.avg_daily_weighted.toFixed(3)} kWh/hr`;
      $('#fcWindowNote').textContent = `${f.window_days_used} dari 7 hari aktif`;

      // Budget health comparison
      const ratio = projRp / budget;
      const stEl = $('#fcBudgetStatus');
      if (ratio > 1.05) {
        stEl.textContent = `Melebihi anggaran (${Math.round((ratio - 1) * 100)}% over)`;
        stEl.className = 'badge err';
      } else if (ratio >= 0.85) {
        stEl.textContent = 'Mendekati target anggaran';
        stEl.className = 'badge warn';
      } else {
        stEl.textContent = 'Aman di bawah anggaran';
        stEl.className = 'badge ok';
      }

      const sisaKwhBudget = Math.max(0, (budget - soFarRp) / trf);
      const kuotaPerHari = f.days_remaining > 0 ? (sisaKwhBudget / f.days_remaining).toFixed(3) : '0';
      $('#fcQuotaAllowance').textContent = f.days_remaining > 0
        ? `Sisa kuota: ${sisaKwhBudget.toFixed(2)} kWh (~${kuotaPerHari} kWh/hari sisa bulan)`
        : 'Hari terakhir bulan ini';

      // Day of month progress
      const pctMonth = Math.min(100, Math.round((f.day_of_month / f.days_in_month) * 100));
      $('#fcProgLeft').textContent = `Hari ke-${f.day_of_month} dari ${f.days_in_month} (${pctMonth}%)`;
      $('#fcProgRight').textContent = `${f.days_remaining} hari tersisa`;
      const pBar = $('#fcProgBar');
      if (pBar) {
        pBar.style.width = pctMonth + '%';
        pBar.className = 'prog-bar ' + (ratio > 1.05 ? 'err' : (ratio >= 0.85 ? 'warn' : ''));
      }

      // Update Chart.js dataset
      if (forecastChart && f.daily) {
        const labels = f.daily.map(d => d.label);
        const actuals = f.daily.map(d => (!d.projected ? d.kwh : null));
        const projected = f.daily.map(d => (d.projected ? d.kwh : null));

        // Connect the last actual point to the projected line
        const lastActIdx = actuals.findLastIndex(v => v !== null);
        if (lastActIdx >= 0 && lastActIdx + 1 < projected.length) {
          projected[lastActIdx] = actuals[lastActIdx];
        }

        forecastChart.data.labels = labels;
        forecastChart.data.datasets[0].data = actuals;
        forecastChart.data.datasets[1].data = projected;
        forecastChart.update();
      }

      if (isSim) {
        const origRp = Math.round(f.projected_kwh * f.tariff);
        const diff = projRp - origRp;
        const diffStr = diff >= 0 ? `+${rp(diff)}` : `-${rp(Math.abs(diff))}`;
        $('#fcRateCompare').textContent = `Selisih vs tarif aktif: ${diffStr}`;
      } else {
        $('#fcRateCompare').textContent = '';
      }
    },

    async load() {
      try {
        const dev = $('#fcDev')?.value || 'all';
        forecastData = await api('/api/forecast/monthly?device_id=' + encodeURIComponent(dev));
        if ($('#fcSimTariff') && !simTariff) {
          $('#fcSimTariff').value = forecastData.tariff;
        }
        this.render();
      } catch (err) {
        console.error('Gagal memuat proyeksi:', err);
      }
    },

    updateTheme() {
      if (!forecastChart?.options) return;
      const teal = css('--teal') || '#0f6b63';
      const amber = css('--amber') || '#b87100';
      const mute = css('--mute') || '#525e59';
      const line = css('--line') || '#d2d8d1';
      const ink = css('--ink') || '#1c2321';

      forecastChart.data.datasets[0].borderColor = teal;
      forecastChart.data.datasets[0].backgroundColor = teal + '22';
      forecastChart.data.datasets[1].borderColor = amber;

      if (forecastChart.options.plugins?.legend?.labels) {
        forecastChart.options.plugins.legend.labels.color = ink;
      }
      if (forecastChart.options.scales?.x) {
        forecastChart.options.scales.x.ticks.color = mute;
        forecastChart.options.scales.x.grid.color = line;
      }
      if (forecastChart.options.scales?.y) {
        forecastChart.options.scales.y.ticks.color = mute;
        forecastChart.options.scales.y.grid.color = line;
      }
      forecastChart.update();
    },
  };
})(window.Kost = window.Kost || {});
