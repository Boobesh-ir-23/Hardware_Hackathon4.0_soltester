// Bare PCB tester firmware for the Glyph ESP32-S3.
//
// The board only moves and measures. It knows nothing about the PCB: the website
// reads the Gerber files, decides where to go and works out the faults.
//
// Machine coordinates (mm):
//   x = distance LEFT of the X home switch     y = distance FORWARD of the Y home switch
//   so 0,0 is the back right corner of the board nest.
//
// Protocol: one command per line, "<id> <COMMAND> [values]". Every command gets one
// JSON reply with the same id. "!" at any time stops the machine at once.
//   HELLO | HOME | MOVE x y | TOUCH | LOWER | RAISE | RESIST | RELEASE
//   SET name value | SAVE | DEFAULTS
// Events sent while moving: {"ev":"pos","x":..,"y":..,"z":..}

#include <Arduino.h>
#include <Preferences.h>
#include <math.h>
#include "driver/touch_sensor.h"

// ---------- wiring (BUILD-PLAN.md) ----------
constexpr int PIN_PROBE = 1;       // robot probe: touch sensing, or 0 V for the resistance check
constexpr int PIN_HAND = 2;        // hand probe: ADC, 2.2 k to 3.3 V
constexpr int PIN_LIMIT[2] = {6, 7};
constexpr int PIN_SERVO = 8;
constexpr int PIN_COIL[2][4] = {{13, 14, 15, 16}, {9, 10, 17, 18}};  // X, Y: IN1..IN4
constexpr touch_pad_t TOUCH_CH = TOUCH_PAD_NUM1;                     // GPIO1

// ---------- settings, changed from the website and kept in flash ----------
struct Setting { const char *name; float value, lo, hi; };
enum { XSTEPS, YSTEPS, XDIR, YDIR, XMAX, YMAX, SPEED, HOMESPEED, BACKLASH, ZUP, ZDOWN, ZPRESS, ZDIR, RPULL, RPROBE, NSET };
Setting cfg[NSET] = {
  {"xsteps", 72.08f, 20, 400},   // half steps per mm: 4076 / (2 pi 9 mm)
  {"ysteps", 72.08f, 20, 400},
  {"xdir", 1, -1, 1},            // flip to -1 if an axis runs the wrong way
  {"ydir", 1, -1, 1},
  {"xmax", 100, 10, 110},
  {"ymax", 100, 10, 110},
  {"speed", 9, 1, 14},           // mm/s
  {"homespeed", 3, 0.5f, 6},
  {"backlash", 1.0f, 0, 3},      // every move ends in the same direction
  {"zup", 0, 0, 60},             // crank angle with the probe lifted, degrees
  {"zdown", 32, 5, 35},          // lowest allowed crank angle. The CAD touches at 26 with the 11.3 mm arm
  {"zpress", 4, 0, 10},          // extra angle after contact
  {"zdir", 1, -1, 1},
  {"pullup", 2200, 100, 100000}, // ohms on the hand probe
  {"probeohm", 470, 0, 5000},    // R4 in series with the robot probe, taken off the resistance result. 0 if not fitted
};
Preferences prefs;

// ---------- state ----------
float pos[2] = {0, 0};
long steps[2] = {0, 0};
bool homed = false, stopFlag = false;
const float ARM = 11.3f;  // servo arm, centre to the screw (third hole from the tip), mm
float crank = 0;
String line;
uint32_t lastPos = 0;

const uint8_t HALF[8] = {0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001};

void sendPos(bool force = false) {
  if (!force && millis() - lastPos < 60) return;
  lastPos = millis();
  Serial.printf("{\"ev\":\"pos\",\"x\":%.3f,\"y\":%.3f,\"z\":%.3f,\"homed\":%s}\n", pos[0], pos[1],
                ARM * sinf(radians(crank)), homed ? "true" : "false");
}

// Serial is read here, also in the middle of a move, so "!" always works.
bool pollSerial(String &ready) {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '!') { stopFlag = true; line = ""; continue; }
    if (c == '\r') continue;
    if (c == '\n') { ready = line; line = ""; if (ready.length()) return true; continue; }
    if (line.length() < 120) line += c;
  }
  return false;
}
void pollStop() {
  while (Serial.available()) {
    if (Serial.read() == '!') stopFlag = true;  // the website never sends a command before the last one replied
  }
}
bool pause(uint32_t ms) {
  uint32_t t = millis();
  while (millis() - t < ms) { pollStop(); if (stopFlag) return false; delay(1); }
  return true;
}

// ---------- motors ----------
void coils(int a, int phase) {
  for (int i = 0; i < 4; i++) digitalWrite(PIN_COIL[a][i], phase < 0 ? LOW : (HALF[phase & 7] >> i) & 1);
}
void release() { coils(0, -1); coils(1, -1); }
bool limitHit(int a) { return digitalRead(PIN_LIMIT[a]) == LOW; }

