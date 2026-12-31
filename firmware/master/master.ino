// =====================================================================
//  master.ino - ESP32 MASTER = GATEWAY (ESP-NOW <-> SD card <-> server)
//  Board: ESP32-C3 SuperMini -> pilih "ESP32C3 Dev Module", USB CDC On Boot: Enabled.
//         (Masih bisa dikompilasi untuk ESP32 Dev Module; pin otomatis dari config.h.)
//  Library: bawaan ESP32 (WiFi, HTTPClient, SD, SPI).
//  Tugas:
//   1. Terima data node via ESP-NOW, simpan ke SD (antrean append-only), baru kirim ACK.
//   2. Kirim antrean SD ke server (HTTP) secara bertahap; aman bila internet/server mati.
//   3. Tarik daftar kartu dari server, simpan di SD, dorong ke node.
//   4. Beri waktu (NTP) ke node lewat ACK.
//  Master tidak lagi menjadi dashboard / fasum (tidak butuh RC522, PZEM, relay).
// =====================================================================
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <SD.h>
#include <Wire.h>
#include <time.h>
#include "config.h"
#include "protocol.h"

#if defined(CONFIG_IDF_TARGET_ESP32C3) && (!defined(ARDUINO_USB_CDC_ON_BOOT) || !ARDUINO_USB_CDC_ON_BOOT)
#warning "ESP32-C3 SuperMini: aktifkan Tools > USB CDC On Boot: Enabled agar Serial Monitor lewat USB berfungsi."
#endif

#define LEWAT(t) ((long)(millis() - (t)) >= 0)

SPIClass sdSPI(SD_SPI_BUS);              // C3: FSPI (satu-satunya bus SPI), DevKit: HSPI
QueueHandle_t rxQ;
bool sdOk = false;

// daftar kartu (sumber: server)
uint8_t cardLen[MAX_CARDS]; uint8_t cardUid[MAX_CARDS][UID_MAX]; int nCards = 0; uint32_t cacheVer = 0;

struct NodeState {
  bool seen, push; unsigned long lastSeen, nextPush, lastPushEnd;
  uint32_t boot, reportedVer, recent[16]; uint8_t rIdx, pushIdx, pushTotal;
};
NodeState nodes[JML_NODE];

uint32_t cursor = 0;                       // posisi byte di /queue.log yang sudah terkirim ke server
unsigned long nextUpload = 0, nextCards = 0, lastPull = 0, uploadBackoff = 0, wifiRetryAt = 0, nextStat = 0;
bool wifiWas = false;

// diagnostik ESP-NOW (diisi dari callback, dicetak di loop)
volatile uint32_t dbgRx = 0, dbgDropLen = 0, dbgTxOk = 0, dbgTxFail = 0;
uint32_t dbgMacBad = 0; unsigned long nextMacLog = 0;

// ============================== Utilitas =============================
int hexv(char c) { if (c >= '0' && c <= '9') return c - '0'; if (c >= 'A' && c <= 'F') return c - 'A' + 10; if (c >= 'a' && c <= 'f') return c - 'a' + 10; return -1; }
int parseUid(const char* s, uint8_t* out) {          // "A1:B2:C3:D4" -> bytes, return panjang (0 = salah)
  memset(out, 0, UID_MAX); int n = 0;
  while (*s && n < UID_MAX) {
    int hi = hexv(s[0]), lo = hexv(s[1]); if (hi < 0 || lo < 0) return 0;
    out[n++] = hi * 16 + lo; s += 2;
    if (*s == ':') s++; else if (*s) return 0;
  }
  return (*s == 0) ? n : 0;
}
void uidStr(const uint8_t* u, uint8_t n, char* out) {
  out[0] = 0; for (uint8_t i = 0; i < n; i++) { char b[4]; snprintf(b, sizeof b, i ? ":%02X" : "%02X", u[i]); strcat(out, b); }
}
uint32_t epochNow() { time_t t = time(nullptr); return t > 1700000000 ? (uint32_t)t : 0; }
void setChannel(uint8_t ch) { esp_wifi_set_promiscuous(true); esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE); esp_wifi_set_promiscuous(false); }

