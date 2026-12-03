// Upload ke tiap ESP32, buka Serial Monitor 115200, catat MAC-nya.
#include <WiFi.h>
void setup() { Serial.begin(115200); WiFi.mode(WIFI_STA); delay(500); }
void loop() { Serial.print("MAC: "); Serial.println(WiFi.macAddress()); delay(3000); }