void stepAxis(int a, int dir) {
  steps[a] += dir;
  coils(a, (cfg[XDIR + a].value < 0 ? -steps[a] : steps[a]) & 7);
  pos[a] = steps[a] / cfg[XSTEPS + a].value;
}

// Straight line with a short ramp. Returns false if stopped.
bool runTo(float x, float y, float mmps) {
  long target[2] = {lroundf(x * cfg[XSTEPS].value), lroundf(y * cfg[YSTEPS].value)};
  long d[2] = {target[0] - steps[0], target[1] - steps[1]};
  long n = max(labs(d[0]), labs(d[1]));
  if (!n) return true;
  float spmm = n == labs(d[0]) ? cfg[XSTEPS].value : cfg[YSTEPS].value;
  float full = 1e6f / (mmps * spmm);
  long err[2] = {n / 2, n / 2};
  uint32_t next = micros();
  for (long i = 0; i < n; i++) {
    for (int a = 0; a < 2; a++) {
      err[a] -= labs(d[a]);
      if (err[a] < 0) { err[a] += n; stepAxis(a, d[a] > 0 ? 1 : -1); }
    }
    long edge = min(i, n - 1 - i);
    next += full * (edge < 60 ? 2.2f - 1.2f * edge / 60 : 1);
    while ((int32_t)(micros() - next) < 0) {}
    if ((int32_t)(micros() - next) > 20000) next = micros();
    if (!(i & 15)) { pollStop(); sendPos(); if (stopFlag) return false; if (!(i & 1023)) delay(1); }
  }
  return true;
}

// Always arrive while moving away from home, so gear slack is the same every time.
bool moveTo(float x, float y) {
  float b = cfg[BACKLASH].value;
  float ax = max(0.0f, x - b), ay = max(0.0f, y - b);
  if (!runTo(ax, ay, cfg[SPEED].value) || !runTo(x, y, cfg[HOMESPEED].value)) return false;
  if (!pause(60)) return false;
  release();  // coils off: less heat and no electrical noise while sensing
  sendPos(true);
  return true;
}

const char *homeAxis(int a) {
  float spmm = cfg[XSTEPS + a].value;
  auto travel = [&](int dir, float mm, float mmps, int until) -> bool {  // until: 1 pressed, 0 released, -1 ignore
    uint32_t dt = 1e6f / (mmps * spmm), next = micros();
    for (long i = 0; i < lroundf(mm * spmm); i++) {
      if (until >= 0 && limitHit(a) == (until == 1)) {
        delay(4);
        if (limitHit(a) == (until == 1)) return true;
        next = micros();
      }
      stepAxis(a, dir);
      next += dt;
      while ((int32_t)(micros() - next) < 0) {}
      if (!(i & 15)) { pollStop(); sendPos(); if (stopFlag) return false; }
    }
    return until < 0;
  };
  if (limitHit(a) && !travel(1, 8, cfg[HOMESPEED].value, 0)) return "The home switch stays pressed. Check its wiring.";
  if (!travel(-1, cfg[XMAX + a].value + 12, cfg[HOMESPEED].value * 1.6f, 1)) return "The home switch was never reached. Check motor direction and the switch.";
  if (!travel(1, 2.5f, cfg[HOMESPEED].value, -1)) return "Stopped.";
  if (!travel(-1, 5, 0.8f, 1)) return "The home switch did not trigger twice.";
  steps[a] = 0; pos[a] = 0;
  return nullptr;
}

// ---------- probe lift (MG90S crank) ----------
void servoPulse(float deg) {
  float us = 1500 + cfg[ZDIR].value * (deg - 17.5f) * (1000.0f / 90.0f);
  uint32_t duty = us / 20000.0f * 16384;
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_SERVO, duty);
#else
  ledcWrite(4, duty);
#endif
}
void servoQuiet() {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_SERVO, 0);
#else
  ledcWrite(4, 0);
#endif
}
bool crankTo(float deg, int msPerDeg = 9) {
  deg = constrain(deg, 0, cfg[ZDOWN].value);
  while (fabsf(crank - deg) > 0.01f) {
    crank += constrain(deg - crank, -1.0f, 1.0f);
    servoPulse(crank);
    sendPos();
    if (!pause(msPerDeg)) return false;
  }
  servoPulse(crank);
  return true;
}
// Lifting must work even after an emergency stop.
void lift() {
  bool s = stopFlag; stopFlag = false;
  crankTo(cfg[ZUP].value); pause(120); servoQuiet();
  sendPos(true);
  stopFlag = s || stopFlag;
}

