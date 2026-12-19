#include <Arduino.h>
#include "driver/touch_sensor.h"

// Original command in mm and approximate grid reading in mm.
// Keep both arrays strictly increasing. Last pair is the travel guard.
constexpr float commandX[] = {0, 20, 30, 40, 50, 60, 70, 80, 90};
constexpr float gridX[]    = {0, 20, 31, 42, 52, 63, 73, 83, 93};
static_assert(sizeof(commandX) == sizeof(gridX), "Missing X measurement");
constexpr int lastX = sizeof(gridX)/sizeof(gridX[0]) - 1;

inline float interpolateX(float v, const float *from, const float *to) {
  if (v < 0 || v > from[lastX]) return NAN;
  for (int i = 1; i <= lastX; ++i) {
    if (v <= from[i]) {
      float fraction = (v - from[i-1]) / (from[i] - from[i-1]);
      return to[i-1] + fraction * (to[i] - to[i-1]);
    }
  }
  return NAN;
}
inline float rawXmm(float target) { return interpolateX(target, gridX, commandX); }
inline float gridXmm(float raw) { return interpolateX(raw, commandX, gridX); }


const int XP[4] = {13,14,15,16}, YP[4] = {9,10,17,18};
const int XSW = 6, YSW = 7, SERVO_PIN = 8;
const int HOME_DIR_X = -1, HOME_DIR_Y = -1;
// Raw half steps/mm used for the photos. Apply X correction only to coordinates.
const float STEPS_MM_X = 78.1f, STEPS_MM_Y = 72.08f;
constexpr float X_MAX_MM = gridX[lastX], Y_MAX_MM = 100;
const float INPUT_UNIT_MM = 1, MAX_TRAVEL_MM = 120;
const int FAST_US = 2000, SLOW_US = 4000;
float targetX = 0, targetY = 0;


const int SERVO_HOME_US = 1305;   // pulse at 0 deg
const float US_PER_DEG = 11.111;
const int SERVO_MIN_DEG = -79, SERVO_MAX_DEG = 40;
int UP_DEG = 40;                  // probe up
int DOWN_DEG = -79;               // probe down
const int SERVO_STEP_MS = 4;     // ms per degree (bigger = slower)
int servoDeg = 0;

const uint8_t SEQ[8][4] = {{1,0,0,0},{1,1,0,0},{0,1,0,0},{0,1,1,0},
                           {0,0,1,0},{0,0,1,1},{0,0,0,1},{1,0,0,1}};
int phX = 0, phY = 0;

// ---- Position (in steps from home; + = away from home) ----
long posX = 0, posY = 0;
bool homedX = false, homedY = false;
bool lastHitSwitch = false;

bool pressed(int sw) { return digitalRead(sw) == LOW; }
void coilsOff(const int *p) { for (int i = 0; i < 4; i++) digitalWrite(p[i], LOW); }
float stepsMm(char axis) { return axis == 'X' ? STEPS_MM_X : STEPS_MM_Y; }

// ---------- servo ----------
void servoWriteDeg(int deg) {
  int us = SERVO_HOME_US + deg * US_PER_DEG;
  uint32_t duty = (uint32_t)us * 16384 / 20000;
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(SERVO_PIN, duty);
#else
  ledcWrite(4, duty);
#endif
}

void servoTo(int target) {
  target = constrain(target, SERVO_MIN_DEG, SERVO_MAX_DEG);
  while (servoDeg != target) {
    servoDeg += (target > servoDeg) ? 1 : -1;
    servoWriteDeg(servoDeg);
    delay(SERVO_STEP_MS);
  }
  Serial.printf("Servo at %d deg\n", servoDeg);
}

void servoInit() {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(SERVO_PIN, 50, 14);
#else
  ledcSetup(4, 50, 14); ledcAttachPin(SERVO_PIN, 4);
#endif
  servoDeg = UP_DEG;
  servoWriteDeg(servoDeg);
}

void probeUpIfDown() { if (servoDeg != UP_DEG) { Serial.println("Lifting probe first"); servoTo(UP_DEG); } }

// ---------- steppers ----------
// Any key except Enter = stop
bool stopRequested() {
  while (Serial.available()) {
    int k = Serial.peek();
    if (k == '\n' || k == '\r') { Serial.read(); continue; }
    while (Serial.available()) Serial.read();
    Serial.println("STOPPED by key");
    return true;
  }
  return false;
}