// ======================= OLED SSD1306 128x64 I2C =====================
// Driver mandiri tanpa library eksternal (cukup <Wire.h> bawaan ESP32).
// Mendukung status Standby + Pop-up Tap In (1x kedip layar) & Tap Out (2x kedip layar).
static const uint8_t FONT5X7[][5] PROGMEM = {
  {0x00,0x00,0x00,0x00,0x00},{0x00,0x00,0x5F,0x00,0x00},{0x00,0x07,0x00,0x07,0x00},{0x14,0x7F,0x14,0x7F,0x14},
  {0x24,0x2A,0x7F,0x2A,0x12},{0x23,0x13,0x08,0x64,0x62},{0x36,0x49,0x55,0x22,0x50},{0x00,0x05,0x03,0x00,0x00},
  {0x00,0x1C,0x22,0x41,0x00},{0x00,0x41,0x22,0x1C,0x00},{0x14,0x08,0x3E,0x08,0x14},{0x08,0x08,0x3E,0x08,0x08},
  {0x00,0x50,0x30,0x00,0x00},{0x08,0x08,0x08,0x08,0x08},{0x00,0x60,0x60,0x00,0x00},{0x20,0x10,0x08,0x04,0x02},
  {0x3E,0x51,0x49,0x45,0x3E},{0x00,0x42,0x7F,0x40,0x00},{0x42,0x61,0x51,0x49,0x46},{0x21,0x41,0x45,0x4B,0x31},
  {0x18,0x14,0x12,0x7F,0x10},{0x27,0x45,0x45,0x45,0x39},{0x3C,0x4A,0x49,0x49,0x30},{0x01,0x71,0x09,0x05,0x03},
  {0x36,0x49,0x49,0x49,0x36},{0x06,0x49,0x49,0x29,0x1E},{0x00,0x36,0x36,0x00,0x00},{0x00,0x56,0x36,0x00,0x00},
  {0x08,0x14,0x22,0x41,0x00},{0x14,0x14,0x14,0x14,0x14},{0x00,0x41,0x22,0x14,0x08},{0x02,0x01,0x51,0x09,0x06},
  {0x32,0x49,0x79,0x41,0x3E},{0x7E,0x11,0x11,0x11,0x7E},{0x7F,0x49,0x49,0x49,0x36},{0x3E,0x41,0x41,0x41,0x22},
  {0x7F,0x41,0x41,0x22,0x1C},{0x7F,0x49,0x49,0x49,0x41},{0x7F,0x09,0x09,0x09,0x01},{0x3E,0x41,0x49,0x49,0x7A},
  {0x7F,0x08,0x08,0x08,0x7F},{0x00,0x41,0x7F,0x41,0x00},{0x20,0x40,0x41,0x3F,0x01},{0x7F,0x08,0x14,0x22,0x41},
  {0x7F,0x40,0x40,0x40,0x40},{0x7F,0x02,0x0C,0x02,0x7F},{0x7F,0x04,0x08,0x10,0x7F},{0x3E,0x41,0x41,0x41,0x3E},
  {0x7F,0x09,0x09,0x09,0x06},{0x3E,0x41,0x51,0x21,0x5E},{0x7F,0x09,0x19,0x29,0x46},{0x46,0x49,0x49,0x49,0x31},
  {0x01,0x01,0x7F,0x01,0x01},{0x3F,0x40,0x40,0x40,0x3F},{0x1F,0x20,0x40,0x20,0x1F},{0x3F,0x40,0x38,0x40,0x3F},
  {0x63,0x14,0x08,0x14,0x63},{0x07,0x08,0x70,0x08,0x07},{0x61,0x51,0x49,0x45,0x43},{0x00,0x7F,0x41,0x41,0x00},
  {0x02,0x04,0x08,0x10,0x20},{0x00,0x41,0x41,0x7F,0x00},{0x04,0x02,0x01,0x02,0x04},{0x40,0x40,0x40,0x40,0x40},
  {0x00,0x01,0x02,0x04,0x00},{0x20,0x54,0x54,0x54,0x78},{0x7F,0x48,0x44,0x44,0x38},{0x38,0x44,0x44,0x44,0x20},
  {0x38,0x44,0x44,0x48,0x7F},{0x38,0x54,0x54,0x54,0x18},{0x08,0x7E,0x09,0x01,0x02},{0x0C,0x52,0x52,0x52,0x3E},
  {0x7F,0x08,0x04,0x04,0x78},{0x00,0x44,0x7D,0x40,0x00},{0x20,0x40,0x44,0x3D,0x00},{0x7F,0x10,0x28,0x44,0x00},
  {0x00,0x41,0x7F,0x40,0x00},{0x7C,0x04,0x18,0x04,0x78},{0x7C,0x08,0x04,0x04,0x78},{0x38,0x44,0x44,0x44,0x38},
  {0x7C,0x14,0x14,0x14,0x08},{0x08,0x14,0x14,0x18,0x7C},{0x7C,0x08,0x04,0x04,0x08},{0x48,0x54,0x54,0x54,0x20},
  {0x04,0x3F,0x44,0x40,0x20},{0x3C,0x40,0x40,0x20,0x7C},{0x1C,0x20,0x40,0x20,0x1C},{0x3C,0x40,0x30,0x40,0x3C},
  {0x44,0x28,0x10,0x28,0x44},{0x0C,0x50,0x50,0x50,0x3C},{0x44,0x64,0x54,0x4C,0x44}
};

