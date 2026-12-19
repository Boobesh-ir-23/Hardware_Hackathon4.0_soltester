"""Shows the two home switches live. Close the website first: only one program can use the Glyph at a time.
Waits for the Glyph, then for each switch to be pressed and released. Moves no motors."""
import json, sys, time
import serial
from serial.tools import list_ports

sys.stdout.reconfigure(line_buffering=True)
WAIT, WATCH = 1500, 600   # seconds to wait for the Glyph, then to watch the switches
NAME = ["X (GPIO6)", "Y (GPIO7)"]


def find():
    print("Waiting for the Glyph. Plug it in with a USB data cable.")
    end = time.time() + WAIT
    while time.time() < end:
        for p in list_ports.comports():
            if p.vid == 0x303A:
                return p.device
        time.sleep(0.5)
    sys.exit("The Glyph did not appear on USB.")


def connect():
    s = serial.Serial()
    s.port, s.baudrate, s.timeout, s.dtr, s.rts = find(), 115200, 0.5, True, False
    s.open()
    print("Connected on", s.port)
    time.sleep(1.5)
    s.reset_input_buffer()
    return s


def read(s, n):
    s.write(f"{n} HELLO\n".encode())
    end = time.time() + 2
    while time.time() < end:
        line = s.readline().decode("utf8", "replace").strip()
        if line.startswith(f'{{"id":{n},'):
            return json.loads(line).get("limits")
    return None


last, seen, n, misses = None, [set(), set()], 0, 0
try:
    s = connect()
    end = time.time() + WATCH
    while time.time() < end and any(len(q) < 2 for q in seen):
        n += 1
        now = read(s, n)
        if now is None:
            misses += 1
            if misses > 5:
                sys.exit("Connected, but the tester firmware does not answer. Press RESET, or upload the firmware again.")
            continue
        misses = 0
        if now != last:
            print(time.strftime("%H:%M:%S"), "  ".join(f"{NAME[i]}: {'PRESSED' if now[i] else 'released'}" for i in (0, 1)))
            last = now
        for i in (0, 1):
            seen[i].add(now[i])
        time.sleep(0.08)
except serial.SerialException as e:
    sys.exit(f"USB problem: {e}. Close the website or any serial monitor, then try again.")
for i in (0, 1):
    print(NAME[i], "changes when pressed: OK" if len(seen[i]) == 2 else f"NEVER CHANGED, always {'PRESSED' if 1 in seen[i] else 'released'}")