// dir: +1 = away from home, -1 = toward home. Returns steps actually done.
long moveSteps(char axis, int dir, long n, int us, bool stopAtSwitch) {
  probeUpIfDown();
  const int *p = (axis == 'X') ? XP : YP;
  int &ph = (axis == 'X') ? phX : phY;
  int sw = (axis == 'X') ? XSW : YSW;
  int motorDir = (axis == 'X') ? -HOME_DIR_X * dir : -HOME_DIR_Y * dir;
  long i = 0;
  lastHitSwitch = false;
  for (; i < n; i++) {
    if (stopAtSwitch && pressed(sw)) {
      delay(5);
      if (pressed(sw)) { lastHitSwitch = true; break; }
    }
    if (stopRequested()) break;
    ph = (ph + motorDir + 8) % 8;
    for (int k = 0; k < 4; k++) digitalWrite(p[k], SEQ[ph][k]);
    delayMicroseconds(us);
  }
  coilsOff(p);
  if (axis == 'X') posX += dir * i; else posY += dir * i;
  return i;
}
long mmToSteps(char axis, float mm) { return lround(mm * stepsMm(axis)); }

long minXSteps = 0, minYSteps = 0;

// Return extra half steps beyond the requested pull-off, or -1 on failure.
long releaseSwitch(char axis, int sw, float mm, const char *stage) {
  const long nominal = mmToSteps(axis, mm);
  const long limit = mmToSteps(axis, 3);
  const long increment = mmToSteps(axis, 0.25f);
  long done = 0;
  Serial.printf("%c %s: pull off %.2f mm\n", axis, stage, mm);
  while (done < limit) {
    long n = done == 0 ? nominal : min(increment, limit - done);
    if (moveSteps(axis, 1, n, SLOW_US, false) != n) return -1;
    done += n;
    delay(40);
    bool open = !pressed(sw);
    delay(10);
    open = open && !pressed(sw);
    Serial.printf("%c GPIO%d after %.2f mm commanded: %s\n",
                  axis, sw, done / stepsMm(axis), open ? "open" : "PRESSED");
    if (stopRequested()) return -1;
    if (open) return done - nominal;
  }
  Serial.printf("ERROR: %c %s still pressed at 3 mm. Check switch and carriage.\n", axis, stage);
  return -1;
}

bool homeAxis(char axis) {
  if (axis == 'X') homedX = false; else homedY = false;
  int sw = axis == 'X' ? XSW : YSW;
  Serial.printf("Homing %c...\n", axis);
  if (pressed(sw) && releaseSwitch(axis, sw, 3, "initial") < 0) return false;
  moveSteps(axis, -1, mmToSteps(axis, MAX_TRAVEL_MM), FAST_US, true);
  if (!lastHitSwitch) { Serial.printf("ERROR: %c fast seek stopped without contact.\n", axis); return false; }
  long extra = releaseSwitch(axis, sw, 2, "fast touch");
  if (extra < 0) return false;
  moveSteps(axis, -1, mmToSteps(axis, 3) + extra, SLOW_US, true);
  if (!lastHitSwitch) { Serial.printf("ERROR: %c slow seek stopped without contact.\n", axis); return false; }
  extra = releaseSwitch(axis, sw, 1, "slow touch");
  if (extra < 0) return false;
  // Photos referenced the original 1 mm pull-off. Count extra steps from there.
  float offset = extra / stepsMm(axis);
  if (axis == 'X') {
    minXSteps = posX = extra;
    targetX = gridXmm(offset);
    homedX = true;
  } else {
    minYSteps = posY = extra;
    targetY = offset;
    homedY = true;
  }
  Serial.printf("%c homed. Minimum coordinate %.3f mm\n", axis, offset);
  return true;
}

void printPos() {
  if (!homedX || !homedY) {
    Serial.printf("X %s, Y %s. Send h before moving.\n",
                  homedX ? "homed" : "unhomed", homedY ? "homed" : "unhomed");
    return;
  }
  Serial.printf("Estimated grid: X = %.2f mm, Y = %.2f mm\n",
                gridXmm(posX / STEPS_MM_X), posY / STEPS_MM_Y);
}

// Coordinated half steps. Speed is for the axis with the larger step count.
int cruiseHz = 700;
constexpr int startHz = 300, accel = 1800; // half steps/s and half steps/s^2
constexpr int edgeMM = 90;
static_assert(edgeMM <= gridX[lastX] && edgeMM <= Y_MAX_MM, "Route exceeds travel");

bool abortMotion() {
  if (!stopRequested() && !pressed(XSW) && !pressed(YSW)) return false;
  homedX = homedY = false;
  Serial.println("Stop or limit. Re-home required.");
  return true;
}