bool oledOk = false, oledPopup = false, oledBlinkInv = false;
uint8_t oledBlinkSisa = 0, oledBuf[1024];
uint16_t oledOnMs = 0, oledOffMs = 0;
unsigned long oledBlinkNext = 0, oledPopupUntil = 0, oledNextRefresh = 0;
char lastTapInfo[22] = "Belum ada tap";

void oledCmd(uint8_t c) {
  if (!oledOk) return;
  Wire.beginTransmission(OLED_I2C_ADDR);
  Wire.write(0x00); Wire.write(c);
  Wire.endTransmission();
}
void oledFlush() {
  if (!oledOk) return;
  for (uint8_t p = 0; p < 8; p++) {
    oledCmd(0xB0 + p); oledCmd(0x00); oledCmd(0x10);
    for (uint8_t c = 0; c < 128; c += 16) {
      Wire.beginTransmission(OLED_I2C_ADDR);
      Wire.write(0x40);
      Wire.write(&oledBuf[p * 128 + c], 16);
      Wire.endTransmission();
    }
  }
}
void oledClear() { memset(oledBuf, 0, sizeof oledBuf); }
void oledFillPage(uint8_t page, uint8_t val) { if (page < 8) memset(&oledBuf[page * 128], val, 128); }
void oledStr(uint8_t x, uint8_t page, const char* s, bool inv = false) {
  if (page >= 8) return;
  while (*s && x <= 122) {
    char ch = *s++;
    if (ch < 32 || ch > 122) ch = '?';
    for (uint8_t i = 0; i < 5; i++) {
      uint8_t b = pgm_read_byte(&FONT5X7[ch - 32][i]);
      oledBuf[page * 128 + x + i] = inv ? ~b : b;
    }
    oledBuf[page * 128 + x + 5] = inv ? 0xFF : 0x00;
    x += 6;
  }
}
void oledStr2x(uint8_t x, uint8_t page, const char* s) {
  if (page >= 7) return;
  while (*s && x <= 116) {
    char ch = *s++;
    if (ch < 32 || ch > 122) ch = '?';
    for (uint8_t i = 0; i < 5; i++) {
      uint8_t b = pgm_read_byte(&FONT5X7[ch - 32][i]);
      uint16_t w = 0;
      for (uint8_t bit = 0; bit < 8; bit++) if (b & (1 << bit)) w |= (3 << (bit * 2));
      oledBuf[page * 128 + x + i * 2] = oledBuf[page * 128 + x + i * 2 + 1] = (uint8_t)(w & 0xFF);
      oledBuf[(page + 1) * 128 + x + i * 2] = oledBuf[(page + 1) * 128 + x + i * 2 + 1] = (uint8_t)(w >> 8);
    }
    x += 12;
  }
}
void kedipOled(uint8_t n, uint16_t onMs, uint16_t offMs) {
  oledBlinkSisa = n; oledOnMs = onMs; oledOffMs = offMs;
  oledBlinkInv = false; oledBlinkNext = millis();
  oledCmd(0xA6);                                              // mulai dari normal display
}
void tampilStandbyOled() {
  if (!oledOk) return;
  oledClear();
  oledFillPage(0, 0xFF);
  oledStr(10, 0, "MASTER GATEWAY C3", true);
  int on = 0;
  for (int f = 0; f < JML_NODE; f++) if (nodes[f].seen && millis() - nodes[f].lastSeen < NODE_OFFLINE_MS) on++;
  char b[24];
  snprintf(b, sizeof b, "WiFi: %s (Ch %d)", WiFi.status() == WL_CONNECTED ? "OK" : "PUTUS", (int)WiFi.channel());
  oledStr(0, 2, b);
  snprintf(b, sizeof b, "Node: %d/%d  Kartu: %d", on, JML_NODE, nCards);
  oledStr(0, 3, b);
  snprintf(b, sizeof b, "SD: %s  Antrean: %s", sdOk ? "OK" : "ERR", (sdOk && SD.exists("/queue.log")) ? "ADA" : "0");
  oledStr(0, 5, b);
  oledStr(0, 7, lastTapInfo);
  oledFlush();
}
void tampilTapOled(bool tapIn, uint8_t fasum, const char* uid, float kwh) {
  snprintf(lastTapInfo, sizeof lastTapInfo, "%s F%u %s", tapIn ? "IN:" : "OUT:", fasum, uid);
  if (!oledOk) return;
  oledClear();
  oledFillPage(0, 0xFF);
  oledStr(tapIn ? 16 : 13, 0, tapIn ? ">> TAP IN - MULAI <<" : "<< TAP OUT - SELESAI >>", true);
  char b[24];
  snprintf(b, sizeof b, "%s F%u", tapIn ? "IN " : "OUT", fasum);
  oledStr2x(16, 2, b);
  snprintf(b, sizeof b, "UID: %.15s", uid);
  oledStr(0, 5, b);
  if (tapIn) snprintf(b, sizeof b, "Status: Sesi Aktif");
  else       snprintf(b, sizeof b, "Energi: %.4f kWh", kwh);
  oledStr(0, 7, b);
  oledFlush();
  oledPopup = true;
  oledPopupUntil = millis() + 4000UL;
  if (tapIn) kedipOled(1, 220, 0);                            // Tap In: blink layar 1x
  else       kedipOled(2, 160, 160);                          // Tap Out: blink layar 2x
}
void initOLED() {
  Wire.begin(PIN_OLED_SDA, PIN_OLED_SCL);
  Wire.setClock(400000);
  Wire.beginTransmission(OLED_I2C_ADDR);
  oledOk = (Wire.endTransmission() == 0);
  if (!oledOk) { Serial.println("[OLED] tidak terdeteksi pada I2C 0x3C"); return; }
  static const uint8_t initSeq[] = {
    0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0x8D, 0x14,
    0x20, 0x02, 0xA1, 0xC8, 0xDA, 0x12, 0x81, 0xCF, 0xD9, 0xF1,
    0xDB, 0x40, 0xA4, 0xA6, 0xAF
  };
  for (uint8_t i = 0; i < sizeof initSeq; i++) oledCmd(initSeq[i]);
  tampilStandbyOled();
  Serial.println("[OLED] SSD1306 128x64 siap.");
}
void jalankanOled() {
  if (!oledOk) return;
  if ((oledBlinkSisa || oledBlinkInv) && LEWAT(oledBlinkNext)) {
    if (oledBlinkInv) {
      oledCmd(0xA6); oledBlinkInv = false; oledBlinkNext = millis() + oledOffMs;
    } else if (oledBlinkSisa) {
      oledCmd(0xA7); oledBlinkInv = true; oledBlinkSisa--; oledBlinkNext = millis() + oledOnMs;
    }
  }
  if (oledPopup && LEWAT(oledPopupUntil)) {
    oledPopup = false;
    tampilStandbyOled();
    oledNextRefresh = millis() + 2000UL;
  } else if (!oledPopup && LEWAT(oledNextRefresh)) {
    oledNextRefresh = millis() + 2000UL;
    tampilStandbyOled();
  }
}

