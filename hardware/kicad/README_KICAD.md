# Proyek Desain PCB KiCad (1-Layer Non-Colliding & IPC-2221/2152 Safe) - Kost Dashboard v2

Folder ini berisi **2 desain PCB terpisah** dalam format asli **KiCad (`.kicad_pro`, `.kicad_pcb`, `.kicad_sch`, dan BOM `.csv`)** yang sudah diperbarui menjadi **1-Layer Murni (`B.Cu` Bottom Copper)**, diverifikasi secara geometris (**0 jalur bertabrakan / 0 DRC collisions**), serta mematuhi standar keamanan tegangan tinggi **IPC-2221**, kapasitas arus **IPC-2152**, dan isolasi diperkuat **IEC 60950-1 / IEC 62368-1**:

1. **`node_fasum/`** — **PCB Node Fasum 1-Layer (`B.Cu`, Ukuran 146mm × 100mm)**
   - **1-Layer Murni & Bebas Tabrakan:** Seluruh jalur tembaga berada di layer **`B.Cu` (Bottom Copper)** tanpa ada satu pun jalur yang saling bersilangan, bertabrakan, atau menabrak *pad* komponen lain (0 *vias*, 0 *jumper*).
   - **Standar Keamanan Jalur 220V AC (IPC-2152 & IPC-2221):**
     - **Jalur Beban Utama 10A / 2200W (`J_AC_IN` ↔ `F1` ↔ `K1` ↔ `J_AC_LOAD`):** Diperlebar menjadi **`5.0 mm`** (melebihi syarat IPC-2152 $4.64\text{ mm}$ untuk $\Delta T \le 20^\circ\text{C}$) serta dilengkapi **Jendela *Exposed Solder Mask* (`B.Mask` lebar `4.2 mm`)** agar jalur tembaga dapat dilapis timah tebal (*solder tinning*) atau kawat tembaga $1.5\text{ mm}^2$ sehingga mampu menahan arus hingga $>20\text{ A}$ tanpa panas.
     - **Jalur Suplai Modul & Sensing 220V (`F2`, `NTC1`, `RV1`, `PSU1`, `J_PZEM_AC`):** Diperlebar dari `1.2 mm` menjadi **`2.0 mm – 2.5 mm`**.
     - **Terminal Block Heavy-Duty Pitch `7.62 mm` (`TerminalBlock_2Pin_7.62mm_HV`):** Digunakan pada `J_AC_IN`, `J_AC_LOAD`, dan `J_PZEM_AC` dengan pad `3.6 mm × 3.6 mm` (drill `1.6 mm`), menjamin jarak bersih (*clearance*) antar fasa Line dan Netral $\ge 2.62\text{ mm}$ (memenuhi syarat **IPC-2221 $\ge 2.5\text{ mm}$** meskipun menggunakan jalur selebar `5.0 mm`).
     - **Isolasi Diperkuat (*Reinforced Insulation*) $\ge 6.0\text{ mm}$ & 4 Lubang *Milling Slot* (`Edge.Cuts`):** Jarak bersih antara jalur 220V AC dan jalur logika 5V/3.3V DC diverifikasi $\ge 6.0\text{ mm}$, ditambah **celah udara fisik (*Air-Gap Milling Slot* lebar `3.0 mm`)** termasuk tepat **di bawah bodi Relay `K1`** (`x=95..98, y=43..55`) dan **di bawah modul `HLK-5M05` (`PSU1`)** (`x=95..98, y=83..101`).
   - **Fleksibilitas Relay (Bisa Relay Tanam 16A ATAU Modul Relay Eksternal 30A):**
     - `K1` di-upgrade ke spesifikasi **Relay 16A 250VAC (`Relay_SPDT_16A_250VAC`, Omron G5LE-1 16A / SRD-16A)** dengan pad kontak HV `3.6 mm × 3.6 mm`.
     - Disediakan pula header 3-pin **`J_RELAY_EXT` (`Pin 1 = GPIO25_RELAY`, `Pin 2 = GND`, `Pin 3 = 5V_SYS`)** di zona DC sehingga Anda bebas memilih memakai **Relay Tanam `K1`** atau **Modul Relay Eksternal 10A/30A** tanpa mengubah kode program ESP32 (`RELAY_AKTIF_HIGH`).
   - **Sistem Triple-Fuse & Proteksi Surge:**
     - `F1` (`10A / 250VAC Slow-Blow 5×20mm`, jalur `5.0 mm` *exposed mask*): Proteksi jalur beban utama 2200W (`MAX_WATT` di `config.h`) menuju kontak `COM -> NO` Relay `K1`.
     - `F2` (`1A / 250VAC Slow-Blow 5×20mm`, jalur `2.5 mm`): Proteksi khusus jalur input AC modul converter `HLK-5M05` dan sensor tegangan `PZEM-004T`.
     - `NTC1` (`NTC 5D-9` Seri) + `RV1` (`MOV 10D471K` Paralel L-N): Penahan arus kejut (*inrush current*) dan penangkal petir/lonjakan induksi motor mesin cuci.
     - `F3` (`PTC Resettable Polyfuse 750mA`) + `D_OR1` (`1N5819` Schottky) + `C1` (`470µF/16V Low-ESR`): Proteksi otomatis jalur DC 5V serta pengaman saat mencolok kabel USB laptop.