void stepCoils(const int *pins, int &phase, int direction) {
  phase = (phase + direction + 8) % 8;
  for (int k = 0; k < 4; ++k) digitalWrite(pins[k], SEQ[phase][k]);
}

bool coordinated(long dx, long dy) {
  const long nx = labs(dx), ny = labs(dy), ticks = max(nx, ny);
  const int sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  long ax = ticks/2, ay = ticks/2;
  bool ok = true;
  const long ramp = (cruiseHz*cruiseHz - startHz*startHz)/(2*accel);
  for (long i = 0; i < ticks; ++i) {
    if (abortMotion()) { ok = false; break; }
    uint32_t t = micros();
    ax += nx;
    ay += ny;
    if (ax >= ticks) {
      ax -= ticks;
      stepCoils(XP, phX, -HOME_DIR_X*sx);
      posX += sx;
    }
    if (ay >= ticks) {
      ay -= ticks;
      stepCoils(YP, phY, -HOME_DIR_Y*sy);
      posY += sy;
    }
    long d = min(i, ticks-1-i);
    int hz = d >= ramp ? cruiseHz : int(sqrtf(startHz*startHz + 2*accel*d));
    uint32_t period = 1000000UL / hz;
    if ((i & 31) == 31) delay(1); // let the idle task run, never catch up in a burst
    uint32_t elapsed = micros() - t;
    if (elapsed < period) delayMicroseconds(period - elapsed);
  }
  coilsOff(XP);
  coilsOff(YP);
  return ok && !abortMotion();
}

bool goTo(float xmm, float ymm) {
  if (!homedX || !homedY) { Serial.println("ERROR: home first (send h)"); return false; }
  if (!isfinite(xmm) || !isfinite(ymm) || xmm < 0 || xmm > X_MAX_MM || ymm < 0 || ymm > Y_MAX_MM) {
    Serial.printf("ERROR: out of range. X 0..%.0f, Y 0..%.0f mm\n", X_MAX_MM, Y_MAX_MM);
    return false;
  }
  Serial.printf("Going to X = %.2f, Y = %.2f mm\n", xmm, ymm);
  long dx = mmToSteps('X', rawXmm(xmm)) - posX;
  long dy = mmToSteps('Y', ymm) - posY;
  if (posX + dx < minXSteps || posY + dy < minYSteps) {
    Serial.printf("Below switch clearance. Minimum X %.3f, Y %.3f mm\n",
                  gridXmm(minXSteps / STEPS_MM_X), minYSteps / STEPS_MM_Y);
    return false;
  }
  Serial.printf("Absolute half steps X=%ld Y=%ld\n", posX+dx, posY+dy);
  probeUpIfDown();
  if (!coordinated(dx, dy)) return false;
  targetX = xmm;
  targetY = ymm;
  printPos();
  return true;
}

// Stop interrupts descent or dwell. Always complete the lift before returning.
bool tap() {
  for (int i = 0; i < 10; ++i) {
    if (abortMotion()) return false;
    delay(10);
  }
  bool ok = true;
  while (servoDeg > DOWN_DEG) {
    if (abortMotion()) { ok = false; break; }
    servoWriteDeg(--servoDeg);
    delay(SERVO_STEP_MS);
  }
  for (int i = 0; ok && i < 15; ++i) {
    ok = !abortMotion();
    delay(10);
  }
  servoTo(UP_DEG);
  delay(100);
  return ok && !abortMotion();
}

bool visit(float x, float y) {
  return goTo(x,y) && tap();
}

bool runRoute(bool repeat) {
  probeUpIfDown();
  homedY = false;
  if (!homeAxis('X') || !homeAxis('Y') || !tap()) return false;
  unsigned long lap = 0;
  do {
    Serial.printf("Lap %lu at %d half steps/s\n", ++lap, cruiseHz);
    for (int d = 10; d <= edgeMM; d += 10)
      if (!visit(d,d)) return false;
    for (int y = edgeMM-10; y > 0; y -= 10)
      if (!visit(edgeMM,y)) return false;
    // Re-reference each returning axis instead of driving blindly to zero.
    if (!homeAxis('Y') || !tap()) return false;
    const float baseY = targetY;
    for (int x = edgeMM-10; x > 0; x -= 10)
      if (!visit(x,baseY)) return false;
    if (!homeAxis('X') || !tap()) return false;
    printPos();
    Serial.printf("Lap %lu complete\n", lap);
  } while (repeat);
  return true;
}