// =========================== SD CARD =================================
void simpanCursor() { File f = SD.open("/cursor.txt", FILE_WRITE); if (f) { f.print(cursor); f.close(); } }
void muatCursor() {
  cursor = 0;
  if (!SD.exists("/cursor.txt")) return;
  File f = SD.open("/cursor.txt", FILE_READ); if (!f) return;
  String s = f.readString(); f.close(); s.trim();
  cursor = (uint32_t)strtoul(s.c_str(), nullptr, 10);        // rusak -> 0 (kirim ulang; server membuang duplikat)
}

bool appendQueue(const char* line) {
  File f = SD.open("/queue.log", FILE_APPEND); if (!f) return false;
  size_t a = f.print(line), b = f.print(";OK\n"); f.close();
  return a == strlen(line) && b == 4;
}

void hitungCacheVer() { cacheVer = hashKartu(cardLen, cardUid, nCards); }

void simpanKartuSD() {                     // tulis .tmp (diakhiri "END"), lalu ganti file lama
  if (!sdOk) return;
  File f = SD.open("/cards.tmp", FILE_WRITE); if (!f) return;
  char b[32];
  for (int i = 0; i < nCards; i++) { uidStr(cardUid[i], cardLen[i], b); f.println(b); }
  f.println("END"); f.close();
  SD.remove("/cards.txt"); SD.rename("/cards.tmp", "/cards.txt");
}
void muatKartuSD() {                       // pulihkan juga dari .tmp bila mati listrik saat penggantian file
  const char* path = SD.exists("/cards.txt") ? "/cards.txt" : (SD.exists("/cards.tmp") ? "/cards.tmp" : nullptr);
  if (!path) return;
  File f = SD.open(path, FILE_READ); if (!f) return;
  uint8_t nl[MAX_CARDS]; uint8_t nu[MAX_CARDS][UID_MAX]; int n = 0; bool utuh = false;
  while (f.available()) {
    String l = f.readStringUntil('\n'); l.trim();
    if (l == "END") { utuh = true; break; }
    if (n >= MAX_CARDS) break;
    int len = parseUid(l.c_str(), nu[n]);
    if (len > 0) { nl[n] = len; n++; }
  }
  f.close();
  if (!utuh) { Serial.println("[SD] daftar kartu rusak/terpotong, diabaikan"); return; }
  memcpy(cardLen, nl, n); memcpy(cardUid, nu, (size_t)n * UID_MAX); nCards = n; hitungCacheVer();
  Serial.printf("[SD] %d kartu dimuat dari SD\n", nCards);
}