// ---------- capacitance ----------
void touchBegin() {
  touch_pad_init();
  touch_pad_config(TOUCH_CH);
  touch_pad_denoise_t dn = {.grade = TOUCH_PAD_DENOISE_BIT4, .cap_level = TOUCH_PAD_DENOISE_CAP_L4};
  touch_pad_denoise_set_config(&dn);
  touch_pad_denoise_enable();
  touch_pad_set_fsm_mode(TOUCH_FSM_MODE_TIMER);
  touch_pad_fsm_start();
  delay(60);
}
struct Reading { float mean = 0, sd = 0; bool frozen = false; };
Reading sample(int n, int gapMs) {
  Reading r;
  double m = 0, m2 = 0;
  uint32_t first = 0;
  r.frozen = true;
  for (int i = 0; i < n; i++) {
    uint32_t v = 0;
    touch_pad_read_raw_data(TOUCH_CH, &v);
    if (!i) first = v; else if (v != first) r.frozen = false;
    double d = v - m; m += d / (i + 1); m2 += d * (v - m);
    pollStop();
    delay(gapMs);
  }
  r.mean = m; r.sd = n > 1 ? sqrt(m2 / (n - 1)) : 0;
  return r;
}
// A real signal always has some noise. Identical readings mean the sensor has stopped.
Reading measure() {
  Reading r = sample(50, 3);
  if (!r.frozen) return r;
  touch_pad_fsm_stop(); touch_pad_fsm_start(); delay(80);
  return sample(50, 3);
}

// ---------- commands ----------
void reply(long id, const char *err) {
  if (err) Serial.printf("{\"id\":%ld,\"ok\":false,\"error\":\"%s\"}\n", id, err);
  else Serial.printf("{\"id\":%ld,\"ok\":true}\n", id);
}
void replySettings(long id) {
  Serial.printf("{\"id\":%ld,\"ok\":true,\"device\":\"pcb-tester\",\"version\":1,\"homed\":%s,\"x\":%.3f,\"y\":%.3f,\"limits\":[%d,%d],\"settings\":{",
                id, homed ? "true" : "false", pos[0], pos[1], limitHit(0), limitHit(1));
  for (int i = 0; i < NSET; i++)
    Serial.printf("%s\"%s\":{\"value\":%g,\"min\":%g,\"max\":%g}", i ? "," : "", cfg[i].name, cfg[i].value, cfg[i].lo, cfg[i].hi);
  Serial.print("}}\n");
}

void cmdTouch(long id) {
  Reading hover = measure();
  if (hover.frozen) return reply(id, "The sensor is frozen. Check that the probe is not touching GND, then press RESET.");
  // Lower until the reading jumps. This adapts to board thickness.
  float jump = max(8 * hover.sd, hover.mean * 0.01f), before = hover.mean;
  bool contact = false;
  float at = 0;
  while (crank < cfg[ZDOWN].value - 0.01f) {
    if (!crankTo(crank + 1, 12)) { lift(); return reply(id, "Stopped."); }
    Reading q = sample(6, 2);
    if (q.mean - before > jump) { contact = true; at = crank; break; }
    before = max(before, q.mean);
  }
  if (contact) crankTo(crank + cfg[ZPRESS].value, 12);
  pause(120);
  servoQuiet();
  Reading c = measure();
  float z = ARM * sinf(radians(contact ? at : crank));
  lift();
  if (stopFlag) return reply(id, "Stopped.");
  if (c.frozen) return reply(id, "The sensor froze during contact. The pad may be connected to GND.");
  Serial.printf("{\"id\":%ld,\"ok\":true,\"contact\":%s,\"hover\":%.2f,\"hoverSd\":%.2f,\"touch\":%.2f,\"touchSd\":%.2f,\"z\":%.2f}\n",
                id, contact ? "true" : "false", hover.mean, hover.sd, c.mean, c.sd, z);
}

// Probe at 0 V, hand probe pulled up: the voltage gives the resistance between them.
void cmdResist(long id) {
  touch_pad_fsm_stop();
  pinMode(PIN_PROBE, OUTPUT); digitalWrite(PIN_PROBE, LOW);
  delay(10);
  float mv = 0;
  for (int i = 0; i < 64; i++) { mv += analogReadMilliVolts(PIN_HAND); delay(1); }
  mv /= 64;
  pinMode(PIN_PROBE, INPUT);
  touchBegin();
  const float vcc = 3300;
  float ohm = mv > vcc * 0.93f ? -1 : max(0.0f, cfg[RPULL].value * mv / (vcc - mv) - cfg[RPROBE].value);  // -1 = open
  Serial.printf("{\"id\":%ld,\"ok\":true,\"mv\":%.1f,\"ohm\":%.1f}\n", id, mv, ohm);
}

