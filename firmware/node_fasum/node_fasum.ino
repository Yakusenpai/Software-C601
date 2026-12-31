// =====================================================================
//  node_fasum.ino - ESP32 NODE FASUM (RFID + Relay + PZEM) lewat ESP-NOW
//  Board: ESP32-C3 SuperMini -> pilih "ESP32C3 Dev Module", USB CDC On Boot: Enabled.
//         (Masih bisa dikompilasi untuk ESP32 Dev Module; pin otomatis dari config.h.)
//  Library: MFRC522, PZEM004Tv30 (+ bawaan ESP32).
//  Node TIDAK memakai WiFi router. Semua komunikasi ke master lewat ESP-NOW.
//  Keputusan tap diambil dari daftar kartu (cache) yang didorong master.
// =====================================================================
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Preferences.h>
#include <SPI.h>
#include <MFRC522.h>
#include <HardwareSerial.h>
#include <PZEM004Tv30.h>
#include "config.h"
#include "protocol.h"

#if defined(CONFIG_IDF_TARGET_ESP32C3) && (!defined(ARDUINO_USB_CDC_ON_BOOT) || !ARDUINO_USB_CDC_ON_BOOT)
#error "ESP32-C3: aktifkan Tools > USB CDC On Boot: Enabled. Tanpa itu Serial memakai GPIO20/21 yang dipakai PZEM."
#endif

#define LEWAT(t) ((long)(millis() - (t)) >= 0)
#define CRIT_MAX 8                       // antrean MULAI/SELESAI yang belum di-ACK (tahan reboot)

MFRC522 rfid(PIN_RC522_SS, PIN_RC522_RST);
HardwareSerial PZEMSerial(PZEM_UART_NUM);   // C3: UART1, DevKit: UART2
PZEM004Tv30 pzem(PZEMSerial, PIN_PZEM_RX, PIN_PZEM_TX);
Preferences prefs;
QueueHandle_t rxQ;

static const uint8_t FASUM_NO = FASUM_ID[5] - '0';

// ------------------------------ Status -------------------------------
bool  relayOn = false, needAwal = false, recoverPending = false;
uint8_t sUid[UID_MAX], sLen = 0;
float kwhSesi = 0, eAwal = 0, recE = -1, vNow = 0, aNow = 0, wNow = 0;
int   overCount = 0;
uint32_t bootNo = 0, seqNo = 0;

unsigned long tMulai = 0, lastActive = 0, lastPzemOk = 0, pzemHoldUntil = 0, rfidReinitAt = 0, recoverSince = 0;
unsigned long nextSend = 0, nextHeartbeat = 0, nextRfidCheck = 0, nextTapPoll = 0, tapLockUntil = 0, nextRetry = 0;
bool rfidReinitPending = false;

// diagnostik ESP-NOW
volatile uint32_t dbgTxOk = 0, dbgTxFail = 0; uint32_t dbgRxAck = 0, dbgRxCache = 0, dbgRxAsing = 0;
unsigned long nextDbg = 0;

// waktu dari master (epoch dikirim lewat ACK)
bool epochOk = false; uint32_t epochBase = 0;
uint32_t tsNow() { return epochOk ? epochBase + millis() / 1000 : 0; }

// daftar kartu
uint8_t cardLen[MAX_CARDS]; uint8_t cardUid[MAX_CARDS][UID_MAX]; int nCards = 0; uint32_t cacheVerNode = 0;
uint8_t stLen[MAX_CARDS]; uint8_t stUid[MAX_CARDS][UID_MAX];
uint32_t stVer = 0; uint16_t stGot = 0; uint8_t stTotal = 0, stLast = 0;

// antrean MULAI/SELESAI
PktData crit[CRIT_MAX]; uint8_t nCrit = 0;

// ============================== Utilitas =============================
void cetakUid(const uint8_t* u, uint8_t n) { for (uint8_t i = 0; i < n; i++) Serial.printf("%s%02X", i ? ":" : "", u[i]); }

