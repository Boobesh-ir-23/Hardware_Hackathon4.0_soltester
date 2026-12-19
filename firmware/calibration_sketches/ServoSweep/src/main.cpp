// Servo sweep test for the probe servo (GPIO 8). Sweeps between the probe's own safe limits
// (+40 deg = probe up, -79 deg = probe down; same pulse mapping as the tester firmware), slowly,
// so the arm never pushes past where the real firmware goes. Prints each end on USB serial.
// Re-upload Firmware-CapTest (or the Pcb cupid firmware) afterwards to use the tester again.
#include <Arduino.h>

const int SERVO_PIN = 8;
const int SERVO_HOME_US = 1305;      // pulse at 0 deg
const float US_PER_DEG = 11.111;
const int UP_DEG = 40, DOWN_DEG = -79, STEP_MS = 15;

void writeDeg(int deg) {
  int us = SERVO_HOME_US + deg * US_PER_DEG;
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
  writeDeg(UP_DEG);
  delay(1000);
}

void loop() {
  for (int d = UP_DEG; d >= DOWN_DEG; d--) { writeDeg(d); delay(STEP_MS); }
  Serial.printf("SWEEP at %d deg (%d us)\n", DOWN_DEG, (int)(SERVO_HOME_US + DOWN_DEG * US_PER_DEG));
  delay(800);
  for (int d = DOWN_DEG; d <= UP_DEG; d++) { writeDeg(d); delay(STEP_MS); }
  Serial.printf("SWEEP at %d deg (%d us)\n", UP_DEG, (int)(SERVO_HOME_US + UP_DEG * US_PER_DEG));
  delay(800);
}
