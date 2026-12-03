(function (Kost) {
  'use strict';

  // ==========================================================================
  // Kualitas Daya: Power Factor (cos φ), Daya Aktif P vs Daya Semu S,
  // dan proyeksi energi aktif (kWh) vs semu (kVAh) sampai akhir bulan.
  // Data: GET /api/power-quality?device_id=..&hours=..
  // ==========================================================================
  const { $, $$, esc, rp, css, api } = Kost;
  const NUM_FONT = "'JetBrains Mono', 'IBM Plex Mono', monospace";
  const UI_FONT = "'Space Grotesk', 'IBM Plex Sans', sans-serif";
  const LS_HOURS = 'kost_pq_hours';
  const LS_TARGET = 'kost_pq_target';

  let pqData = null;
  let trendChart = null;
  let projChart = null;
  let hours = 24;
  let targetPf = 0.95;
  let loading = false;

  const f = (n, d = 0) => (n === null || n === undefined || isNaN(n)) ? '-' : (+n).toFixed(d);
  const pfTxt = pf => (pf === null || pf === undefined) ? '—' : (+pf).toFixed(2);
  const pfCls = pf => pf === null || pf === undefined ? 'muted' : pf >= 0.95 ? 'ok' : pf >= 0.85 ? 'volt' : pf >= 0.7 ? 'warn' : 'err';
  const pfWord = pf => pf === null || pf === undefined ? 'Tidak ada beban' : pf >= 0.95 ? 'Sangat baik' : pf >= 0.85 ? 'Baik' : pf >= 0.7 ? 'Rendah' : 'Sangat rendah';
  const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (_) { /* abaikan */ } };

  // ---------- Gauge setengah lingkaran (PF 0..1) ----------
  const G = { cx: 130, cy: 112, r: 92 };
  function polar(pf, r = G.r) {
    const a = Math.PI * (1 - pf);                  // pf=0 -> kiri, pf=1 -> kanan
    return [G.cx + r * Math.cos(a), G.cy - r * Math.sin(a)];
  }
  function arc(a, b, r = G.r) {
    const [x1, y1] = polar(a, r), [x2, y2] = polar(b, r);
    return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  function gaugeSvg() {
    const ticks = [0, 0.25, 0.5, 0.7, 0.85, 1].map(t => {
      const [x1, y1] = polar(t, G.r + 7), [x2, y2] = polar(t, G.r + 13), [tx, ty] = polar(t, G.r + 25);
      return `<line class="g-tick" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke-width="1.2"/>
        <text class="g-tick-label" x="${tx.toFixed(1)}" y="${(ty + 3).toFixed(1)}" text-anchor="middle">${t === 0 || t === 1 ? t : String(t).replace(/^0/, '')}</text>`;
    }).join('');
    return `
      <svg class="pq-gauge" viewBox="0 -6 260 178" role="img" aria-labelledby="pqGaugeTitle">
        <title id="pqGaugeTitle">Penunjuk power factor</title>
        <path class="g-track" d="${arc(0, 1)}" stroke-width="14" fill="none" stroke-linecap="round"/>
        <path class="g-zone-low" d="${arc(0, 0.7)}" stroke-width="5" fill="none"/>
        <path class="g-zone-mid" d="${arc(0.7, 0.85)}" stroke-width="5" fill="none"/>
        <path class="g-zone-ok" d="${arc(0.85, 1)}" stroke-width="5" fill="none"/>
        <path id="pqGaugeFill" d="${arc(0, 0.0001)}" stroke="url(#pqGaugeGrad)" stroke-width="14" fill="none" stroke-linecap="round" opacity="0.9"/>
        <defs>
          <linearGradient id="pqGaugeGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#c7f36b"/>
          </linearGradient>
        </defs>
        ${ticks}
        <g id="pqNeedle" class="g-needle" style="transform-origin:${G.cx}px ${G.cy}px; transform: rotate(0deg)">
          <line x1="${G.cx}" y1="${G.cy}" x2="${G.cx - G.r + 20}" y2="${G.cy}" stroke-width="2.5" stroke-linecap="round"/>
        </g>
        <circle class="g-hub" cx="${G.cx}" cy="${G.cy}" r="5"/>
        <text class="g-value" id="pqGaugeVal" x="${G.cx}" y="${G.cy + 38}" text-anchor="middle">—</text>
        <text class="g-unit" x="${G.cx}" y="${G.cy + 54}" text-anchor="middle">COS φ · POWER FACTOR</text>
      </svg>`;
  }
  function setGauge(pf) {
    const v = pf === null || pf === undefined ? null : Math.max(0, Math.min(1, pf));
    const needle = $('#pqNeedle');
    if (needle) needle.style.transform = `rotate(${(v ?? 0) * 180}deg)`;
    const fill = $('#pqGaugeFill');
    if (fill) fill.setAttribute('d', arc(0, Math.max(0.0001, v ?? 0.0001)));
    if (fill) fill.style.opacity = v === null ? '0' : '0.9';
    const val = $('#pqGaugeVal');
    if (val) val.textContent = pfTxt(v);
  }

  // ---------- Segitiga daya P–Q–S ----------
  function setTriangle(p, q, s, phi) {
    const svg = $('#pqTri');
    if (!svg) return;
    if (!(p > 0) || q === null || q === undefined) {
      svg.innerHTML = `<text x="160" y="80" text-anchor="middle" class="l-phi" style="fill:var(--mute)">Segitiga daya muncul saat ada beban (P ≥ 3 W)</text>`;
      return;
    }
    const x0 = 24, y0 = 128, maxW = 250, maxH = 104;
    const k = Math.min(maxW / p, q > 0 ? maxH / q : Infinity);
    const xp = x0 + p * k, yq = y0 - q * k;
    const phiR = Math.atan2(q, p), rA = 30;
    const ax = x0 + rA * Math.cos(phiR), ay = y0 - rA * Math.sin(phiR);
    svg.innerHTML = `
      <polygon class="t-fill" points="${x0},${y0} ${xp.toFixed(1)},${y0} ${xp.toFixed(1)},${yq.toFixed(1)}"/>
      <line class="t-p" x1="${x0}" y1="${y0}" x2="${xp.toFixed(1)}" y2="${y0}" stroke-width="3" stroke-linecap="round"/>
      <line class="t-q" x1="${xp.toFixed(1)}" y1="${y0}" x2="${xp.toFixed(1)}" y2="${yq.toFixed(1)}" stroke-width="3" stroke-linecap="round"/>
      <line class="t-s" x1="${x0}" y1="${y0}" x2="${xp.toFixed(1)}" y2="${yq.toFixed(1)}" stroke-width="3" stroke-linecap="round"/>
      <path class="t-arc" d="M${x0 + rA} ${y0} A${rA} ${rA} 0 0 0 ${ax.toFixed(1)} ${ay.toFixed(1)}" stroke-width="1.5"/>
      <text class="l-phi" x="${x0 + rA + 6}" y="${y0 - 6}">φ ${f(phi, 1)}°</text>
      <text class="l-p" x="${((x0 + xp) / 2).toFixed(1)}" y="${y0 + 15}" text-anchor="middle">P ${f(p, 0)} W</text>
      <text class="l-q" x="${(xp + 6).toFixed(1)}" y="${((y0 + yq) / 2 + 4).toFixed(1)}" ${xp > 250 ? 'text-anchor="end" dx="-12"' : ''}>Q ${f(q, 0)} VAR</text>
      <text class="l-s" x="${((x0 + xp) / 2 - 8).toFixed(1)}" y="${((y0 + yq) / 2 - 8).toFixed(1)}" text-anchor="end">S ${f(s, 0)} VA</text>`;
  }

  // ---------- Agregasi kondisi langsung ----------
  function liveAggregate(list) {
    const loaded = (list || []).filter(d => d.online && d.pf !== null && d.p > 0);
    if (!loaded.length) {
      const any = (list || []).find(d => d.online);
      return { p: any ? (any.p ?? 0) : null, q: null, s: any ? any.s : null, pf: null, phi: null,
        v: any ? any.v : null, i: any ? any.i : null, load_pct: any ? any.load_pct : null, n: 0 };
    }
    if (loaded.length === 1) return { ...loaded[0], n: 1 };
    // Jumlah daya kompleks (asumsi semua beban induktif/lagging)
    const p = loaded.reduce((a, d) => a + d.p, 0);
    const q = loaded.reduce((a, d) => a + (d.q || 0), 0);
    const s = Math.sqrt(p * p + q * q);
    const pf = s > 0 ? p / s : null;
    const i = loaded.reduce((a, d) => a + (d.i || 0), 0);
    const vAvg = loaded.reduce((a, d) => a + (d.v || 0), 0) / loaded.length;
    return { p, q, s, pf, phi: pf ? Math.acos(pf) * 180 / Math.PI : null, v: vAvg, i, load_pct: null, n: loaded.length };
  }

  function chartTheme() {
    return {
      teal: css('--teal') || '#22d3ee',
      tealHi: css('--teal-hi') || '#7cf3ff',
      lime: css('--lime') || '#c7f36b',
      amber: css('--amber') || '#fcd34d',
      mute: css('--mute') || '#94a3b8',
      line: css('--line') || 'rgba(148,163,184,.14)',
      ink: css('--ink') || '#e2e8f0',
    };
  }

  function bucketLabel(ts) {
    const opt = hours > 24
      ? { timeZone: 'Asia/Jakarta', weekday: 'short', hour: '2-digit', minute: '2-digit' }
      : { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' };
    return new Date(ts).toLocaleString('id-ID', opt);
  }

  Kost.PowerView = {
    mount() {
      return `
        <section class="view-panel hide" id="view-power" data-view="power">

          <!-- 1. Kondisi langsung -->
          <section class="card" id="secPqLive">
            <div class="card-head">
              <div class="row">
                <h2>Power factor langsung</h2>
                <span class="badge muted" id="pqSrc" title="Sumber nilai PF">PF = P ÷ (V × I)</span>
              </div>
              <div class="row">
                <select id="pqDev" aria-label="Pilih fasum kualitas daya">
                  <option value="all">Semua fasum</option>
                </select>
                <span class="text-xs-mute" id="pqStamp">Memuat…</span>
              </div>
            </div>

            <div class="pq-top">
              <div class="pq-gauge-wrap">
                ${gaugeSvg()}
                <div class="row" style="justify-content:center">
                  <span class="badge muted" id="pqGaugeBadge">Menunggu data</span>
                </div>
                <div class="pq-gauge-label" id="pqGaugeNote">PF hanya bermakna saat relay menyala dan beban ≥ 3 W.</div>
              </div>

              <div class="pq-tri-wrap">
                <div class="pq-live-grid">
                  <div class="pq-cell c-p"><span class="chip">Daya aktif P</span><div class="v" id="pqP">-<small>W</small></div></div>
                  <div class="pq-cell c-s"><span class="chip">Daya semu S</span><div class="v" id="pqS">-<small>VA</small></div></div>
                  <div class="pq-cell c-q"><span class="chip">Daya reaktif Q</span><div class="v" id="pqQ">-<small>VAR</small></div></div>
                  <div class="pq-cell"><span class="chip">Sudut fasa φ</span><div class="v" id="pqPhi">-<small>°</small></div></div>
                  <div class="pq-cell"><span class="chip">Arus</span><div class="v" id="pqI">-<small>A</small></div></div>
                  <div class="pq-cell"><span class="chip">Tegangan</span><div class="v" id="pqV">-<small>V</small></div></div>
                </div>
                <svg class="pq-triangle" id="pqTri" viewBox="0 0 320 150" role="img" aria-label="Segitiga daya: P, Q, S"></svg>
                <div class="pq-load">
                  <div class="prog-head"><span id="pqLoadL">Beban relay (maks 10 A)</span><span class="mono" id="pqLoadR">-</span></div>
                  <div class="prog-track"><div class="prog-bar" id="pqLoadBar"></div></div>
                </div>
              </div>
            </div>

            <div class="pq-dev-list mt-8" id="pqDevList"></div>
          </section>

          <!-- 2. Tren P vs S + PF -->
          <section class="card" id="secPqTrend">
            <div class="card-head">
              <div class="row">
                <h2>Daya aktif vs daya semu</h2>
                <span class="badge muted" id="pqWinBadge">-</span>
              </div>
              <div class="tabs row" id="pqHours" role="tablist" aria-label="Rentang waktu">
                <button type="button" class="btn sm" data-h="1">1 jam</button>
                <button type="button" class="btn sm" data-h="6">6 jam</button>
                <button type="button" class="btn sm on" data-h="24">24 jam</button>
                <button type="button" class="btn sm" data-h="168">7 hari</button>
              </div>
            </div>

            <div class="fc-top">
              <div class="fc-stat">
                <small>PF rata-rata tertimbang</small>
                <b class="mono volt" id="pqAvg">-</b>
                <small id="pqAvgNote">ΣP·t ÷ ΣS·t saat berbeban</small>
              </div>
              <div class="fc-stat">
                <small>PF terendah / tertinggi</small>
                <b class="mono" id="pqMinMax">-</b>
                <small id="pqMinNote">Per sampel pembacaan</small>
              </div>
              <div class="fc-stat">
                <small>Waktu di bawah cos φ 0,85</small>
                <b class="mono" id="pqLowPct">-</b>
                <small id="pqLowNote">dari durasi berbeban</small>
              </div>
              <div class="fc-stat">
                <small>Energi aktif vs semu</small>
                <b class="mono lime" id="pqEnergy">-</b>
                <small id="pqEnergyNote">kWh ÷ kVAh pada rentang ini</small>
              </div>
            </div>

            <div id="pqTrendEmpty" class="empty-note hide">Belum ada pembacaan berbeban pada rentang ini. Pilih rentang lebih panjang atau tunggu fasum dipakai.</div>
            <div class="chart-container tall"><canvas id="cPq"></canvas></div>
            <div class="chart-note">
              <span class="pq-legend">
                <span><i class="sw-p"></i>P daya aktif (W)</span>
                <span><i class="sw-s"></i>S daya semu (VA)</span>
                <span><i class="sw-pf"></i>PF (sumbu kanan)</span>
              </span>
              <span class="mono" id="pqPointInfo">Arahkan/klik grafik untuk rincian</span>
            </div>
          </section>

          <!-- 3. Proyeksi akhir bulan -->
          <section class="card" id="secPqProj">
            <div class="card-head">
              <div class="row">
                <h2>Proyeksi daya aktif vs semu akhir bulan</h2>
                <span class="badge muted" id="pqMonth">-</span>
                <span class="badge warn hide" id="pqProjLim">Data PF terbatas</span>
              </div>
              <span class="text-xs-mute" id="pqProjBasis">Basis: tren kWh 7 hari × PF tertimbang 7 hari</span>
            </div>

            <div id="pqProjEmpty" class="empty-note hide">Proyeksi kVAh memerlukan pembacaan V/I/P berbeban dalam 7 hari terakhir.</div>

            <div class="fc-top">
              <div class="fc-stat">
                <small>Proyeksi energi aktif</small>
                <b class="mono volt" id="pqProjKwh">-</b>
                <small id="pqProjKwhNote">ditagih PLN (kWh)</small>
              </div>
              <div class="fc-stat">
                <small>Proyeksi energi semu</small>
                <b class="mono lime" id="pqProjKvah">-</b>
                <small id="pqProjKvahNote">beban ke jaringan (kVAh)</small>
              </div>
              <div class="fc-stat">
                <small>Proyeksi energi reaktif</small>
                <b class="mono" id="pqProjKvarh" style="color:var(--amber)">-</b>
                <small>bolak-balik, tidak jadi kerja (kVArh)</small>
              </div>
              <div class="fc-stat">
                <small>Rasio P ÷ S (cos φ acuan)</small>
                <b class="mono" id="pqProjPf">-</b>
                <small id="pqProjPfNote">tertimbang 7 hari</small>
              </div>
            </div>

            <div class="pq-ratio mb-10">
              <div class="prog-head"><span>Porsi daya aktif dalam daya semu (akhir bulan)</span><span class="mono" id="pqRatioPct">-</span></div>
              <div class="pq-ratio-bar" aria-hidden="true">
                <div class="pq-ratio-fill" id="pqRatioFill"></div>
                <div class="pq-ratio-text"><span id="pqRatioL">kWh</span><span id="pqRatioR">kVAh</span></div>
              </div>
              <div class="pq-legend">
                <span><i class="sw-p"></i>Energi aktif (kWh) — menjadi kerja mesin, ditagih</span>
                <span><i class="sw-q"></i>Selisih ke energi semu — arus tambahan karena beban induktif</span>
              </div>
            </div>

            <div class="chart-container"><canvas id="cPqProj"></canvas></div>
            <div class="chart-note">
              <span class="pq-legend">
                <span><i class="sw-p"></i>kWh aktual</span>
                <span><i class="sw-s"></i>kVAh aktual</span>
                <span style="opacity:.75">Batang pudar = proyeksi</span>
              </span>
              <span class="mono" id="pqProjPoint">Klik batang untuk rincian harian</span>
            </div>

            <div class="sim-box mt-8" style="display:block">
              <div class="pq-sim">
                <label for="pqTarget"><strong>Simulasi perbaikan PF</strong> — target cos φ: <b class="mono" id="pqTargetVal">0.95</b></label>
                <button type="button" class="btn sm ghost" id="pqTargetReset">Reset 0,95</button>
                <input id="pqTarget" type="range" min="0.80" max="1.00" step="0.01" value="0.95" aria-describedby="pqSimOut">
                <span class="text-xs-mute">0,80 — 1,00</span>
              </div>
              <p class="pq-note mt-8" id="pqSimOut">-</p>
            </div>

            <p class="pq-note mt-8">
              <b>Catatan tagihan:</b> golongan rumah tangga PLN (R-1) ditagih dari <b>kWh</b> (daya aktif), jadi proyeksi rupiah di tab
              Proyeksi &amp; Simulasi tidak berubah oleh PF. Denda kelebihan kVArh saat cos φ rata-rata &lt; 0,85 hanya berlaku untuk
              golongan besar (&gt; 200 kVA, mis. B-3/I-3/P-2). PF rendah tetap merugikan: untuk daya yang sama arus lebih besar,
              relay 10 A dan kabel lebih panas, dan kapasitas VA langganan kost lebih cepat penuh.
            </p>
          </section>
        </section>
      `;
    },

    initEvents() {
      hours = [1, 6, 24, 168].includes(+lsGet(LS_HOURS, 24)) ? +lsGet(LS_HOURS, 24) : 24;
      targetPf = Math.min(1, Math.max(0.8, +lsGet(LS_TARGET, 0.95) || 0.95));
      $$('#pqHours button').forEach(b => b.classList.toggle('on', +b.dataset.h === hours));
      if ($('#pqTarget')) $('#pqTarget').value = targetPf;

      const th = chartTheme();
      if (typeof Chart !== 'undefined') {
        trendChart = new Chart($('#cPq'), {
          type: 'line',
          data: {
            labels: [],
            datasets: [
              { label: 'P (W)', data: [], yAxisID: 'y', borderColor: th.teal, backgroundColor: th.teal + '26', fill: true, tension: 0.25, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, spanGaps: false },
              { label: 'S (VA)', data: [], yAxisID: 'y', borderColor: th.lime, backgroundColor: th.lime + '14', fill: '-1', tension: 0.25, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, spanGaps: false },
              { label: 'PF', data: [], yAxisID: 'y1', borderColor: th.tealHi, borderDash: [5, 4], tension: 0.2, pointRadius: 0, pointHoverRadius: 4, borderWidth: 1.5, fill: false, spanGaps: false },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'index', intersect: false },
            onHover: (evt, els) => this.describePoint(els),
            onClick: (evt, els) => this.describePoint(els),
            plugins: {
              legend: { display: false },
              tooltip: {
                titleFont: { family: UI_FONT }, bodyFont: { family: NUM_FONT, size: 11 },
                callbacks: {
                  label: c => c.dataset.yAxisID === 'y1'
                    ? ` PF ${c.parsed.y === null ? '—' : c.parsed.y.toFixed(3)}`
                    : ` ${c.dataset.label}: ${c.parsed.y === null ? '—' : c.parsed.y.toFixed(0)}`,
                },
              },
            },
            scales: {
              x: { ticks: { maxTicksLimit: 8, font: { family: NUM_FONT, size: 10.5 }, color: th.mute }, grid: { color: th.line } },
              y: { beginAtZero: true, title: { display: true, text: 'W / VA', color: th.mute, font: { family: NUM_FONT, size: 10 } }, ticks: { font: { family: NUM_FONT, size: 10.5 }, color: th.mute }, grid: { color: th.line } },
              y1: { position: 'right', min: 0, max: 1, title: { display: true, text: 'cos φ', color: th.mute, font: { family: NUM_FONT, size: 10 } }, ticks: { stepSize: 0.25, font: { family: NUM_FONT, size: 10.5 }, color: th.mute }, grid: { drawOnChartArea: false } },
            },
          },
        });

        projChart = new Chart($('#cPqProj'), {
          type: 'bar',
          data: {
            labels: [],
            datasets: [
              { label: 'kWh', data: [], backgroundColor: [], borderColor: th.teal, borderWidth: 1, borderRadius: 4 },
              { label: 'kVAh', data: [], backgroundColor: [], borderColor: th.lime, borderWidth: 1, borderRadius: 4 },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'index', intersect: false },
            onClick: (evt, els) => {
              if (!els.length || !pqData) return;
              const d = pqData.projection.daily[els[0].index];
              if (!d) return;
              $('#pqProjPoint').textContent = `${d.projected ? 'Proyeksi' : 'Aktual'} ${d.label}: ${f(d.kwh, 3)} kWh · ${f(d.kvah, 3)} kVAh · PF ${pfTxt(d.pf ?? d.pf_used)}${d.pf === null && !d.projected ? ' (acuan 7 hr)' : ''}`;
            },
            plugins: {
              legend: { display: false },
              tooltip: { titleFont: { family: UI_FONT }, bodyFont: { family: NUM_FONT, size: 11 } },
            },
            scales: {
              x: { ticks: { maxTicksLimit: 14, font: { family: NUM_FONT, size: 10.5 }, color: th.mute }, grid: { color: th.line } },
              y: { beginAtZero: true, ticks: { font: { family: NUM_FONT, size: 10.5 }, color: th.mute }, grid: { color: th.line } },
            },
          },
        });
      }

      $('#pqDev').onchange = () => this.load();
      $$('#pqHours button').forEach(b => {
        b.onclick = () => {
          hours = +b.dataset.h;
          lsSet(LS_HOURS, hours);
          $$('#pqHours button').forEach(x => x.classList.toggle('on', x === b));
          this.load();
        };
      });
      $('#pqTarget').oninput = () => {
        targetPf = +$('#pqTarget').value;
        lsSet(LS_TARGET, targetPf);
        this.renderSim();
      };
      $('#pqTargetReset').onclick = () => {
        targetPf = 0.95;
        $('#pqTarget').value = 0.95;
        lsSet(LS_TARGET, targetPf);
        this.renderSim();
      };
      $('#pqDevList').addEventListener('click', e => {
        const row = e.target.closest('[data-pqdev]');
        if (!row) return;
        const sel = $('#pqDev');
        sel.value = sel.value === row.dataset.pqdev ? 'all' : row.dataset.pqdev;
        this.load();
      });
    },

    setDevice(devId) {
      const sel = $('#pqDev');
      if (sel && [...sel.options].some(o => o.value === devId)) sel.value = devId;
    },

    describePoint(els) {
      if (!els || !els.length || !pqData) return;
      const pt = pqData.series[els[0].index];
      if (!pt) return;
      $('#pqPointInfo').textContent = pt.p === null
        ? `${bucketLabel(pt.ts)}: tidak ada data`
        : `${bucketLabel(pt.ts)} · P ${f(pt.p)} W · S ${f(pt.s)} VA · Q ${f(pt.q)} VAR · PF ${pfTxt(pt.pf)}`;
    },

    renderLive() {
      const d = pqData;
      const sel = $('#pqDev')?.value || 'all';
      const agg = liveAggregate(d.live);
      setGauge(agg.pf);
      const badge = $('#pqGaugeBadge');
      badge.textContent = agg.pf === null ? 'Tidak ada beban terukur' : `${pfWord(agg.pf)}${agg.pf < d.pf_ref_threshold ? ' · di bawah 0,85' : ''}`;
      badge.className = 'badge ' + pfCls(agg.pf);
      const w = d.window;
      $('#pqGaugeNote').textContent = agg.pf === null
        ? (w.pf_weighted !== null ? `Relay mati / beban < 3 W. PF rata-rata ${hours >= 168 ? '7 hari' : hours + ' jam'}: ${pfTxt(w.pf_weighted)}` : 'PF hanya bermakna saat relay menyala dan beban ≥ 3 W.')
        : (agg.n > 1 ? `Gabungan ${agg.n} fasum berbeban (jumlah daya kompleks)` : `φ ${f(agg.phi, 1)}° — arus tertinggal tegangan (beban induktif motor)`);

      $('#pqP').innerHTML = `${f(agg.p, 0)}<small>W</small>`;
      $('#pqS').innerHTML = `${f(agg.s, 0)}<small>VA</small>`;
      $('#pqQ').innerHTML = `${f(agg.q, 0)}<small>VAR</small>`;
      $('#pqPhi').innerHTML = `${agg.phi === null || agg.phi === undefined ? '-' : f(agg.phi, 1)}<small>°</small>`;
      $('#pqI').innerHTML = `${f(agg.i, 3)}<small>A</small>`;
      $('#pqV').innerHTML = `${agg.v ? f(agg.v, 1) : '-'}<small>V</small>`;
      setTriangle(agg.p, agg.q, agg.s, agg.phi);

      // Beban relay 10 A (per fasum); untuk gabungan tampilkan fasum terberat
      const heavy = (d.live || []).filter(x => x.load_pct !== null).sort((a, b) => b.load_pct - a.load_pct)[0];
      const pct = sel === 'all' ? (heavy?.load_pct ?? null) : (agg.load_pct ?? null);
      $('#pqLoadL').textContent = sel === 'all' && heavy ? `Beban relay terberat: ${heavy.name} (maks ${d.relay_max_a} A)` : `Beban relay (maks ${d.relay_max_a} A)`;
      $('#pqLoadR').textContent = pct === null ? '-' : `${f(pct, 1)}%`;
      const bar = $('#pqLoadBar');
      bar.style.width = (pct || 0) + '%';
      bar.className = 'prog-bar ' + (pct >= 90 ? 'err' : pct >= 70 ? 'warn' : '');

      const srcTxt = { pzem: 'PF terukur PZEM', hitung: 'PF = P ÷ (V × I)', campuran: 'PF terukur + dihitung' }[d.pf_source] || 'PF = P ÷ (V × I)';
      $('#pqSrc').textContent = srcTxt;
      $('#pqStamp').textContent = 'Diperbarui ' + new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';

      $('#pqDevList').innerHTML = sel === 'all' && (d.live || []).length
        ? ((d.live || []).map(x => `
          <div class="pq-dev" data-pqdev="${esc(x.device_id)}" role="button" tabindex="0" title="Fokuskan ${esc(x.name)}">
            <span><span class="dot ${x.online ? 'on' : ''}"></span><strong>${esc(x.name)}</strong>
              <span class="text-xs-mute mono"> · ${x.p !== null ? f(x.p) + ' W' : '-'} · ${x.s !== null ? f(x.s) + ' VA' : '-'}</span></span>
            <span class="badge ${pfCls(x.pf)}">PF ${pfTxt(x.pf)}</span>
            <span class="text-xs-mute">${x.pf === null ? (x.online ? 'tanpa beban' : 'offline') : esc(x.pf_label || '')}</span>
          </div>`).join(''))
        : '';
    },

    renderTrend() {
      const d = pqData, w = d.window;
      const span = hours >= 168 ? '7 hari' : `${hours} jam`;
      $('#pqWinBadge').textContent = `${span} · ${w.loaded_minutes >= 120 ? f(w.loaded_minutes / 60, 1) + ' jam' : f(w.loaded_minutes, 0) + ' mnt'} berbeban · grid ${d.bucket_min >= 60 ? d.bucket_min / 60 + ' jam' : d.bucket_min + ' mnt'}`;
      $('#pqAvg').textContent = pfTxt(w.pf_weighted);
      $('#pqAvgNote').textContent = w.pf_weighted === null ? 'Belum ada sampel berbeban' : `${pfWord(w.pf_weighted)} · ${w.loaded_samples} sampel berbeban`;
      $('#pqMinMax').textContent = w.pf_min === null ? '-' : `${pfTxt(w.pf_min)} / ${pfTxt(w.pf_max)}`;
      $('#pqLowPct').textContent = w.pct_below_ref === null ? '-' : `${f(w.pct_below_ref, 1)}%`;
      $('#pqLowPct').style.color = w.pct_below_ref > 50 ? 'var(--red)' : w.pct_below_ref > 15 ? 'var(--amber)' : '';
      $('#pqEnergy').textContent = w.kvah > 0 ? `${f(w.kwh, 3)} / ${f(w.kvah, 3)}` : '-';
      $('#pqEnergyNote').textContent = w.kvah > 0 ? `kWh ÷ kVAh · reaktif ${f(w.kvarh, 3)} kVArh` : 'kWh ÷ kVAh pada rentang ini';

      const hasLoad = w.loaded_samples > 0;
      $('#pqTrendEmpty').classList.toggle('hide', hasLoad);
      if (trendChart) {
        trendChart.data.labels = d.series.map(x => bucketLabel(x.ts));
        trendChart.data.datasets[0].data = d.series.map(x => x.p);
        trendChart.data.datasets[1].data = d.series.map(x => x.s);
        trendChart.data.datasets[2].data = d.series.map(x => x.pf);
        trendChart.update();
      }
    },

    renderProj() {
      const pj = pqData.projection;
      const hasPf = pj.pf_ref_7d !== null;
      $('#pqMonth').textContent = pj.month_label || '-';
      $('#pqProjEmpty').classList.toggle('hide', hasPf);
      const lim = $('#pqProjLim');
      lim.classList.toggle('hide', !hasPf || pj.ref_loaded_minutes >= 120);
      lim.textContent = `Data PF terbatas (${f(pj.ref_loaded_minutes, 0)} mnt berbeban)`;

      $('#pqProjKwh').textContent = `${f(pj.projected_kwh, 2)} kWh`;
      $('#pqProjKwhNote').textContent = `≈ ${rp(pj.projected_rupiah)} · sejauh ini ${f(pj.kwh_so_far, 2)} kWh`;
      $('#pqProjKvah').textContent = hasPf ? `${f(pj.projected_kvah, 2)} kVAh` : '-';
      $('#pqProjKvahNote').textContent = hasPf ? `sejauh ini ${f(pj.kvah_so_far, 2)} kVAh` : 'beban ke jaringan (kVAh)';
      $('#pqProjKvarh').textContent = hasPf ? `${f(pj.projected_kvarh, 2)} kVArh` : '-';
      $('#pqProjPf').textContent = hasPf ? pfTxt(pj.pf_ref_7d) : '-';
      $('#pqProjPf').style.color = hasPf ? `var(--${pj.pf_ref_7d >= 0.85 ? 'lime' : pj.pf_ref_7d >= 0.7 ? 'amber' : 'red'})` : '';
      $('#pqProjPfNote').textContent = hasPf ? `${pfWord(pj.pf_ref_7d)} · tertimbang 7 hari` : 'tertimbang 7 hari';

      const ratio = hasPf && pj.projected_kvah > 0 ? pj.projected_kwh / pj.projected_kvah : null;
      $('#pqRatioPct').textContent = ratio === null ? '-' : `${f(ratio * 100, 1)}% aktif · ${f((1 - ratio) * 100, 1)}% selisih`;
      $('#pqRatioFill').style.width = ratio === null ? '0%' : `${(ratio * 100).toFixed(1)}%`;
      $('#pqRatioL').textContent = ratio === null ? 'kWh' : `${f(pj.projected_kwh, 2)} kWh`;
      $('#pqRatioR').textContent = ratio === null ? 'kVAh' : `${f(pj.projected_kvah, 2)} kVAh`;

      if (projChart) {
        const th = chartTheme();
        projChart.data.labels = pj.daily.map(x => x.label);
        projChart.data.datasets[0].data = pj.daily.map(x => x.kwh);
        projChart.data.datasets[1].data = pj.daily.map(x => x.kvah);
        projChart.data.datasets[0].backgroundColor = pj.daily.map(x => th.teal + (x.projected ? '40' : 'cc'));
        projChart.data.datasets[1].backgroundColor = pj.daily.map(x => th.lime + (x.projected ? '33' : 'aa'));
        projChart.update();
      }
      this.renderSim();
    },

    renderSim() {
      if ($('#pqTargetVal')) $('#pqTargetVal').textContent = targetPf.toFixed(2);
      const out = $('#pqSimOut');
      if (!out || !pqData) return;
      const pj = pqData.projection, w = pqData.window;
      const p0 = pj.pf_ref_7d;
      if (p0 === null) {
        out.textContent = 'Simulasi aktif setelah ada pembacaan berbeban 7 hari terakhir.';
        return;
      }
      if (targetPf <= p0 + 0.005) {
        out.innerHTML = `PF acuan saat ini <b>${pfTxt(p0)}</b> sudah ≥ target ${targetPf.toFixed(2)} — tidak perlu koreksi.`;
        return;
      }
      const kvahNew = pj.projected_kwh / targetPf;
      const dKvah = pj.projected_kvah - kvahNew;
      const iDrop = (1 - p0 / targetPf) * 100;
      const lossDrop = (1 - (p0 / targetPf) ** 2) * 100;
      // Estimasi kapasitor kompensasi untuk daya rata-rata saat berbeban (rentang grafik terpilih)
      const pAvgW = w.loaded_minutes > 0 ? (w.kwh * 1000) / (w.loaded_minutes / 60) : null;
      const tan = x => Math.tan(Math.acos(x));
      const qc = pAvgW ? pAvgW * (tan(p0) - tan(targetPf)) : null;
      const vRef = 220, fHz = 50;
      const uF = qc ? (qc / (2 * Math.PI * fHz * vRef * vRef)) * 1e6 : null;
      out.innerHTML = `Jika cos φ naik dari <b>${pfTxt(p0)}</b> ke <b>${targetPf.toFixed(2)}</b>: energi semu akhir bulan turun
        <b>${f(pj.projected_kvah, 2)} → ${f(kvahNew, 2)} kVAh</b> (−${f(dKvah, 2)} kVAh), arus untuk daya yang sama turun ±<b>${f(iDrop, 1)}%</b>,
        rugi panas kabel (I²R) turun ±<b>${f(lossDrop, 1)}%</b>. Energi aktif tetap ${f(pj.projected_kwh, 2)} kWh (${rp(pj.projected_rupiah)}).
        ${qc ? `Perkiraan kapasitor kompensasi untuk beban rata-rata ${f(pAvgW, 0)} W: ±<b>${f(qc, 0)} VAR ≈ ${f(uF, 1)} µF</b> (220 V, 50 Hz) — estimasi edukatif; pemasangan harus oleh teknisi karena PF motor berubah per fase cuci.` : ''}`;
    },

    async load() {
      if (loading) return;
      loading = true;
      try {
        const dev = $('#pqDev')?.value || 'all';
        pqData = await api(`/api/power-quality?device_id=${encodeURIComponent(dev)}&hours=${hours}`);
        this.renderLive();
        this.renderTrend();
        this.renderProj();
      } catch (err) {
        console.error('Gagal memuat kualitas daya:', err);
      } finally {
        loading = false;
      }
    },

    // KPI atas: PF 24 jam semua fasum
    async loadKpi() {
      try {
        const r = await api('/api/power-quality?device_id=all&hours=24');
        const pf = r.window.pf_weighted;
        if ($('#kPf')) $('#kPf').textContent = pfTxt(pf);
        if ($('#kPfLbl')) $('#kPfLbl').textContent = pf === null ? 'belum ada beban' : pfWord(pf).toLowerCase();
      } catch (_) { /* biarkan nilai lama */ }
    },

    resize() {
      trendChart?.resize?.();
      projChart?.resize?.();
    },

    updateTheme() {
      const th = chartTheme();
      for (const ch of [trendChart, projChart]) {
        if (!ch?.options) continue;
        for (const ax of Object.values(ch.options.scales)) {
          if (ax.ticks) ax.ticks.color = th.mute;
          if (ax.title) ax.title.color = th.mute;
          if (ax.grid && ax.grid.drawOnChartArea !== false) ax.grid.color = th.line;
        }
      }
      if (trendChart?.data) {
        const ds = trendChart.data.datasets;
        ds[0].borderColor = th.teal; ds[0].backgroundColor = th.teal + '26';
        ds[1].borderColor = th.lime; ds[1].backgroundColor = th.lime + '14';
        ds[2].borderColor = th.tealHi;
        trendChart.update();
      }
      if (projChart?.data) {
        projChart.data.datasets[0].borderColor = th.teal;
        projChart.data.datasets[1].borderColor = th.lime;
        if (pqData) this.renderProj(); else projChart.update();
      }
    },
  };
})(window.Kost = window.Kost || {});