void setChannel(uint8_t ch) {
  esp_wifi_set_promiscuous(true);
  esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE);
  esp_wifi_set_promiscuous(false);
}

void setRelay(bool on) {
  relayOn = on;
  digitalWrite(PIN_RELAY, (on == RELAY_AKTIF_HIGH) ? HIGH : LOW);
  pzemHoldUntil = millis() + PZEM_TAHAN_MS;
  rfidReinitAt = millis() + RC522_REINIT_SETELAH_MS;
  rfidReinitPending = true;
}

// ============================== BUZZER ===============================
// Pola bunyi tanpa delay(): n bunyi, masing-masing onMs, jeda offMs.
uint8_t bzSisa = 0; uint16_t bzOn = 0, bzOff = 0; bool bzNyala = false; unsigned long bzNext = 0;
void buzzerPin(bool on) {
#if PIN_BUZZER >= 0
  digitalWrite(PIN_BUZZER, (on == BUZZER_AKTIF_HIGH) ? HIGH : LOW);
#endif
}
void bunyi(uint8_t n, uint16_t onMs, uint16_t offMs) {
  bzSisa = n; bzOn = onMs; bzOff = offMs; bzNyala = false; bzNext = millis(); buzzerPin(false);
}
void jalankanBuzzer() {
  if (!bzSisa && !bzNyala) return;
  if (!LEWAT(bzNext)) return;
  if (bzNyala) { buzzerPin(false); bzNyala = false; bzNext = millis() + bzOff; }
  else if (bzSisa) { buzzerPin(true); bzNyala = true; bzSisa--; bzNext = millis() + bzOn; }
}
// Arti bunyi:
#define BUNYI_SIAP()     bunyi(1, 60, 0)      // node selesai boot
#define BUNYI_MULAI()    bunyi(1, 150, 0)     // kartu diterima, relay ON
#define BUNYI_SELESAI()  bunyi(2, 100, 100)   // sesi diakhiri dengan tap
#define BUNYI_DITOLAK()  bunyi(1, 700, 0)     // kartu tidak terdaftar / fasum dipakai orang lain
#define BUNYI_OTOMATIS() bunyi(3, 250, 150)   // sesi diputus otomatis (idle, timeout, daya lebih, PZEM)

// ============================== RC522 ================================
void initRC522() { rfid.PCD_Init(); rfid.PCD_SetAntennaGain(rfid.RxGain_max); }
void cekKesehatanRC522() {
  if (!LEWAT(nextRfidCheck)) return;
  nextRfidCheck = millis() + INTERVAL_RC522_CEK_MS;
  byte v = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  if (v == 0x00 || v == 0xFF) { Serial.println("[RC522] tidak merespons -> init ulang"); initRC522(); }
}

// ============================== PZEM =================================
void bacaPZEM() {
  if (!LEWAT(pzemHoldUntil)) return;
  float v = pzem.voltage();
  if (isnan(v)) return;                                     // pertahankan nilai terakhir
  lastPzemOk = millis();
  float a = pzem.current(), w = pzem.power(), e = pzem.energy();
  vNow = v; aNow = isnan(a) ? 0 : a; wNow = isnan(w) ? 0 : w;
  if (!isnan(e) && relayOn) {
    if (needAwal) { eAwal = e; needAwal = false; prefs.putFloat("se", eAwal); }   // simpan: untuk pemulihan setelah mati listrik
    else { kwhSesi = e - eAwal; if (kwhSesi < 0) kwhSesi = 0; }
  }
}

