// =====================================================================
//  config.h - KONFIGURASI (master + node). Isi sekali, salin file SAMA ke
//  folder master/ dan node_fasum/. Hanya FASUM_ID yang beda per node.
// =====================================================================
#pragma once

// ---------------------- WiFi (HANYA dipakai master) ------------------
#define WIFI_SSID      "NamaWiFiKos"
#define WIFI_PASS      "PasswordWiFi"

// ---------------------- Server dashboard (Node.js) -------------------
// IP laptop/PC/VPS yang menjalankan dashboard (cek dengan ipconfig), port 3000.
#define SERVER_URL     "http://10.249.219.26:3000"
#define DEVICE_KEY     "ganti-kunci-rahasia-ini"      // sama dengan DEVICE_KEY di server

// ---------------------------- ESP-NOW --------------------------------
// WAJIB: channel router DIKUNCI ke angka ini (bukan Auto) di pengaturan router.
#define ESPNOW_CHANNEL 1
#define ESPNOW_ENCRYPT 1                              // 1 = terenkripsi (disarankan). 0 hanya untuk uji awal
#define ESPNOW_PMK_STR "PMK-kos-ganti-16"             // TEPAT 16 karakter, ganti
#define ESPNOW_LMK_STR "LMK-kos-ganti-16"             // TEPAT 16 karakter, ganti

// MAC address (cetak dengan mac_finder.ino). Format {0xAA,0xBB,...}
// GANTI BOARD = GANTI MAC: catat ulang MAC tiap ESP32-C3 lalu isi di sini.
static const uint8_t MASTER_MAC[6] = {0x14, 0x63, 0x93, 0xC6, 0x78, 0x84};
#define JML_NODE 4
static const uint8_t NODE_MAC[JML_NODE][6] = {        // indeks 0..3 = fasum1..fasum4
  {0x14, 0x63, 0x93, 0xC6, 0x58, 0x0C},
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00},               // semua 0 = belum dipakai
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
};

// ------------------- ID fasum (UBAH PER NODE!) -----------------------
// "fasum1" .. "fasum4" (angka terakhir dipakai sebagai nomor node)
#define FASUM_ID       "fasum1"

// ------------------------------ Pin ----------------------------------
// Pin dipilih otomatis sesuai board yang dipilih di Arduino IDE.
#if defined(CONFIG_IDF_TARGET_ESP32C3)
// ===== ESP32-C3 SuperMini =====
// Arduino IDE: Board "ESP32C3 Dev Module", "USB CDC On Boot: Enabled" (WAJIB).
// Hindari GPIO2, GPIO8 (LED biru onboard), GPIO9 (tombol BOOT): pin strapping.
// RC522 (SPI / FSPI) - node.  Modul RC522 ke 3V3, JANGAN ke 5V. IRQ dibiarkan kosong.
#define PIN_RC522_SS    7
#define PIN_RC522_RST   3
#define PIN_RC522_SCK   4
#define PIN_RC522_MISO  5
#define PIN_RC522_MOSI  6
// Relay - node (master tidak memakai relay)
#define PIN_RELAY       0
#define RELAY_AKTIF_HIGH true
// PZEM-004T v3 (UART1) - node. Nama = pin di sisi ESP:
//   PIN_PZEM_RX (RX ESP) <- TX PZEM,  PIN_PZEM_TX (TX ESP) -> RX PZEM
#define PIN_PZEM_RX     20
#define PIN_PZEM_TX     21
#define PZEM_UART_NUM   1          // C3 hanya punya UART0 & UART1
// Buzzer aktif - node
#define PIN_BUZZER      1
#define BUZZER_AKTIF_HIGH true
// microSD - master. C3 hanya punya satu bus SPI (FSPI); master tidak memakai
// RC522, jadi microSD memakai pin SPI yang sama dengan node.
#define PIN_SD_CS       7
#define PIN_SD_SCK      4
#define PIN_SD_MISO     5
#define PIN_SD_MOSI     6
#define SD_SPI_BUS      FSPI
// OLED I2C 0.96" SSD1306 (128x64) 4-Pin (GND-VCC-SCL-SDA) - master
#define PIN_OLED_SCL    3
#define PIN_OLED_SDA    1
#define OLED_I2C_ADDR   0x3C

#else
// ===== ESP32 DevKit 30 pin (konfigurasi lama) =====
// RC522 (VSPI) - node
#define PIN_RC522_SS    5
#define PIN_RC522_RST   22
#define PIN_RC522_SCK   18
#define PIN_RC522_MISO  19
#define PIN_RC522_MOSI  23
// Relay - node (master tidak memakai relay)
#define PIN_RELAY       25
#define RELAY_AKTIF_HIGH true
// PZEM-004T v3 (UART2) - node
#define PIN_PZEM_RX     17
#define PIN_PZEM_TX     16
#define PZEM_UART_NUM   2
// Buzzer aktif - node (tidak terpasang di DevKit lama; -1 = tidak dipakai)
#define PIN_BUZZER      -1
#define BUZZER_AKTIF_HIGH true
// microSD (HSPI) - master
#define PIN_SD_CS       27
#define PIN_SD_SCK      14
#define PIN_SD_MISO     26
#define PIN_SD_MOSI     13
#define SD_SPI_BUS      HSPI
// OLED I2C 0.96" SSD1306 (128x64) 4-Pin (GND-VCC-SCL-SDA) - master
#define PIN_OLED_SCL    22
#define PIN_OLED_SDA    21
#define OLED_I2C_ADDR   0x3C
#endif

// Sebagian ESP32-C3 SuperMini gagal tersambung WiFi pada daya pancar penuh
// (desain antena). Bila master tidak pernah "[WiFi] tersambung", ubah ke 1.
// Berlaku juga untuk node (jangkauan ESP-NOW sedikit berkurang).
#define TURUNKAN_TX_POWER 1

// ------------------------ Interval waktu (ms) ------------------------
#define INTERVAL_KIRIM_MS        2000UL     // node: baca PZEM + kirim saat relay ON
#define INTERVAL_HEARTBEAT_MS    5000UL     // node: lapor hidup saat idle
#define INTERVAL_RC522_CEK_MS    1000UL
#define RC522_REINIT_SETELAH_MS  500UL
#define PZEM_TAHAN_MS            1000UL
#define TAP_JEDA_MS              1500UL
#define RETRY_MS                 1500UL     // node: kirim ulang MULAI/SELESAI sampai di-ACK
#define NODE_OFFLINE_MS          25000UL    // master: node dianggap offline
#define CARDS_POLL_MS            5000UL     // master: tarik daftar kartu dari server
#define UPLOAD_BATCH             10         // master: jumlah kejadian per kiriman ke server
#define WIFI_COBA_ULANG_MS       10000UL

// ---------------------- Pengaman sesi (node) -------------------------
#define MAX_WATT        2200.0f             // lewat ini 2x pembacaan berturut -> relay OFF
#define IDLE_WATT       5.0f                // di bawah ini dianggap tidak dipakai
#define IDLE_STOP_MS    (15UL * 60UL * 1000UL)   // tidak dipakai selama ini -> sesi otomatis berakhir
#define MAX_SESI_MS     (6UL * 3600UL * 1000UL)  // batas durasi satu sesi
#define PZEM_GAGAL_MS   15000UL             // PZEM tak terbaca selama ini -> relay OFF