void run(String s) {
  char cmd[16] = "", a[24] = "", b[24] = "";
  long id = 0;
  int n = sscanf(s.c_str(), "%ld %15s %23s %23s", &id, cmd, a, b);
  if (n < 2) return reply(id, "Unknown command.");
  String c = cmd; c.toUpperCase();
  stopFlag = false;
  if (c == "HELLO") return replySettings(id);
  if (c == "HOME") {
    homed = false;
    lift();
    if (stopFlag) return reply(id, "Stopped.");
    for (int i = 0; i < 2; i++) {
      const char *e = homeAxis(i);
      if (e) { release(); return reply(id, stopFlag ? "Stopped." : e); }
    }
    release();
    homed = true; sendPos(true);
    return reply(id, nullptr);
  }
  if (c == "MOVE") {
    if (!homed) return reply(id, "Home the machine first.");
    if (n < 4) return reply(id, "MOVE needs x and y.");
    char *e1, *e2;
    float x = strtof(a, &e1), y = strtof(b, &e2);
    if (*e1 || *e2 || !isfinite(x) || !isfinite(y)) return reply(id, "Bad position.");
    if (x < 0 || y < 0 || x > cfg[XMAX].value || y > cfg[YMAX].value) return reply(id, "That point is outside the machine.");
    if (crank > cfg[ZUP].value + 0.5f) lift();
    if (!moveTo(x, y)) { release(); homed = false; lift(); return reply(id, "Stopped. Home again before moving."); }
    return reply(id, nullptr);
  }
  if (c == "TOUCH") return homed ? cmdTouch(id) : reply(id, "Home the machine first.");
  if (c == "LOWER") {
    if (!homed) return reply(id, "Home the machine first.");
    bool ok = crankTo(cfg[ZDOWN].value, 14);
    if (!ok) lift(); else servoQuiet();
    return reply(id, ok ? nullptr : "Stopped.");
  }
  if (c == "RAISE") { lift(); return reply(id, stopFlag ? "Stopped." : nullptr); }
  if (c == "RESIST") return cmdResist(id);
  // Bench check without home switches. Keep the motors off the racks: X or Y turns once each way, Z moves the servo 15 degrees.
  if (c == "TEST") {
    char w = toupper(a[0]);
    if (w == 'Z') {
      bool ok = crankTo(cfg[ZUP].value + 15, 20) && pause(400);
      lift();
      return reply(id, ok ? nullptr : "Stopped.");
    }
    if (w != 'X' && w != 'Y') return reply(id, "TEST needs X, Y or Z.");
    int m = w == 'Y';
    homed = false;
    for (int dir : {1, -1}) {
      for (int i = 0; i < 4076; i++) {  // half steps in one turn of a 28BYJ-48
        stepAxis(m, dir);
        delayMicroseconds(2000);
        if (!(i & 15)) { pollStop(); if (stopFlag) { release(); return reply(id, "Stopped."); } if (!(i & 255)) delay(1); }
      }
      if (!pause(500)) { release(); return reply(id, "Stopped."); }
    }
    release();
    return reply(id, nullptr);
  }
  if (c == "RELEASE") { release(); return reply(id, nullptr); }
  if (c == "SET") {
    for (auto &q : cfg) if (!strcmp(q.name, a)) {
      char *e; float v = strtof(b, &e);
      if (n < 4 || *e || !isfinite(v) || v < q.lo || v > q.hi) return reply(id, "Value out of range.");
      if (strstr(q.name, "dir") && fabsf(v) != 1) return reply(id, "Use 1 or -1.");
      q.value = v;
      if (strstr(q.name, "steps") || strstr(q.name, "dir")) homed = false;
      return reply(id, nullptr);
    }
    return reply(id, "Unknown setting.");
  }
  if (c == "SAVE") { for (auto &q : cfg) prefs.putFloat(q.name, q.value); return reply(id, nullptr); }
  if (c == "DEFAULTS") { prefs.clear(); reply(id, nullptr); delay(100); ESP.restart(); }
  reply(id, "Unknown command.");
}

void setup() {
  for (auto &m : PIN_COIL) for (int p : m) { pinMode(p, OUTPUT); digitalWrite(p, LOW); }
  for (int p : PIN_LIMIT) pinMode(p, INPUT_PULLUP);
  Serial.begin(115200);
  prefs.begin("tester");
  for (auto &q : cfg) {
    float v = prefs.getFloat(q.name, q.value);
    if (v >= q.lo && v <= q.hi) q.value = v;
  }
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_SERVO, 50, 14);
#else
  ledcSetup(4, 50, 14);
  ledcAttachPin(PIN_SERVO, 4);
#endif
  crank = cfg[ZUP].value;
  servoPulse(crank); delay(300); servoQuiet();
  touchBegin();
}

void loop() {
  String s;
  if (pollSerial(s)) run(s);
  static uint32_t t = 0;
  if (millis() - t > 1000) { t = millis(); sendPos(true); }
  delay(1);
}