// ---------- capacitance (ESP32-S3 touch channel 1 = GPIO1 = probe) ----------
// The S3 fixes the number of charge/discharge cycles and counts 8 MHz clock
// cycles while they run, so the raw value rises with the capacitance on the pin
// (ESP-IDF v4.4 touch_pad docs). Counts are turned into pF on the website from a
// calibration with known capacitors.
constexpr touch_pad_t TOUCH_CH = TOUCH_PAD_NUM1;
const int CAP_SAMPLES = 50, CAP_GAP_MS = 3, CAP_SETTLE_MS = 200;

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

struct CapReading { float mean = 0, sd = 0; bool frozen = true; };
CapReading capSample() {
  CapReading r;
  double m = 0, m2 = 0;
  uint32_t first = 0;
  for (int i = 0; i < CAP_SAMPLES; i++) {
    uint32_t v = 0;
    touch_pad_read_raw_data(TOUCH_CH, &v);
    if (!i) first = v; else if (v != first) r.frozen = false;
    double d = v - m; m += d / (i + 1); m2 += d * (v - m);
    delay(CAP_GAP_MS);
  }
  r.mean = m; r.sd = sqrt(m2 / (CAP_SAMPLES - 1));
  return r;
}
// Identical readings mean the sensor stopped (e.g. probe shorted to GND): restart once.
CapReading capRead() {
  CapReading r = capSample();
  if (!r.frozen) return r;
  touch_pad_fsm_stop(); touch_pad_fsm_start(); delay(80);
  return capSample();
}

// r: read now, no movement. For calibration with known capacitors.
void cmdRaw() {
  CapReading r = capRead();
  Serial.printf("RAW mean=%.2f sd=%.2f n=%d frozen=%d\n", r.mean, r.sd, CAP_SAMPLES, r.frozen);
}

// c: probe up reading, probe down, settle, contact reading, probe up.
// delta = contact - hover cancels slow drift of the sensor and the cable.
void cmdCap() {
  probeUpIfDown();
  delay(CAP_SETTLE_MS);
  CapReading up = capRead();
  servoTo(DOWN_DEG);
  delay(CAP_SETTLE_MS);
  CapReading dn = capRead();
  servoTo(UP_DEG);
  Serial.printf("CAP hover=%.2f hoverSd=%.2f touch=%.2f touchSd=%.2f delta=%.2f frozen=%d\n",
                up.mean, up.sd, dn.mean, dn.sd, dn.mean - up.mean, (int)(up.frozen || dn.frozen));
}

