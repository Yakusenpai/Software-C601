// Unduh SEKALI font Space Grotesk (+ JetBrains Mono 500/600) ke public/vendor/fonts
// agar tampilan dashboard identik dengan web expo Node Fasum dan tetap jalan tanpa internet.
// Jalankan di laptop yang terhubung internet:  npm run fetch-fonts
// Font berlisensi SIL Open Font License 1.1 (bebas dipakai & didistribusikan).
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'public', 'vendor', 'fonts');
const MIRRORS = [
  'https://cdn.jsdelivr.net/npm/@fontsource/{pkg}@5/files/{file}',
  'https://unpkg.com/@fontsource/{pkg}@5/files/{file}',
];
const WANT = [];
for (const subset of ['latin']) {
  for (const w of [400, 500, 600, 700]) WANT.push({ pkg: 'space-grotesk', file: `space-grotesk-${subset}-${w}-normal.woff2` });
  for (const w of [500, 600]) WANT.push({ pkg: 'jetbrains-mono', file: `jetbrains-mono-${subset}-${w}-normal.woff2` });
}

async function grab({ pkg, file }) {
  const dest = path.join(OUT, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return 'ada';
  for (const m of MIRRORS) {
    const url = m.replace('{pkg}', pkg).replace('{file}', file);
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) continue;
      fs.writeFileSync(dest, buf);
      return 'unduh';
    } catch (_) { /* coba mirror berikutnya */ }
  }
  return 'gagal';
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let ok = 0, fail = 0;
  for (const f of WANT) {
    const r = await grab(f);
    console.log(`${r.padEnd(6)} ${f.file}`);
    if (r === 'gagal') fail++; else ok++;
  }
  console.log(`\nSelesai: ${ok} berkas siap, ${fail} gagal. Muat ulang browser (Ctrl+F5).`);
  if (fail) {
    console.log('Bila gagal, dashboard tetap berfungsi memakai font cadangan lokal (IBM Plex Sans + JetBrains Mono).');
    process.exitCode = 1;
  }
})();