2. **`master_gateway/`** — **PCB Master Gateway C3 + MicroSD FSPI 1-Layer (`B.Cu`, Ukuran 70mm × 60mm)**
   - **1-Layer Murni & Bebas Tabrakan:** Seluruh jalur tembaga berada di layer **`B.Cu` (Bottom Copper)** dengan topologi planar (0 persilangan, 0 *vias*, 0 tabrakan *pad*, jarak bersih antar jalur minimum `1.19 mm`).
   - **Mikrokontroler ESP32-C3 SuperMini (`U1`, 16-Pin):**
     - Menggunakan modul kompak **ESP32-C3 SuperMini** dengan protokol komunikasi WiFi + ESP-NOW yang tetap 100% kompatibel dengan `config.h` dan `master.ino`.
   - **Antarmuka Modul MicroSD (`J_SD`, Bus `FSPI`):**
     - Sesuai konfigurasi pin pada `config.h` & modul MicroSD 6-pin:
       - **CS (SS):** `GPIO 7` (dilengkapi resistor pull-up `R_SD1` `10kΩ` ke `3.3V`)
       - **SCK:** `GPIO 4`
       - **MISO:** `GPIO 5`
       - **MOSI:** `GPIO 6`
       - **VCC:** `5V_SYS` (menyuplai regulator onboard `AMS1117-3.3` pada modul MicroSD)
       - **GND:** `GND`
   - **Suplai Daya Langsung Colok Charger HP ke Port USB-C ESP32-C3 SuperMini:**
     - Tanpa terminal DC eksternal (`J_DC_IN`, `D1`, `F_DC1` dihapus): Anda cukup **mencolokkan kabel charger HP (USB Type-C) langsung ke port USB-C bawaan di atas board ESP32-C3 SuperMini**.
     - Pin `5V` dari C3 SuperMini otomatis menyuplai rel `5V_SYS` menuju kapasitor penyangga **`C1 (1000µF/16V Low-ESR)`**, kapasitor decoupling **`C2 (100nF Ceramic)`**, dan pin `VCC` modul MicroSD (`J_SD`).

---

## Cara Membuka & Mencetak PCB 1-Layer di KiCad (Versi 6 / 7 / 8)

1. Buka aplikasi **KiCad**.
2. Pilih **File → Open Project...** lalu pilih:
   - `d:\Capstone\kost-dashboard-v2-fixed\hardware\kicad\node_fasum\node_fasum.kicad_pro` untuk **Node Fasum**, atau
   - `d:\Capstone\kost-dashboard-v2-fixed\hardware\kicad\master_gateway\master_gateway.kicad_pro` untuk **Master Gateway**.
3. Klik ikon **Schematic Editor (Eeschema)** untuk melihat skematik lengkap (`.kicad_sch`), atau klik **PCB Editor (Pcbnew)** untuk membuka layout PCB (`node_fasum.kicad_pcb` / `master_gateway.kicad_pcb`).
   - Seluruh footprint dari library [`KostLib.pretty/`](file:///d:/Capstone/kost-dashboard-v2-fixed/hardware/kicad/KostLib.pretty) dan simbol dari [`KostLib.kicad_sym`](file:///d:/Capstone/kost-dashboard-v2-fixed/hardware/kicad/KostLib.kicad_sym) **sudah di-update dan tertanam langsung** di dalam file `.kicad_pcb` lengkap dengan tautan UUID `(path "/<symbol_uuid>")`, koordinat pad yang 100% identik, serta tabel library lokal (`fp-lib-table` & `sym-lib-table`).
   - Pastikan layer **`B.Cu` (Bottom Copper)** dan **`B.Mask` (Bottom Solder Mask)** aktif/tercentang pada panel **Layers** di sebelah kanan untuk melihat jalur tembaga dan jendela timah terbuka (*Exposed Solder Mask*) pada jalur 220V 10A.
4. Untuk mengekspor file **Gerber / PDF Cetak 1-Layer**:
   - Di dalam **PCB Editor**, klik menu **File → Plot...**.
   - Pilih layer **`B.Cu`** (jalur tembaga bawah), **`F.SilkS`** (label komponen atas), **`B.Mask`** (solder mask bawah dengan bukaan timah jalur 220V), dan **`Edge.Cuts`** (batas potong PCB & lubang *milling slot* isolasi).
   - Klik **Plot**, lalu klik **Generate Drill Files...** → **Generate Drill File**.