// ---------- commands ----------
// Supervised short drop only. No manual hold below the normal -79 limit.
// Cache one numbered reply so a USB timeout never needs a duplicate stroke.
char lastReply[220] = {};
uint32_t lastEnd = 0;
bool interrupted() {
  while (Serial.available()) {
    int c=Serial.read();
    if (c!='\r' && c!='\n') return true;
  }
  return false;
}
void sample90(unsigned long id) {
  if (!id || !homedX || !homedY || servoDeg!=UP_DEG || pressed(XSW) || pressed(YSW)) {
    Serial.println("ERROR: check home, limits and probe lift");
    return;
  }
  lastReply[0]=0;
  while (lastEnd && millis()-lastEnd < 500) {
    if (interrupted()) { Serial.println("STOPPED"); return; }
    delay(2);
  }
  delay(CAP_SETTLE_MS);
  CapReading up=capRead();
  if (up.frozen || interrupted()) { Serial.println("ERROR: aborted before drop"); return; }
  bool abort=false;
  while (servoDeg > -90) {
    if (interrupted()) { abort=true; break; }
    servoWriteDeg(--servoDeg);
    delay(SERVO_STEP_MS);
  }
  for (int i=0; i<40 && !abort; i++) {
    delay(4);
    abort=interrupted();
  }
  CapReading dn;
  if (!abort) dn=capSample();
  // No serial output is needed to start the lift.
  servoTo(UP_DEG);
  lastEnd=millis();
  if (abort || interrupted()) { Serial.println("STOPPED after lift"); return; }
  snprintf(lastReply,sizeof lastReply,
    "CAP id=%lu angle=-90 servo=%d hover=%.2f hoverSd=%.2f touch=%.2f touchSd=%.2f delta=%.2f frozen=%d",
    id,servoDeg,up.mean,up.sd,dn.mean,dn.sd,dn.mean-up.mean,(int)dn.frozen);
  Serial.println(lastReply);
}
void handleLine(String s) {
  s.trim();
  if (s.length() == 0) return;

  if (s == "run" || s == "once") {
    if (!runRoute(s == "run")) {
      homedX = homedY = false;
      Serial.println("Route stopped. Send h to home or run to restart.");
    }
    return;
  }
  if (s.startsWith("v")) {
    char *end;
    long hz = strtol(s.c_str()+1, &end, 10);
    if (*end || hz < 300 || hz > 900) Serial.println("Use v300 through v900");
    else cruiseHz = int(hz);
    Serial.printf("Cruise %d half steps/s\n", cruiseHz);
    return;
  }

  int comma = s.indexOf(',');
  if (comma >= 0) {
    char *end;
    const char *begin = s.c_str();
    float x = strtof(begin, &end);
    if (end == begin || end != begin + comma) { Serial.println("Expected X,Y"); return; }
    begin = end + 1;
    float y = strtof(begin, &end);
    if (end == begin || *end) { Serial.println("Expected X,Y"); return; }
    goTo(x * INPUT_UNIT_MM, y * INPUT_UNIT_MM);
    return;
  }

  if      (s == "h") { homedY = false; if (homeAxis('X')) homeAxis('Y'); printPos(); }
  else if (s == "1") homeAxis('X');
  else if (s == "2") homeAxis('Y');
  else if (s == "s") Serial.printf("X switch: %s   Y switch: %s\n",
                        pressed(XSW) ? "PRESSED" : "open", pressed(YSW) ? "PRESSED" : "open");
  else if (s == "x") goTo(targetX + 5, targetY);
  else if (s == "X") goTo(targetX - 5, targetY);
  else if (s == "y") goTo(targetX, targetY + 5);
  else if (s == "Y") goTo(targetX, targetY - 5);
  else if (s == "u") servoTo(UP_DEG);
  else if (s == "d") servoTo(DOWN_DEG);
  else if (s == "+") servoTo(servoDeg + 5);
  else if (s == "-") servoTo(servoDeg - 5);
  else if (s == "a") Serial.printf("Servo at %d deg\n", servoDeg);
  else if (s == "p") printPos();
  else if (s == "c") cmdCap();
  else if (s == "features") Serial.println("CAP90 v1");
  else if (s == "last90") Serial.println(lastReply[0] ? lastReply : "ERROR: no stored sample");
  else if (s.startsWith("c90 ")) sample90(strtoul(s.c_str()+4,nullptr,10));
  else if (s == "r") cmdRaw();
  else if (s == "?") Serial.printf("STATE homed=%d x=%.3f y=%.3f servo=%d\n", (int)(homedX && homedY),
                                    homedX ? gridXmm(posX / STEPS_MM_X) : 0.0f, homedY ? posY / STEPS_MM_Y : 0.0f, servoDeg);
  else Serial.println("Unknown command");
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) { pinMode(XP[i], OUTPUT); pinMode(YP[i], OUTPUT); }
  coilsOff(XP); coilsOff(YP);
  pinMode(XSW, INPUT_PULLUP); pinMode(YSW, INPUT_PULLUP);
  servoInit();
  touchBegin();
  delay(1500);
  Serial.println("Set Serial Monitor to 'Newline'.");
  Serial.printf("Photo calibration: X 0..%.0f, Y 0..%.0f mm. Home before jogging.\n", X_MAX_MM, Y_MAX_MM);
  Serial.println("run = continuous | once = one lap | v700 = speed | ! = stop during route");
  Serial.println("h = home both | 1/2 = home X/Y | s = switches | p = position");
  Serial.println("10,20 = go to X=10 Y=20 mm | x/X, y/Y = 5 mm away/toward home");
  Serial.println("u/d = probe up/down | +/- = servo 5 deg | any key while moving = STOP");
  Serial.println("c = measure capacitance here | r = raw reading now | ? = state");
}

void loop() {
  static String line;
  static unsigned long lastChar = 0;

  while (Serial.available()) {
    char c = Serial.read();
    lastChar = millis();
    if (c == '\n' || c == '\r') {
      if (line.length()) { Serial.printf("> %s\n", line.c_str()); handleLine(line); Serial.println("#DONE"); }
      line = "";
    } else {
      line += c;
    }
  }

  // no Enter received: run it after 2 s of no typing
  if (line.length() > 0 && millis() - lastChar > 2000) {
    Serial.printf("> %s\n", line.c_str());
    handleLine(line);
    Serial.println("#DONE");
    line = "";
  }
}