// ============================ ESP-NOW ================================
PktData buat(uint8_t kej, uint8_t alasan) {
  PktData p; memset(&p, 0, sizeof p);
  p.ver = PROTO_VER; p.type = T_DATA; p.fasum = FASUM_NO; p.kej = kej; p.alasan = alasan;
  p.relay = relayOn; p.uidLen = sLen; memcpy(p.uid, sUid, UID_MAX);
  p.boot = bootNo; p.seq = ++seqNo; p.ts = tsNow(); p.cacheVer = cacheVerNode;
  p.v = vNow; p.a = aNow; p.w = wNow; p.kwhSesi = kwhSesi;
  return p;
}
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 5, 0)       // core 3.3.x ke atas
void onSent(const esp_now_send_info_t*, esp_now_send_status_t st) {
#else
void onSent(const uint8_t*, esp_now_send_status_t st) {
#endif
  if (st == ESP_NOW_SEND_SUCCESS) dbgTxOk++; else dbgTxFail++;     // "SUCCESS" = master mengakui di lapisan radio
}
void kirim(const PktData& p) { esp_now_send(MASTER_MAC, (const uint8_t*)&p, sizeof p); }

void simpanCrit() { prefs.putUChar("nc", nCrit); prefs.putBytes("crit", crit, sizeof crit); }
void tambahCrit(const PktData& p) {
  if (nCrit == CRIT_MAX) { memmove(&crit[0], &crit[1], sizeof(PktData) * (CRIT_MAX - 1)); nCrit--; }
  crit[nCrit++] = p;
  simpanCrit();
  kirim(p);
  nextRetry = millis() + RETRY_MS;
}
void hapusCrit(uint32_t boot, uint32_t seq) {
  if (nCrit && crit[0].boot == boot && crit[0].seq == seq) {
    memmove(&crit[0], &crit[1], sizeof(PktData) * (CRIT_MAX - 1));
    nCrit--;
    simpanCrit();
    nextRetry = 0;                                          // kirim berikutnya segera
  }
}

// ----------------------------- Cache kartu ---------------------------
bool adaDiCache(const uint8_t* u, uint8_t len) {
  for (int i = 0; i < nCards; i++) if (cardLen[i] == len && memcmp(cardUid[i], u, len) == 0) return true;
  return false;
}
void simpanCache() {
  prefs.putUChar("nk", nCards); prefs.putUInt("cv", cacheVerNode);
  if (nCards) { prefs.putBytes("cl", cardLen, nCards); prefs.putBytes("cu", cardUid, (size_t)nCards * UID_MAX); }
}
void muatCache() {
  int n = prefs.getUChar("nk", 0); uint32_t v = prefs.getUInt("cv", 0);
  if (n > MAX_CARDS) n = 0;
  if (n && (prefs.getBytes("cl", cardLen, n) != (size_t)n || prefs.getBytes("cu", cardUid, (size_t)n * UID_MAX) != (size_t)n * UID_MAX)) n = 0;
  if (v != 0 && hashKartu(cardLen, cardUid, n) == v) { nCards = n; cacheVerNode = v; }
  else { nCards = 0; cacheVerNode = 0; }
}
void terimaCache(const PktCache& c) {
  if (c.total == 0 || c.total > (MAX_CARDS + CACHE_PER_PKT - 1) / CACHE_PER_PKT || c.idx >= c.total || c.n > CACHE_PER_PKT) return;
  if (c.cacheVer == cacheVerNode) return;
  if (c.cacheVer != stVer || c.total != stTotal) { stVer = c.cacheVer; stTotal = c.total; stGot = 0; }
  for (int i = 0; i < c.n; i++) {
    int k = c.idx * CACHE_PER_PKT + i; if (k >= MAX_CARDS) break;
    stLen[k] = c.len[i] > UID_MAX ? UID_MAX : c.len[i]; memcpy(stUid[k], c.uid[i], UID_MAX);
  }
  if (c.idx == c.total - 1) stLast = c.n;
  stGot |= (1u << c.idx);
  uint16_t full = (uint16_t)((1u << stTotal) - 1);
  if (stGot != full) return;
  int n = (stTotal - 1) * CACHE_PER_PKT + stLast;
  if (n <= MAX_CARDS && hashKartu(stLen, stUid, n) == stVer) {      // utuh & sama dengan milik master
    memcpy(cardLen, stLen, n); memcpy(cardUid, stUid, (size_t)n * UID_MAX);
    nCards = n; cacheVerNode = stVer; simpanCache();
    nextHeartbeat = 0;                                              // segera konfirmasi cacheVer baru ke master
    rfidReinitAt = millis() + 50; rfidReinitPending = true;         // segarkan RC522 seusai tulis NVS
    Serial.printf("[CACHE] %d kartu diperbarui\n", nCards);
  }
  stGot = 0; stVer = 0; stTotal = 0;
}

// --------------------------- Callback & antrean ----------------------
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
void onRecv(const esp_now_recv_info_t* info, const uint8_t* d, int len) { const uint8_t* mac = info->src_addr;
#else
void onRecv(const uint8_t* mac, const uint8_t* d, int len) {
#endif
  if (len < 2 || len > (int)sizeof(RxItem::data)) return;
  RxItem it; memcpy(it.mac, mac, 6); it.len = len; memcpy(it.data, d, len);
  xQueueSend(rxQ, &it, 0);                                  // diproses di loop(), bukan di callback
}
void prosesRx() {
  RxItem it;
  while (xQueueReceive(rxQ, &it, 0) == pdTRUE) {
    if (memcmp(it.mac, MASTER_MAC, 6) != 0 || it.data[0] != PROTO_VER) { dbgRxAsing++; continue; }
    if (it.data[1] == T_ACK && it.len == sizeof(PktAck)) {
      PktAck a; memcpy(&a, it.data, sizeof a);
      if (a.epoch > 1700000000UL) { epochBase = a.epoch - millis() / 1000; epochOk = true; }
      dbgRxAck++;
      hapusCrit(a.boot, a.seq);
    } else if (it.data[1] == T_CACHE && it.len == sizeof(PktCache)) {
      PktCache c; memcpy(&c, it.data, sizeof c); dbgRxCache++; terimaCache(c);
    }
  }
}

// ============================ LOGIKA SESI ============================
void simpanSesi(bool aktif) {
  prefs.putBool("sa", aktif);
  if (aktif) { prefs.putBytes("su", sUid, UID_MAX); prefs.putUChar("sl", sLen); prefs.putFloat("se", -1); }
}

void mulai(const uint8_t* u, uint8_t len) {
  memset(sUid, 0, UID_MAX); memcpy(sUid, u, len); sLen = len;
  kwhSesi = 0; vNow = aNow = wNow = 0; needAwal = true; overCount = 0;
  tMulai = lastActive = lastPzemOk = millis();
  simpanSesi(true);
  setRelay(true);
  nextSend = millis() + INTERVAL_KIRIM_MS;
  Serial.print("[SESI] MULAI "); cetakUid(sUid, sLen); Serial.println();
  BUNYI_MULAI();
  tambahCrit(buat(K_MULAI, 0));
}

void akhiri(uint8_t alasan) {
  bacaPZEM();
  setRelay(false);
  PktData p = buat(K_SELESAI, alasan);
  Serial.print("[SESI] SELESAI "); cetakUid(sUid, sLen); Serial.printf("  %.4f kWh  alasan=%u\n", kwhSesi, alasan);
  if (alasan == A_TAP) BUNYI_SELESAI(); else BUNYI_OTOMATIS();
  tambahCrit(p);
  simpanSesi(false);
  vNow = aNow = wNow = 0; sLen = 0; kwhSesi = 0; needAwal = false;
}

void tanganiKartu(const uint8_t* u, uint8_t len) {
  Serial.print("[RFID] "); cetakUid(u, len); Serial.println();
  if (recoverPending) return;
  if (relayOn) {
    if (len == sLen && memcmp(u, sUid, len) == 0) akhiri(A_TAP);
    else { Serial.println("[RFID] DITOLAK: fasum sedang dipakai penghuni lain"); BUNYI_DITOLAK(); }
    return;
  }
  if (adaDiCache(u, len)) { mulai(u, len); return; }
  Serial.println("[RFID] DITOLAK: kartu tidak ada di daftar");
  BUNYI_DITOLAK();
  PktData p = buat(K_DITOLAK, 0); p.uidLen = len; memset(p.uid, 0, UID_MAX); memcpy(p.uid, u, len);
  kirim(p);                                                 // master akan segera menarik daftar kartu terbaru
}

void pollRFID() {
  if (!LEWAT(nextTapPoll)) return;
  nextTapPoll = millis() + 60;
  if (!LEWAT(tapLockUntil)) return;
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  uint8_t len = rfid.uid.size > UID_MAX ? UID_MAX : rfid.uid.size;
  uint8_t u[UID_MAX] = {0}; memcpy(u, rfid.uid.uidByte, len);
  rfid.PICC_HaltA(); rfid.PCD_StopCrypto1();
  tapLockUntil = millis() + TAP_JEDA_MS;
  tanganiKartu(u, len);
}

// Pengaman: dipanggil tiap siklus pengukuran saat relay ON
void cekKeselamatan() {
  if (millis() - lastPzemOk > PZEM_GAGAL_MS) { akhiri(A_PZEM); return; }
  if (millis() - tMulai > MAX_SESI_MS)       { akhiri(A_TIMEOUT); return; }
  if (wNow > MAX_WATT) { if (++overCount >= 2) { akhiri(A_OVERPOWER); return; } } else overCount = 0;
  if (wNow >= IDLE_WATT) lastActive = millis();
  else if (millis() - lastActive > IDLE_STOP_MS) akhiri(A_IDLE);
}

// Sesi yang terputus karena mati listrik: hitung sisa kWh dari energi PZEM, lalu laporkan
void pulihkanSesi() {
  if (!recoverPending || relayOn || !LEWAT(pzemHoldUntil)) return;
  float e = pzem.energy();
  bool habis = millis() - recoverSince > 30000UL;
  if (isnan(e) && !habis) return;
  float k = (!isnan(e) && recE >= 0 && e >= recE) ? e - recE : 0;
  kwhSesi = k; vNow = aNow = wNow = 0;
  Serial.printf("[SESI] pulih setelah restart: %.4f kWh\n", k);
  tambahCrit(buat(K_SELESAI, A_RESTART));
  prefs.putBool("sa", false);
  sLen = 0; kwhSesi = 0; recoverPending = false;
}

// ============================ SETUP/LOOP =============================
void setup() {
  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, RELAY_AKTIF_HIGH ? LOW : HIGH);   // relay OFF saat boot (sedini mungkin)
#if PIN_BUZZER >= 0
  pinMode(PIN_BUZZER, OUTPUT); buzzerPin(false);
#endif
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT && (ARDUINO_USB_MODE == 1)
  Serial.setTxTimeoutMs(0);         // C3 tanpa kabel USB ke PC: jangan tertahan saat mencetak
#endif
  rxQ = xQueueCreate(16, sizeof(RxItem));

  prefs.begin("node", false);
  bootNo = prefs.getUInt("boot", 0) + 1; prefs.putUInt("boot", bootNo);
  nCrit = prefs.getUChar("nc", 0);
  if (nCrit > CRIT_MAX || (nCrit && prefs.getBytes("crit", crit, sizeof crit) != sizeof crit)) nCrit = 0;
  for (uint8_t i = 0; i < nCrit; i++) if (crit[i].ver != PROTO_VER) { nCrit = 0; break; }
  muatCache();
  if (prefs.getBool("sa", false)) {                         // ada sesi yang belum ditutup sebelum mati
    sLen = prefs.getUChar("sl", 0); if (sLen > UID_MAX) sLen = 0;
    memset(sUid, 0, UID_MAX); prefs.getBytes("su", sUid, UID_MAX);
    recE = prefs.getFloat("se", -1);
    recoverPending = true; recoverSince = millis();
  }

  SPI.begin(PIN_RC522_SCK, PIN_RC522_MISO, PIN_RC522_MOSI, PIN_RC522_SS);
  initRC522();
  PZEMSerial.begin(9600, SERIAL_8N1, PIN_PZEM_RX, PIN_PZEM_TX);

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
#if TURUNKAN_TX_POWER
  WiFi.setTxPower(WIFI_POWER_8_5dBm);
#endif
  setChannel(ESPNOW_CHANNEL);
  if (esp_now_init() != ESP_OK) { Serial.println("[ESP-NOW] gagal init, restart"); delay(1000); ESP.restart(); }
  esp_now_set_pmk((const uint8_t*)ESPNOW_PMK_STR);
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, MASTER_MAC, 6);
  peer.channel = ESPNOW_CHANNEL; peer.ifidx = WIFI_IF_STA; peer.encrypt = ESPNOW_ENCRYPT;
  if (ESPNOW_ENCRYPT) memcpy(peer.lmk, ESPNOW_LMK_STR, 16);
  if (esp_now_add_peer(&peer) != ESP_OK) Serial.println("[ESP-NOW] gagal menambah peer master");
  esp_now_register_recv_cb(onRecv);
  esp_now_register_send_cb(onSent);

  uint8_t self[6]; esp_wifi_get_mac(WIFI_IF_STA, self);
  Serial.printf("[MAC] node ini (isi ke NODE_MAC[%d]): %02X:%02X:%02X:%02X:%02X:%02X\n", FASUM_NO - 1, self[0], self[1], self[2], self[3], self[4], self[5]);
  bool mk = true; for (int i = 0; i < 6; i++) if (MASTER_MAC[i]) mk = false;
  if (mk) Serial.println("[CONFIG] !!! MASTER_MAC masih 00:00:00:00:00:00. Isi dengan MAC master (lihat [MAC] di Serial master).");
  if (FASUM_NO < 1 || FASUM_NO > JML_NODE) Serial.println("[CONFIG] !!! FASUM_ID harus fasum1..fasum4");

  nextHeartbeat = millis() + 500;                           // segera sinkron waktu & daftar kartu
  BUNYI_SIAP();
  Serial.printf("Node %s siap (boot #%lu, %d kartu, antrean %u)\n", FASUM_ID, (unsigned long)bootNo, nCards, nCrit);
}

