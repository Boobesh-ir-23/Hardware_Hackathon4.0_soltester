// Servo angle tester for the probe servo on GPIO 8.
// Open the Serial Monitor (115200 baud), type an angle and press Enter, e.g.  40  or  -79
// The servo moves there slowly (4 ms per degree) and holds.
// Angles use the SAME scale as the tester firmware (0 deg = 1305 us, 11.111 us per degree),
// so the up and down angles you find here can be copied straight into the tester firmware.
// Limited to -90 .. +90 deg. Find:  UP  = tip clearly above the board
//                                  DOWN = tip just touching the pad, not pressing hard
#include <Arduino.h>

const int SERVO_PIN = 8;
const int SERVO_HOME_US = 1305;      // pulse at 0 deg (same as the tester firmware)
const float US_PER_DEG = 11.111;
const int MIN_DEG = -90, MAX_DEG = 90, STEP_MS = 4;
int deg = 0;

void writeDeg(int d) {
  int us = SERVO_HOME_US + d * US_PER_DEG;
  uint32_t duty = (uint32_t)us * 16384 / 20000;
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(SERVO_PIN, duty);
#else
  ledcWrite(4, duty);
#endif
}

void setup() {
  Serial.begin(115200);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(SERVO_PIN, 50, 14);
#else
  ledcSetup(4, 50, 14); ledcAttachPin(SERVO_PIN, 4);
#endif
  writeDeg(deg);
  delay(1500);
  Serial.println("Servo angle tester. Type an angle (-90..90) and press Enter. Now at 0 deg.");
}

void loop() {
  if (!Serial.available()) return;
  String s = Serial.readStringUntil('\n'); s.trim();
  if (!s.length()) return;
  int target = constrain(s.toInt(), MIN_DEG, MAX_DEG);
  while (deg != target) { deg += target > deg ? 1 : -1; writeDeg(deg); delay(STEP_MS); }
  Serial.printf("Servo at %d deg (%d us)\n", deg, (int)(SERVO_HOME_US + deg * US_PER_DEG));
}
