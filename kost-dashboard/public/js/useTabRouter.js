(function (Kost) {
  'use strict';

  const ICONS = Kost.ICONS;

  Kost.TABS = [
    { id: 'availability', label: 'Ketersediaan', title: 'Status Ketersediaan & Estimasi Selesai', icon: ICONS.availability },
    { id: 'forecast', label: 'Proyeksi & Simulasi', title: 'Proyeksi Tagihan Akhir Bulan & Simulasi Anggaran', icon: ICONS.forecast },
    { id: 'heatmap', label: 'Peta Jam Sibuk', title: 'Peta Jam Sibuk Fasum (7 Hari × 24 Jam WIB)', icon: ICONS.heatmap },
    { id: 'charts', label: 'Grafik & Rekap', title: 'Daya Langsung & Rekap Pemakaian Energi', icon: ICONS.charts },
    { id: 'facilities', label: 'Daftar Fasilitas', title: 'Daftar Fasilitas & Sesi Aktif', icon: ICONS.facilities },
    { id: 'admin', label: 'Panel Pemilik', title: 'Panel Pemilik: Kartu RFID, Tarif, & Riwayat Sesi', icon: ICONS.admin, adminOnly: true },
  ];

  Kost.useTabRouter = function ({ onTabChange, isAdminGetter }) {
    let activeTab = 'availability';

    function getValidTab(tabId) {
      const found = Kost.TABS.find(t => t.id === tabId);
      if (!found) return 'availability';
      if (found.adminOnly && !isAdminGetter()) return 'availability';
      return found.id;
    }

    function setTab(tabId, updateHash = true) {
      const next = getValidTab(tabId);
      activeTab = next;
      if (updateHash && window.location.hash !== `#${next}`) {
        try {
          history.pushState(null, '', `#${next}`);
        } catch (_) {
          window.location.hash = next;
        }
      }
      const meta = Kost.TABS.find(t => t.id === activeTab);
      onTabChange(activeTab, meta);
    }

    function initFromHash() {
      const raw = (window.location.hash || '').replace(/^#/, '');
      setTab(raw || 'availability', false);
    }

    window.addEventListener('hashchange', () => {
      const raw = (window.location.hash || '').replace(/^#/, '');
      setTab(raw, false);
    });

    return {
      getActiveTab: () => activeTab,
      setTab,
      initFromHash,
      getVisibleTabs: () => Kost.TABS.filter(t => !t.adminOnly || isAdminGetter()),
    };
  };
})(window.Kost = window.Kost || {});
