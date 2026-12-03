(function (Kost) {
  'use strict';

  const { $, $$, rp, css, api } = Kost;
  let liveChart = null;
  let recapChart = null;
  let period = 'day';

  function mkChart(el, type, colorVar, onClickPoint) {
    if (typeof Chart === 'undefined') {
      return { data: { labels: [], datasets: [{ data: [] }] }, update() {}, resize() {} };
    }
    const c = css(colorVar) || '#0f6b63';
    const mute = css('--mute') || '#525e59';
    const line = css('--line') || '#d2d8d1';

    return new Chart(el, {
      type,
      data: {
        labels: [],
        datasets: [
          {
            data: [],
            borderColor: c,
            backgroundColor: c + (type === 'line' ? '22' : '99'),
            tension: 0.2,
            pointRadius: type === 'line' ? 2 : 0,
            pointHoverRadius: 5,
            fill: type === 'line',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        onClick: (evt, els, ch) => {
          if (els.length && onClickPoint) onClickPoint(els[0].index, ch);
        },
        plugins: { legend: { display: false } },
        scales: {
          x: {
            ticks: {
              maxTicksLimit: 8,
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

  Kost.ChartsView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-charts" data-view="charts">
          <div class="two" id="secCharts">
            <section class="card">
              <div class="card-head">
                <h2>Daya langsung (10 menit terakhir)</h2>
                <select id="selDev" aria-label="Pilih fasum grafik langsung"></select>
              </div>
              <div class="chart-container">
                <canvas id="cLive"></canvas>
              </div>
              <div class="chart-note">
                <span class="mono" id="liveNums">Belum ada data masuk</span>
                <span id="livePeakNote"></span>
              </div>
            </section>

            <section class="card">
              <div class="card-head">
                <h2>Rekap pemakaian</h2>
                <div class="tabs row">
                  <button type="button" data-p="day" class="btn sm on">Harian</button>
                  <button type="button" data-p="week" class="btn sm">Mingguan</button>
                  <button type="button" data-p="year" class="btn sm">Tahunan</button>
                </div>
              </div>
              <div class="chart-container">
                <canvas id="cRecap"></canvas>
              </div>
              <div class="chart-note">
                <span id="recapSummary">Total periode: 0.00 kWh</span>
                <span class="mono" id="recapPointInfo">Klik batang untuk detail</span>
              </div>
            </section>
          </div>
        </section>
      `;
    },

    initEvents(getActiveTariff) {
      liveChart = mkChart($('#cLive'), 'line', '--amber');
      recapChart = mkChart($('#cRecap'), 'bar', '--teal', (idx, ch) => {
        const lbl = ch.data.labels[idx];
        const val = ch.data.datasets[0].data[idx] || 0;
        $('#recapPointInfo').textContent = `${lbl}: ${val.toFixed(3)} kWh (${rp(val * getActiveTariff())})`;
      });

      $$('.tabs button[data-p]').forEach(b => {
        b.onclick = () => {
          $$('.tabs button[data-p]').forEach(x => x.classList.remove('on'));
          b.classList.add('on');
          period = b.dataset.p;
          this.loadRecap(getActiveTariff());
        };
      });

      $('#selDev').onchange = () => this.loadLive();
    },

    async loadLive() {
      const d = $('#selDev')?.value;
      if (!d) return;
      try {
        const r = await api('/api/live/' + encodeURIComponent(d));
        liveChart.data.labels = r.map(x => new Date(x.ts).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' }));
        liveChart.data.datasets[0].data = r.map(x => x.p);
        liveChart.update();

        const l = r[r.length - 1];
        $('#liveNums').textContent = l
          ? `${l.p.toFixed(0)} W · ${l.v > 0 ? l.v.toFixed(0) + ' V' : '-'} · ${l.i.toFixed(2)} A · PF ${l.pf != null ? l.pf.toFixed(2) : '—'}${l.s != null ? ' · ' + l.s.toFixed(0) + ' VA' : ''}`
          : 'Belum ada data masuk (10 menit terakhir)';

        if (r.length) {
          const maxP = Math.max(...r.map(x => x.p || 0));
          $('#livePeakNote').textContent = `Puncak 10 mnt: ${maxP.toFixed(0)} W (${r.length} sampel)`;
        } else {
          $('#livePeakNote').textContent = '';
        }
      } catch (err) {
        console.error('Gagal memuat grafik langsung:', err);
      }
    },

    async loadRecap(activeTariff = 1352) {
      try {
        const r = await api('/api/recap/' + period);
        recapChart.data.labels = r.map(x => x.k);
        recapChart.data.datasets[0].data = r.map(x => +x.kwh.toFixed(3));
        recapChart.update();

        const sumKwh = r.reduce((acc, x) => acc + (+x.kwh || 0), 0);
        $('#recapSummary').textContent = `Total ditampilkan: ${sumKwh.toFixed(2)} kWh (~${rp(sumKwh * activeTariff)})`;
      } catch (err) {
        console.error('Gagal memuat rekap:', err);
      }
    },

    resize() {
      liveChart?.resize?.();
      recapChart?.resize?.();
    },

    updateTheme() {
      const mute = css('--mute') || '#525e59';
      const line = css('--line') || '#d2d8d1';
      const teal = css('--teal') || '#0f6b63';
      const amber = css('--amber') || '#b87100';

      if (liveChart?.options) {
        liveChart.data.datasets[0].borderColor = amber;
        liveChart.data.datasets[0].backgroundColor = amber + '33';
        liveChart.options.scales.x.ticks.color = mute;
        liveChart.options.scales.x.grid.color = line;
        liveChart.options.scales.y.ticks.color = mute;
        liveChart.options.scales.y.grid.color = line;
        liveChart.update();
      }
      if (recapChart?.options) {
        recapChart.data.datasets[0].borderColor = teal;
        recapChart.data.datasets[0].backgroundColor = teal + '99';
        recapChart.options.scales.x.ticks.color = mute;
        recapChart.options.scales.x.grid.color = line;
        recapChart.options.scales.y.ticks.color = mute;
        recapChart.options.scales.y.grid.color = line;
        recapChart.update();
      }
    },
  };
})(window.Kost = window.Kost || {});