void initSD() {
  sdSPI.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS);
  sdOk = SD.begin(PIN_SD_CS, sdSPI, 4000000);
  if (!sdOk) { Serial.println("[SD] GAGAL inisialisasi (cek wiring/format FAT32). Master tidak akan meng-ACK node."); return; }
  muatCursor(); muatKartuSD();
  Serial.printf("[SD] OK, cursor=%lu\n", (unsigned long)cursor);
}

// ============================ SERVER =================================
bool tarikKartu() {
  lastPull = millis();
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient h; h.setConnectTimeout(2000); h.setTimeout(3000);
  if (!h.begin(String(SERVER_URL) + "/api/device/cards")) return false;
  h.addHeader("X-Device-Key", DEVICE_KEY);
  int code = h.GET();
  if (code != 200) { Serial.printf("[SERVER] cards HTTP %d\n", code); h.end(); return false; }
  String r = h.getString(); h.end();
  int i = r.indexOf("\"uids\":["); if (i < 0) return false;
  i += 8; int j = r.indexOf(']', i); if (j < 0) return false;
  uint8_t nl[MAX_CARDS]; uint8_t nu[MAX_CARDS][UID_MAX]; int n = 0, p = i;
  while (n < MAX_CARDS) {
    int a = r.indexOf('"', p); if (a < 0 || a >= j) break;
    int b = r.indexOf('"', a + 1); if (b < 0 || b > j) break;
    p = b + 1;
    int len = parseUid(r.substring(a + 1, b).c_str(), nu[n]);
    if (len > 0) { nl[n] = len; n++; }
  }
  uint32_t baru = hashKartu(nl, nu, n);
  if (baru != cacheVer || nCards != n) {
    memcpy(cardLen, nl, n); memcpy(cardUid, nu, (size_t)n * UID_MAX); nCards = n; cacheVer = baru;
    simpanKartuSD();
    for (int f = 0; f < JML_NODE; f++) nodes[f].lastPushEnd = 0;   // segera dorong kartu baru ke semua node
    Serial.printf("[SERVER] daftar kartu berubah: %d kartu\n", nCards);
  }
  return true;
}

