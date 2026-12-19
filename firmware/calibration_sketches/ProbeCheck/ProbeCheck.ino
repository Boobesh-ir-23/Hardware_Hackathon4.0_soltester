#include <Arduino.h>
#include <math.h>
#if defined(CONFIG_IDF_TARGET_ESP32S3)
#include "driver/touch_sensor.h"
#endif

#if defined(CONFIG_IDF_TARGET_ESP32)
constexpr int PIN = 4, SIGN = -1;
#elif defined(CONFIG_IDF_TARGET_ESP32S3)
constexpr int PIN = 1, SIGN = 1;  // GPIO1 = final robot probe pin
#else
#error Select a classic ESP32 or ESP32-S3 board with touch sensing.
#endif

constexpr int N = 20;
struct Samples {
  int n;
  double mean, m2, low, high;
  void add(double x) {
    if (!n) low = high = x;
    if (x < low) low = x;
    if (x > high) high = x;
    double d = x - mean;
    mean += d / ++n;
    m2 += d * (x - mean);
  }
  double sd() const { return n > 1 ? sqrt(m2 / (n - 1)) : 0; }
};
Samples good = {}, fault = {};
double hover = 0;
bool ready = false;

// Returns the mean of 64 readings. frozen = every reading was identical,
// which real sensor noise never produces, so the value cannot be trusted.
double sampleProbe(bool &frozen) {
  double sum = 0;
  unsigned long first = 0;
  frozen = true;
  for (int i = 0; i < 64; ++i) {
    unsigned long v = touchRead(PIN);
    if (!v) { frozen = false; return 0; }
    if (!i) first = v;
    else if (v != first) frozen = false;
    sum += v;
    delay(2);
  }
  return sum / 64;
}

double readProbe() {
  delay(150);
  bool frozen;
  double mean = sampleProbe(frozen);
  if (!frozen) return mean;
#if defined(CONFIG_IDF_TARGET_ESP32S3)
  Serial.println("Sensor frozen. Restarting it...");
  touch_pad_fsm_stop();
  touch_pad_fsm_start();
  delay(100);
  mean = sampleProbe(frozen);
  if (!frozen) return mean;
#endif
  Serial.println("STILL FROZEN. Check whether the probe is touching GND or foil, then press RESET.");
  return 0;
}

void report() {
  double gap = fabs(good.mean - fault.mean);
  double noise = fmax(good.sd(), fault.sd());
  bool separate = good.high < fault.low || fault.high < good.low;
  bool stable = good.low > 0 && good.mean >= 5 * good.sd();
  bool pass = stable && separate && gap >= 5 * noise;
  Serial.printf("GOOD mean=%.3f SD=%.3f range=[%.3f,%.3f]\n", good.mean, good.sd(), good.low, good.high);
  Serial.printf("FAULT mean=%.3f SD=%.3f range=[%.3f,%.3f]\n", fault.mean, fault.sd(), fault.low, fault.high);
  Serial.printf("gap=%.3f required=%.3f separated=%d stableGood=%d\n", gap, 5 * noise, separate, stable);
  Serial.println(pass ? "PASS for this pad and fault only" : "HOLD - insufficient separation or unstable contact");
  Serial.println("Check expected direction: open lower, short higher. Send r to reset.");
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.printf("GPIO%d | b hover, g good contact, f fault contact, r reset. Repeat b before each contact.\n", PIN);
}

void loop() {
  if (!Serial.available()) { delay(5); return; }
  char c = Serial.read();
  if (c == 'r') {
    good = Samples{}; fault = Samples{}; ready = false;
    Serial.println("Reset. Start with b."); return;
  }
  if (c != 'b' && c != 'g' && c != 'f') return;
  if (c == 'b') {
    hover = readProbe();
    ready = hover > 0;
    Serial.printf("hover=%.3f\n", hover);
    if (!ready) Serial.println("Invalid reading. Check touch pin and board.");
    return;
  }
  if (!ready) { Serial.println("Hover and send b first."); return; }
  ready = false;
  Samples &group = c == 'g' ? good : fault;
  if (group.n >= N) { Serial.println("Group full. Use other group or reset."); return; }
  double contact = readProbe();
  if (!contact) { Serial.println("No valid reading. Check for saturation or wiring. Repeat from b."); return; }
  double delta = SIGN * (contact - hover);
  group.add(delta);
  Serial.printf("%c contact=%.3f delta=%.3f good=%d/%d fault=%d/%d\n", c, contact, delta, good.n, N, fault.n, N);
  if (good.n == N && fault.n == N) report();
}