void loop() {
  jalankanBuzzer();
  prosesRx();
  if (rfidReinitPending && LEWAT(rfidReinitAt)) { rfidReinitPending = false; initRC522(); }
  cekKesehatanRC522();
  pollRFID();

  if (relayOn) {
    if (LEWAT(nextSend)) {
      nextSend = millis() + INTERVAL_KIRIM_MS;
      bacaPZEM();
      cekKeselamatan();
      if (relayOn) kirim(buat(K_BERKALA, 0));               // berkala: tidak diulang bila hilang
    }
  } else if (LEWAT(nextHeartbeat)) {
    nextHeartbeat = millis() + INTERVAL_HEARTBEAT_MS;
    kirim(buat(K_HEARTBEAT, 0));
  }

  if (LEWAT(nextDbg)) {                                     // ringkasan tiap 15 dtk
    nextDbg = millis() + 15000UL;
    Serial.printf("[ESPNOW] tx_ok=%lu tx_gagal=%lu ack=%lu cache=%lu asing=%lu antrean=%u waktu=%s\n",
      (unsigned long)dbgTxOk, (unsigned long)dbgTxFail, (unsigned long)dbgRxAck, (unsigned long)dbgRxCache, (unsigned long)dbgRxAsing, nCrit, epochOk ? "ok" : "belum");
    if (dbgTxFail && !dbgTxOk) Serial.println("[ESPNOW] semua kiriman gagal: cek MASTER_MAC, channel router/ESPNOW_CHANNEL, PMK/LMK, atau master mati");
  }
  if (nCrit && LEWAT(nextRetry)) { nextRetry = millis() + RETRY_MS; kirim(crit[0]); }
  pulihkanSesi();
}