void uploadStep() {
  if (!sdOk || !LEWAT(nextUpload)) return;
  nextUpload = millis() + 1000;
  if (WiFi.status() != WL_CONNECTED || !LEWAT(uploadBackoff) || !SD.exists("/queue.log")) return;
  File f = SD.open("/queue.log", FILE_READ); if (!f) return;
  if (cursor >= f.size()) { f.close(); SD.remove("/queue.log"); cursor = 0; simpanCursor(); return; }   // antrean kosong
  f.seek(cursor);
  String body = "{\"events\":["; int cnt = 0; uint32_t used = 0;
  while (f.available() && cnt < UPLOAD_BATCH) {
    String l = f.readStringUntil('\n');
    bool lengkap = l.endsWith(";OK");
    if (!f.available() && !lengkap) break;                 // baris terakhir belum selesai ditulis
    used += l.length() + 1;
    if (!lengkap) continue;                                // baris terpotong (mati listrik): lewati
    l.remove(l.length() - 3);
    if (cnt) body += ",";
    body += l; cnt++;
  }
  f.close();
  if (used == 0) return;
  if (cnt == 0) { cursor += used; simpanCursor(); return; }
  body += "]}";
  HTTPClient h; h.setConnectTimeout(2000); h.setTimeout(3000);
  if (!h.begin(String(SERVER_URL) + "/api/device/ingest")) { uploadBackoff = millis() + 5000; return; }
  h.addHeader("X-Device-Key", DEVICE_KEY); h.addHeader("Content-Type", "application/json");
  int code = h.POST(body); h.end();
  if (code == 200) { cursor += used; simpanCursor(); nextUpload = millis() + 100; }
  else if (code == 400) {                                  // format rusak: simpan ke rejected.log agar antrean tidak macet
    File r = SD.open("/rejected.log", FILE_APPEND); if (r) { r.println(body); r.close(); }
    cursor += used; simpanCursor();
    Serial.println("[SERVER] 400: batch dipindah ke /rejected.log");
  } else { Serial.printf("[SERVER] upload gagal (HTTP %d), coba lagi nanti\n", code); uploadBackoff = millis() + 5000; }
}

