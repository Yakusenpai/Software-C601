// protocol.h - format paket ESP-NOW (SAMA persis di master dan node)
#pragma once
#include <stdint.h>
#include <stddef.h>

#define PROTO_VER      1
#define UID_MAX        10
#define MAX_CARDS      60
#define CACHE_PER_PKT  5

enum : uint8_t { T_DATA = 1, T_ACK = 2, T_CACHE = 3 };
enum : uint8_t { K_BERKALA = 0, K_MULAI = 1, K_SELESAI = 2, K_HEARTBEAT = 3, K_DITOLAK = 4 };
// alasan sesi berakhir
enum : uint8_t { A_TAP = 0, A_TIMEOUT = 1, A_IDLE = 2, A_OVERPOWER = 3, A_PZEM = 4, A_RESTART = 5 };

// node -> master
typedef struct __attribute__((packed)) {
  uint8_t  ver, type, fasum, kej, alasan, relay, uidLen;
  uint8_t  uid[UID_MAX];
  uint32_t boot, seq, ts, cacheVer;      // boot+seq = ID unik paket, ts = epoch detik (0 = node belum tahu waktu)
  float    v, a, w, kwhSesi;
} PktData;                                // 49 byte

// master -> node (konfirmasi)
typedef struct __attribute__((packed)) { uint8_t ver, type; uint32_t boot, seq, epoch; } PktAck;

// master -> node (daftar kartu, dipecah per 5 kartu)
typedef struct __attribute__((packed)) {
  uint8_t  ver, type, idx, total, n;
  uint32_t cacheVer;
  uint8_t  len[CACHE_PER_PKT];
  uint8_t  uid[CACHE_PER_PKT][UID_MAX];
} PktCache;                               // 64 byte

typedef struct { uint8_t mac[6]; uint8_t len; uint8_t data[80]; } RxItem;   // isi antrean dari callback

static inline uint32_t fnvAdd(uint32_t h, const uint8_t* d, size_t n) {
  for (size_t i = 0; i < n; i++) { h ^= d[i]; h *= 16777619u; }
  return h;
}
// sidik jari daftar kartu: dipakai master & node untuk memastikan daftarnya sama dan utuh
static inline uint32_t hashKartu(const uint8_t* len, const uint8_t (*uid)[UID_MAX], int n) {
  uint32_t h = 2166136261u;
  for (int i = 0; i < n; i++) { h = fnvAdd(h, &len[i], 1); h = fnvAdd(h, uid[i], len[i]); }
  return h;
}
