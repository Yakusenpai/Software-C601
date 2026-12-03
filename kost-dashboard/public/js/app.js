(function (Kost) {
  'use strict';

  const {
    $, $$, esc, rp, tmClock, api, TABS, useTabRouter,
    AvailabilityView, ForecastView, HeatmapView, ChartsView, FacilitiesView, AdminView,
    Toast, Modal,
  } = Kost;

  let isAdmin = false;
  let autoSync = true;
  let activeTariff = 1352;
  let facs = [];
  let isOffline = false;
  let isPolling = false;

  // Mount views into #viewStage synchronously
  const stage = $('#viewStage');
  if (stage) {
    stage.innerHTML = [
      AvailabilityView.mount(),
      ForecastView.mount(),
      HeatmapView.mount(),
      ChartsView.mount(),
      FacilitiesView.mount(),
      AdminView.mount(),
    ].join('');
  }

  function renderSidebarNav(activeId) {
    const nav = $('#sidebarNav');
    if (!nav) return;
    nav.innerHTML = TABS.filter(t => !t.adminOnly || isAdmin).map(t => {
      const isAct = t.id === activeId;
      return `
        <button type="button" class="nav-btn ${isAct ? 'active' : ''}" data-tab="${t.id}" aria-current="${isAct ? 'page' : 'false'}">
          <span class="nav-icon">${t.icon}</span>
          <span class="nav-label">${esc(t.label)}</span>
        </button>
      `;
    }).join('');
  }

  const router = useTabRouter({
    isAdminGetter: () => isAdmin,
    onTabChange: (tabId, tabMeta) => {
      renderSidebarNav(tabId);
      if ($('#viewTitle') && tabMeta) {
        $('#viewTitle').textContent = tabMeta.title;
      }
      $$('.view-panel').forEach(panel => {
        panel.classList.toggle('hide', panel.dataset.view !== tabId);
      });

      // Lazy load / redraw active tab
      if (tabId === 'charts') {
        ChartsView.resize();
        ChartsView.loadLive();
      } else if (tabId === 'forecast') {
        ForecastView.load();
      } else if (tabId === 'heatmap') {
        HeatmapView.load();
      } else if (tabId === 'admin' && isAdmin) {
        AdminView.load(isAdmin);
      } else if (tabId === 'availability') {
        AvailabilityView.load();
      }
    },
  });

  // Router init
  router.initFromHash();

  // Sidebar / Mobile Navigation click handler
  $('#sidebarNav')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-tab]');
    if (btn) router.setTab(btn.dataset.tab);
  });

  // Theme Management (Auto / Light / Dark)
  const THEME_CYCLE = ['auto', 'light', 'dark'];
  const THEME_NAMES = { auto: 'Tema: Otomatis', light: 'Tema: Terang', dark: 'Tema: Gelap' };
  let curTheme = localStorage.getItem('kost_theme') || 'auto';

  function applyTheme(t) {
    curTheme = THEME_CYCLE.includes(t) ? t : 'auto';
    if (curTheme === 'auto') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', curTheme);
    }
    localStorage.setItem('kost_theme', curTheme);
    const btnTheme = $('#btnTheme');
    if (btnTheme) btnTheme.textContent = THEME_NAMES[curTheme];
    ForecastView.updateTheme();
    ChartsView.updateTheme();
  }

  $('#btnTheme')?.addEventListener('click', () => {
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(curTheme) + 1) % THEME_CYCLE.length];
    applyTheme(next);
  });

  // Sync / Offline status banner (PRD 11)
  function setConnectionStatus(connected) {
    const banner = $('#offlineBanner');
    if (!banner) return;
    if (!connected && !isOffline) {
      isOffline = true;
      banner.classList.remove('hide');
      Toast.warn('Koneksi ke server terputus. Menampilkan data tersimpan terakhir.');
    } else if (connected && isOffline) {
      isOffline = false;
      banner.classList.add('hide');
      Toast.ok('Koneksi ke server pulih kembali.');
    }
  }

  function markSynced() {
    const t = new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' });
    const info = $('#lastSyncInfo');
    if (info) {
      info.textContent = isOffline
        ? `Terputus (${t} WIB)`
        : `Sinkron: ${t} WIB`;
    }
  }

  function syncDevDropdowns(list) {
    const opts = '<option value="all">Semua fasum</option>' + list.map(f => `<option value="${esc(f.device_id)}">${esc(f.name)}</option>`).join('');
    ['#hmDev', '#fcDev', '#sessDevFilter'].forEach(id => {
      const el = $(id);
      if (!el) return;
      const cur = el.value;
      el.innerHTML = opts;
      if (cur && [...el.options].some(o => o.value === cur)) el.value = cur;
    });

    const sel = $('#selDev');
    if (sel) {
      const curSel = sel.value;
      sel.innerHTML = list.map(f => `<option value="${esc(f.device_id)}">${esc(f.name)}</option>`).join('');
      if (curSel && [...sel.options].some(o => o.value === curSel)) sel.value = curSel;
    }
  }

  async function loadOverview() {
    try {
      const o = await api('/api/overview');
      setConnectionStatus(true);
      facs = o.facilities || [];
      activeTariff = o.tariff || 1352;

      $('#kTar').textContent = rp(o.tariff);
      $('#kKwh').textContent = (o.today?.kwh || 0).toFixed(2);
      $('#kCost').textContent = rp(o.today?.cost || 0);

      const act = facs.filter(f => f.active);
      $('#kActive').textContent = act.length;
      if ($('#activeCountBadge')) {
        $('#activeCountBadge').textContent = `${act.length} aktif`;
        $('#activeCountBadge').className = 'badge ' + (act.length > 0 ? 'warn' : 'muted');
      }

      const tActive = $('#tActive');
      if (tActive) {
        tActive.innerHTML = act.map(f => `
          <tr>
            <td><strong>${esc(f.name)}</strong></td>
            <td class="mono">${esc(f.active.name || f.active.uid)}</td>
            <td>${tmClock(f.active.since)}</td>
            <td class="mono num">${f.active.kwh.toFixed(3)}</td>
          </tr>
        `).join('') || '<tr><td colspan="4" class="text-mute">Belum ada yang memakai. Tempel kartu RFID pada alat untuk memulai sesi.</td></tr>';
      }

      FacilitiesView.renderTable(facs, isAdmin);
      syncDevDropdowns(facs);
      return true;
    } catch (err) {
      setConnectionStatus(false);
      return false;
    }
  }

  function focusFacility(devId) {
    if (!devId) return;
    AvailabilityView.setFocusedDevice(devId);
    if ($('#selDev')) $('#selDev').value = devId;
    if ($('#hmDev')) $('#hmDev').value = devId;
    if ($('#fcDev')) $('#fcDev').value = devId;
    router.setTab('charts');
  }

  // Initialize View Events
  ForecastView.initEvents(() => activeTariff);
  HeatmapView.initEvents();
  ChartsView.initEvents(() => activeTariff);
  AdminView.initEvents({
    isAdminGetter: () => isAdmin,
    onTariffSaved: newTariff => {
      activeTariff = newTariff;
      ForecastView.resetSimTariff(newTariff);
      loadOverview();
      ForecastView.load();
    },
  });

  applyTheme(curTheme);

  // Global Delegated Click Handler
  document.addEventListener('click', async e => {
    const t = e.target;

    // Heatmap Pin
    if (t.classList?.contains('hm-cell') && t.dataset.d !== undefined) {
      HeatmapView.togglePin(+t.dataset.d, +t.dataset.h);
      return;
    }

    // Facility focus button
    const fBtn = t.closest('[data-focusdev]');
    if (fBtn) {
      focusFacility(fBtn.dataset.focusdev);
      return;
    }

    // Facility table row click
    const rowDev = t.closest('[data-rowdev]');
    if (rowDev && !t.closest('[data-edit]') && !t.dataset.edit) {
      focusFacility(rowDev.dataset.rowdev);
      return;
    }

    // Filter sessions by UID from card list
    if (t.dataset.filtersess) {
      if ($('#sessSearch')) $('#sessSearch').value = t.dataset.filtersess;
      AdminView.renderSessions();
      $('#tSess')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    // Use rejected UID
    if (t.dataset.use) {
      if ($('#cUid')) $('#cUid').value = t.dataset.use;
      $('#cName')?.focus();
      Toast.info(`UID ${t.dataset.use} telah disalin ke formulir pendaftaran.`);
      return;
    }

    // Fill unit for incomplete card
    if (t.dataset.fillunit) {
      if ($('#cUid')) $('#cUid').value = t.dataset.fillunit;
      if ($('#cName')) $('#cName').value = t.dataset.name || '';
      $('#cUnit')?.focus();
      return;
    }

    // Toggle card active/inactive
    if (t.dataset.tog) {
      const newStatus = t.dataset.a === '0';
      try {
        await api('/api/admin/cards/' + encodeURIComponent(t.dataset.tog), {
          method: 'PATCH',
          body: { active: newStatus },
        });
        Toast.ok(`Status kartu ${t.dataset.tog} berhasil diubah.`);
        AdminView.load(isAdmin);
      } catch (err) {
        Toast.err('Gagal mengubah status kartu.');
      }
      return;
    }

    // Delete card: REPLACED BROWSER CONFIRM WITH CUSTOM MODAL (PRD 11 & 14)
    if (t.dataset.del) {
      const uid = t.dataset.del;
      const cardName = t.dataset.name || 'penghuni';
      const confirmed = await Modal.confirm({
        title: 'Hapus Kartu RFID',
        message: `Apakah Anda yakin ingin menghapus kartu untuk <strong>${esc(cardName)}</strong> (UID: <code class="mono">${esc(uid)}</code>)? Tindakan ini tidak dapat dibatalkan.`,
        confirmText: 'Hapus Kartu',
        cancelText: 'Batal',
        confirmCls: 'danger',
      });

      if (confirmed) {
        try {
          await api('/api/admin/cards/' + encodeURIComponent(uid), { method: 'DELETE' });
          Toast.ok(`Kartu ${uid} berhasil dihapus.`);
          AdminView.load(isAdmin);
        } catch (err) {
          Toast.err('Gagal menghapus kartu.');
        }
      }
      return;
    }

    // Edit facility: REPLACED BROWSER PROMPT WITH CUSTOM MODAL (PRD 11 & 14)
    const editBtn = t.closest('[data-edit]');
    if (editBtn) {
      e.preventDefault();
      const devId = editBtn.dataset.edit;
      const f = facs.find(x => x.device_id === devId);
      if (!f) return;

      const res = await Modal.prompt({
        title: `Ubah Fasilitas: ${f.name}`,
        message: `Sesuaikan nama tampilan dan lokasi fisik perangkat <code class="mono">${esc(devId)}</code>.`,
        fields: [
          { id: 'facName', label: 'Nama Fasilitas', value: f.name, placeholder: 'Mis. Mesin Cuci Lt. 1', required: true },
          { id: 'facLoc', label: 'Lokasi Fasilitas', value: f.location || '', placeholder: 'Mis. Area Jemur Belakang' },
        ],
        confirmText: 'Simpan Perubahan',
      });

      if (res && res.facName) {
        try {
          await api('/api/admin/facilities/' + encodeURIComponent(devId), {
            method: 'PUT',
            body: { name: res.facName, location: res.facLoc },
          });
          Toast.ok(`Data fasilitas ${res.facName} berhasil diperbarui.`);
          await loadOverview();
          AvailabilityView.load();
        } catch (err) {
          Toast.err('Gagal memperbarui data fasilitas.');
        }
      }
    }
  });

  // Second Ticker for Clock & Countdown
  setInterval(() => {
    const now = Date.now();
    const clockEl = $('#clock');
    if (clockEl) {
      clockEl.textContent = new Date(now).toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }) + ' WIB';
    }
    AvailabilityView.tick(now);
  }, 1000);

  // Manual Refresh
  async function refreshAll() {
    const btn = $('#btnRefresh');
    if (btn) btn.textContent = 'Memuat...';
    try {
      await Promise.allSettled([
        loadOverview(),
        AvailabilityView.load(),
        ForecastView.load(),
        HeatmapView.load(),
        ChartsView.loadLive(),
        ChartsView.loadRecap(activeTariff),
        AdminView.load(isAdmin),
      ]);
      markSynced();
    } finally {
      if (btn) btn.textContent = 'Segarkan';
    }
  }

  $('#btnRefresh')?.addEventListener('click', refreshAll);

  // Auto-sync Toggle Button (PRD 11)
  $('#btnAutoSync')?.addEventListener('click', () => {
    autoSync = !autoSync;
    const dot = $('#syncDot');
    const label = $('#syncLabel');
    if (dot) dot.className = 'dot ' + (autoSync ? 'on' : 'warn');
    if (label) label.textContent = autoSync ? 'Otomatis 5 dtk' : 'Auto-sync Dijeda';
    Toast.info(autoSync ? 'Pembaruan otomatis diaktifkan (5 detik).' : 'Pembaruan otomatis dijeda.');
  });

  // Admin Mode Toggle
  function setAdmin(a) {
    isAdmin = a;
    $('#btnLogin')?.classList.toggle('hide', a);
    $('#btnLogout')?.classList.toggle('hide', !a);
    const who = $('#who');
    if (who) {
      who.textContent = a
        ? 'Mode Pemilik (Akses Penuh)'
        : 'Tampilan Publik (UID Disamarkan)';
    }
    renderSidebarNav(router.getActiveTab());
    if (!a && router.getActiveTab() === 'admin') {
      router.setTab('availability');
    }
    loadOverview();
    AvailabilityView.load();
    if (a) AdminView.load(true);
  }

  // Login Modal Handling (Accessible in-DOM modal, ESC key, Focus Trap)
  const loginModal = $('#loginModal');
  const fLogin = $('#fLogin');
  const lu = $('#lu');
  const lp = $('#lp');
  const lerr = $('#lerr');

  $('#btnLogin')?.addEventListener('click', () => {
    if (loginModal) {
      loginModal.classList.add('show');
      if (lerr) lerr.textContent = '';
      if (lu) {
        lu.value = '';
        lu.focus();
      }
      if (lp) lp.value = '';
    }
  });

  $('#lCancel')?.addEventListener('click', () => {
    loginModal?.classList.remove('show');
  });

  loginModal?.addEventListener('click', e => {
    if (e.target === loginModal) loginModal.classList.remove('show');
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (loginModal?.classList.contains('show')) {
        loginModal.classList.remove('show');
      } else {
        HeatmapView.clearPin();
      }
    }
  });

  fLogin?.addEventListener('submit', async e => {
    e.preventDefault();
    if (lerr) lerr.textContent = 'Memverifikasi...';
    try {
      const res = await api('/api/login', {
        method: 'POST',
        body: { username: lu.value, password: lp.value },
      });
      if (res.ok) {
        if (lp) lp.value = '';
        if (lerr) lerr.textContent = '';
        loginModal?.classList.remove('show');
        setAdmin(true);
        Toast.ok('Berhasil masuk sebagai pemilik kost.');
      } else {
        if (lerr) lerr.textContent = res.error || 'Username atau password salah.';
      }
    } catch (err) {
      if (lerr) lerr.textContent = err.detail || err.message || 'Gagal masuk. Periksa kembali kredensial Anda.';
    }
  });

  $('#btnLogout')?.addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
      setAdmin(false);
      Toast.info('Telah keluar dari mode pemilik.');
    } catch (err) {
      console.error('Logout error:', err);
    }
  });

  // Non-overlapping Safe Polling Loop (PRD 9)
  async function runPollingLoop() {
    if (isPolling) return;
    isPolling = true;

    try {
      if (autoSync && !document.hidden) {
        await Promise.allSettled([
          loadOverview(),
          AvailabilityView.load(),
          ChartsView.loadLive(),
        ]);
        markSynced();
      }
    } catch (_) {
      // Safe fallback handled in loadOverview
    } finally {
      isPolling = false;
      // Schedule next poll 5 seconds AFTER the current poll finishes
      setTimeout(runPollingLoop, 5000);
    }
  }

  // Background slow refresh (every 30s) for recap and forecasts
  setInterval(() => {
    if (autoSync && !document.hidden) {
      ChartsView.loadRecap(activeTariff);
      ForecastView.load();
      HeatmapView.load();
      if (isAdmin) AdminView.load(isAdmin);
    }
  }, 30000);

  // Initial Boot Sequence
  (async () => {
    try {
      const m = await api('/api/me');
      isAdmin = !!m.admin;
    } catch (_) {
      isAdmin = false;
    }
    setAdmin(isAdmin);
    await refreshAll();

    // Start controlled non-overlapping polling
    setTimeout(runPollingLoop, 5000);
  })();

})(window.Kost = window.Kost || {});