// ============================ ESP-NOW ================================
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
void onRecv(const esp_now_recv_info_t* info, const uint8_t* d, int len) { const uint8_t* mac = info->src_addr;
#else
void onRecv(const uint8_t* mac, const uint8_t* d, int len) {
#endif
  if (len < 2 || len > (int)sizeof(RxItem::data)) { dbgDropLen++; return; }
  RxItem it; memcpy(it.mac, mac, 6); it.len = len; memcpy(it.data, d, len);
  dbgRx++;
  xQueueSend(rxQ, &it, 0);                                 // jangan menyentuh SD/WiFi di callback
}

// status pengiriman (ACK / daftar kartu): GAGAL berarti peer tidak ada / channel beda / MAC salah
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 5, 0)       // core 3.3.x ke atas
void onSent(const esp_now_send_info_t*, esp_now_send_status_t st) {
#else
void onSent(const uint8_t*, esp_now_send_status_t st) {
#endif
  if (st == ESP_NOW_SEND_SUCCESS) dbgTxOk++; else dbgTxFail++;
}

bool macKosong(const uint8_t* m) { for (int i = 0; i < 6; i++) if (m[i]) return false; return true; }

void kirimAck(const uint8_t* mac, uint32_t boot, uint32_t seq) {
  PktAck a = { PROTO_VER, T_ACK, boot, seq, epochNow() };
  esp_now_send(mac, (const uint8_t*)&a, sizeof a);
}
bool sudahAda(NodeState& n, uint32_t seq) { for (int i = 0; i < 16; i++) if (n.recent[i] == seq) return true; return false; }

void prosesData(const RxItem& it) {
  if (it.len != sizeof(PktData)) { dbgDropLen++; return; }
  PktData p; memcpy(&p, it.data, sizeof p);
  if (p.ver != PROTO_VER || p.type != T_DATA || p.fasum < 1 || p.fasum > JML_NODE) { dbgDropLen++; return; }
  int f = p.fasum - 1;
  if (memcmp(it.mac, NODE_MAC[f], 6) != 0) {                // hanya terima dari MAC yang terdaftar
    dbgMacBad++;
    if (LEWAT(nextMacLog)) {                                // jangan banjiri Serial
      nextMacLog = millis() + 5000;
      Serial.printf("[ESP-NOW] DITOLAK: fasum%u mengirim dari %02X:%02X:%02X:%02X:%02X:%02X, tetapi NODE_MAC[%d] di config.h berbeda\n",
        p.fasum, it.mac[0], it.mac[1], it.mac[2], it.mac[3], it.mac[4], it.mac[5], f);
    }
    return;
  }
  NodeState& n = nodes[f];
  n.seen = true; n.lastSeen = millis(); n.reportedVer = p.cacheVer;
  if (p.boot != n.boot) { n.boot = p.boot; memset(n.recent, 0, sizeof n.recent); n.rIdx = 0; }
  if (sudahAda(n, p.seq)) { kirimAck(it.mac, p.boot, p.seq); return; }   // kiriman ulang: cukup ACK lagi
  if (!sdOk) return;                                        // belum tersimpan -> jangan ACK, node akan mengulang

  uint8_t ul = p.uidLen > UID_MAX ? UID_MAX : p.uidLen; char uid[32]; uidStr(p.uid, ul, uid);
  uint32_t ts = p.ts; uint8_t te = 0; if (!ts) { ts = epochNow(); te = 1; }   // te=1: waktu dari master (perkiraan)
  char line[300];
  snprintf(line, sizeof line,
    "{\"d\":\"fasum%u\",\"b\":%lu,\"s\":%lu,\"t\":%lu,\"te\":%u,\"k\":%u,\"r\":%u,\"u\":\"%s\",\"rl\":%u,\"v\":%.1f,\"a\":%.3f,\"w\":%.1f,\"ks\":%.5f}",
    p.fasum, (unsigned long)p.boot, (unsigned long)p.seq, (unsigned long)ts, te, p.kej, p.alasan, uid, p.relay, p.v, p.a, p.w, p.kwhSesi);
  if (!appendQueue(line)) { Serial.println("[SD] gagal menulis antrean"); return; }
  n.recent[n.rIdx++ & 15] = p.seq;
  kirimAck(it.mac, p.boot, p.seq);                          // ACK hanya SETELAH tersimpan di SD

  if (p.kej == K_DITOLAK) {
    Serial.printf("[NODE %u] kartu ditolak: %s\n", p.fasum, uid);
    nextUpload = 0;                                           // langsung kirim notifikasi ditolak ke server
    if (millis() - lastPull > 1500) nextCards = 0;            // segera cek apakah kartu baru sudah didaftarkan
  } else if (p.kej == K_MULAI || p.kej == K_SELESAI) {
    nextUpload = 0;                                           // langsung kirim perubahan sesi ke server
    tampilTapOled(p.kej == K_MULAI, p.fasum, uid, p.kwhSesi);
    Serial.printf("[NODE %u] %s %s  %.4f kWh\n", p.fasum, p.kej == K_MULAI ? "MULAI" : "SELESAI", uid, p.kwhSesi);
  }
}

// Dorong daftar kartu ke node yang daftarnya berbeda (dipecah, satu paket tiap 40 ms)
void kirimChunk(int f) {
  NodeState& n = nodes[f];
  PktCache c; memset(&c, 0, sizeof c);
  c.ver = PROTO_VER; c.type = T_CACHE; c.idx = n.pushIdx; c.total = n.pushTotal; c.cacheVer = cacheVer;
  int start = n.pushIdx * CACHE_PER_PKT, k = nCards - start;
  if (k < 0) k = 0;
  if (k > CACHE_PER_PKT) k = CACHE_PER_PKT;
  c.n = k;
  for (int i = 0; i < k; i++) { c.len[i] = cardLen[start + i]; memcpy(c.uid[i], cardUid[start + i], UID_MAX); }
  esp_now_send(NODE_MAC[f], (const uint8_t*)&c, sizeof c);
}
void jalankanPush() {
  for (int f = 0; f < JML_NODE; f++) {
    NodeState& n = nodes[f];
    if (!n.push) {
      if (n.seen && millis() - n.lastSeen < NODE_OFFLINE_MS && n.reportedVer != cacheVer && (n.lastPushEnd == 0 || millis() - n.lastPushEnd > 3000UL)) {
        n.push = true; n.pushIdx = 0; n.pushTotal = nCards ? (nCards + CACHE_PER_PKT - 1) / CACHE_PER_PKT : 1; n.nextPush = millis();
      }
    }
    if (n.push && LEWAT(n.nextPush)) {
      kirimChunk(f); n.pushIdx++; n.nextPush = millis() + 40;
      if (n.pushIdx >= n.pushTotal) { n.push = false; n.lastPushEnd = millis(); }
    }
  }
}

// ============================== WiFi =================================
void jagaWiFi() {
  bool c = (WiFi.status() == WL_CONNECTED);
  if (!c && LEWAT(wifiRetryAt)) {
    Serial.println("[WiFi] menyambung...");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS, ESPNOW_CHANNEL);       // kunci channel agar ESP-NOW tidak ikut berpindah
    wifiRetryAt = millis() + WIFI_COBA_ULANG_MS;
  }
  if (c && !wifiWas) {
    Serial.print("[WiFi] tersambung, IP: "); Serial.println(WiFi.localIP());
    if (WiFi.channel() != ESPNOW_CHANNEL)
      Serial.printf("[WiFi] !!! router memakai channel %d, tetapi ESPNOW_CHANNEL=%d. Node tidak akan terdengar. Kunci router ke channel %d atau ubah ESPNOW_CHANNEL.\n",
        (int)WiFi.channel(), ESPNOW_CHANNEL, (int)WiFi.channel());
    configTime(0, 0, "pool.ntp.org", "time.google.com");    // epoch UTC; server yang mengubah ke waktu lokal
    nextCards = 0;
  }
  wifiWas = c;
}

// ============================ SETUP/LOOP =============================
void setup() {
  pinMode(PIN_RELAY, OUTPUT); digitalWrite(PIN_RELAY, RELAY_AKTIF_HIGH ? LOW : HIGH);   // jaga-jaga bila relay masih terpasang
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT && (ARDUINO_USB_MODE == 1)
  Serial.setTxTimeoutMs(0);         // C3 tanpa kabel USB ke PC: jangan tertahan saat mencetak
#endif
  rxQ = xQueueCreate(32, sizeof(RxItem));
  initSD();
  initOLED();

  WiFi.mode(WIFI_STA);
#if TURUNKAN_TX_POWER
  WiFi.setTxPower(WIFI_POWER_8_5dBm);
#endif
  setChannel(ESPNOW_CHANNEL);
  if (esp_now_init() != ESP_OK) { Serial.println("[ESP-NOW] gagal init, restart"); delay(1000); ESP.restart(); }
  esp_now_set_pmk((const uint8_t*)ESPNOW_PMK_STR);
  for (int f = 0; f < JML_NODE; f++) {
    bool kosong = true; for (int i = 0; i < 6; i++) if (NODE_MAC[f][i]) kosong = false;
    if (kosong) continue;
    esp_now_peer_info_t pr = {};
    memcpy(pr.peer_addr, NODE_MAC[f], 6);
    pr.channel = 0; pr.ifidx = WIFI_IF_STA; pr.encrypt = ESPNOW_ENCRYPT;
    if (ESPNOW_ENCRYPT) memcpy(pr.lmk, ESPNOW_LMK_STR, 16);
    if (esp_now_add_peer(&pr) != ESP_OK) Serial.printf("[ESP-NOW] gagal menambah peer fasum%d\n", f + 1);
  }
  esp_now_register_recv_cb(onRecv);
  esp_now_register_send_cb(onSent);

  Serial.print("[MAC] master (isi ke MASTER_MAC): "); Serial.println(WiFi.macAddress());
  uint8_t self[6]; esp_wifi_get_mac(WIFI_IF_STA, self);
  if (memcmp(self, MASTER_MAC, 6) != 0) Serial.println("[CONFIG] !!! MASTER_MAC di config.h TIDAK sama dengan MAC board ini. Node akan membuang semua ACK dari master.");
  for (int f = 0; f < JML_NODE; f++) if (!macKosong(NODE_MAC[f]))
    Serial.printf("[CONFIG] fasum%d diharapkan dari %02X:%02X:%02X:%02X:%02X:%02X\n", f + 1,
      NODE_MAC[f][0], NODE_MAC[f][1], NODE_MAC[f][2], NODE_MAC[f][3], NODE_MAC[f][4], NODE_MAC[f][5]);

  WiFi.begin(WIFI_SSID, WIFI_PASS, ESPNOW_CHANNEL);
  wifiRetryAt = millis() + WIFI_COBA_ULANG_MS;
  Serial.println("Master (gateway) siap.");
}

void loop() {
  jalankanOled();
  jagaWiFi();
  RxItem it;
  while (xQueueReceive(rxQ, &it, 0) == pdTRUE) prosesData(it);
  jalankanPush();
  uploadStep();
  if (LEWAT(nextCards)) { nextCards = millis() + CARDS_POLL_MS; if (!tarikKartu()) nextCards = millis() + 15000UL; }

  if (LEWAT(nextStat)) {                                    // ringkasan tiap 30 dtk
    nextStat = millis() + 30000UL;
    int on = 0; for (int f = 0; f < JML_NODE; f++) if (nodes[f].seen && millis() - nodes[f].lastSeen < NODE_OFFLINE_MS) on++;
    Serial.printf("[STAT] node online=%d wifi=%s ch=%d waktu=%s kartu=%d antrean=%s | espnow rx=%lu tx_ok=%lu tx_gagal=%lu mac_salah=%lu paket_rusak=%lu\n", on,
      WiFi.status() == WL_CONNECTED ? "ok" : "putus", (int)WiFi.channel(), epochNow() ? "ok" : "belum", nCards, SD.exists("/queue.log") ? "ada" : "kosong",
      (unsigned long)dbgRx, (unsigned long)dbgTxOk, (unsigned long)dbgTxFail, (unsigned long)dbgMacBad, (unsigned long)dbgDropLen);
  }
}
