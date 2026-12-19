"""Starts the website on this computer and opens it. No internet needed. Stop with Ctrl+C."""
import sys
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import threading
import time

PORT = int(sys.argv[sys.argv.index('--port') + 1]) if '--port' in sys.argv else 8123


class Bridge:
    """USB bridge for browsers without Web Serial (or without its port picker).
    The page posts one command line, the server sends it to the Glyph and returns the lines up to #DONE.
    The port is opened with DTR/RTS low so opening it does not reset the ESP32-S3."""

    def __init__(self):
        self.port, self.lock = None, threading.Lock()

    def open(self):
        if self.port and self.port.is_open:
            return self.port.port
        try:
            import serial
            from serial.tools import list_ports
        except ImportError:
            raise RuntimeError("pyserial is missing. Run:  python -m pip install pyserial   then restart start.bat")
        found = [p.device for p in list_ports.comports() if p.vid == 0x303A]
        if not found:
            raise RuntimeError("No ESP32-S3 (USB VID 303A) found. Plug in the machine.")
        port = serial.Serial()
        port.port, port.baudrate, port.timeout = found[0], 115200, 0.1
        port.dtr = port.rts = False
        try:
            port.open()
        except Exception:
            raise RuntimeError(f"{found[0]} is busy. Close the Serial Monitor in VS Code, then connect again.")
        time.sleep(0.3)
        port.reset_input_buffer()
        self.port = port
        return port.port

    def close(self):
        if self.port:
            try:
                self.port.close()
            finally:
                self.port = None

    def cmd(self, text, timeout):
        with self.lock:
            self.open()
            self.port.reset_input_buffer()
            self.port.write((text + "\n").encode())
            # The firmware first echoes "> text". Anything before that echo is left over from an
            # earlier command that answered late, so it is skipped instead of being read as this reply.
            lines, buf, end, mine = [], b"", time.time() + timeout, False
            while time.time() < end:
                buf += self.port.read(4096)
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    line = line.decode(errors="replace").strip()
                    if not mine:
                        mine = line == "> " + text
                        continue
                    if line == "#DONE":
                        return lines
                    if line:
                        lines.append(line)
            raise TimeoutError(f'No answer to "{text}" within {timeout:.0f} s.')

    def stop(self):
        if self.port and self.port.is_open:
            self.port.write(b"!")


BRIDGE = Bridge()


class Camera:
    """Reads a webcam (e.g. DroidCam) with OpenCV and keeps the newest frame as JPEG, so pages in any
    browser, including ones without camera permission, can fetch /camera/frame.jpg."""

    def __init__(self):
        self.cap, self.jpeg, self.index, self.size, self.thread, self.run = None, None, None, None, None, False

    def start(self, index):
        import cv2
        if self.run and self.index == index and self.jpeg:   # already streaming this source: keep it
            return {"index": index, "size": self.size, "blank": False}
        self.stop()
        # DroidCam's virtual camera shows up on Media Foundation (MSMF), usually as index 1; the laptop webcam is 0.
        # index may also be a URL: the DroidCam phone app serves http://PHONE-IP:4747/video directly,
        # which needs no Windows camera driver (close the DroidCam laptop client first: one viewer at a time).
        if isinstance(index, str):
            return self.start_mjpeg(index)
        else:
            cap = cv2.VideoCapture(index, cv2.CAP_MSMF)
            if not cap.isOpened():
                cap = cv2.VideoCapture(index, cv2.CAP_DSHOW)
        if not cap.isOpened():
            raise RuntimeError(f"Camera {index} did not open. Is DroidCam Client started (and no other app using it)?")
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        frame, end = None, time.time() + 3
        while time.time() < end:                      # the first frames of a virtual camera are often blank
            ok, f = cap.read()
            if ok:
                frame = f
                if cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).std() > 4:
                    break
        if frame is None:
            cap.release()
            raise RuntimeError(f"Camera {index} gave no picture.")
        self.blank = bool(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).std() <= 4)
        self.cap, self.index, self.run = cap, index, True
        self.size = [frame.shape[1], frame.shape[0]]

        def loop():
            while self.run:
                ok, f = cap.read()
                if ok:
                    self.jpeg = cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 88])[1].tobytes()
                else:
                    time.sleep(0.05)
            cap.release()
        self.thread = threading.Thread(target=loop, daemon=True)
        self.thread.start()
        return {"index": index, "size": self.size, "blank": self.blank}

    def start_mjpeg(self, url):
        """Read an MJPEG HTTP stream (DroidCam phone app) and keep the newest JPEG as it is."""
        import cv2, numpy as np, urllib.request
        stream, end = None, time.time() + 8
        while time.time() < end:                      # the phone frees the previous viewer a moment after it closes
            try:
                s = urllib.request.urlopen(url, timeout=10)
            except Exception as e:
                raise RuntimeError(f"Could not open {url}: {e}")
            if "multipart" in s.headers.get("Content-Type", ""):
                stream = s
                break
            s.close()
            time.sleep(0.7)
        if not stream:
            raise RuntimeError(f"{url} is busy: another viewer (the DroidCam laptop app?) is connected. DroidCam allows one.")
        self.run, self.index = True, url

        def loop():
            buf = b""
            while self.run:
                try:
                    chunk = stream.read(65536)
                except Exception:
                    break
                if not chunk:
                    break
                buf += chunk
                a = buf.rfind(b"\xff\xd9")
                s = buf.rfind(b"\xff\xd8", 0, a) if a > 0 else -1
                if s >= 0:
                    self.jpeg = buf[s:a + 2]
                    buf = buf[a + 2:]
                elif len(buf) > 4_000_000:
                    buf = buf[-1_000_000:]
            stream.close()
            self.run = False
        self.thread = threading.Thread(target=loop, daemon=True)
        self.thread.start()
        end = time.time() + 8
        while not self.jpeg and time.time() < end:
            time.sleep(0.05)
        if not self.jpeg:
            self.stop()
            raise RuntimeError(f"No picture from {url}.")
        img = cv2.imdecode(np.frombuffer(self.jpeg, np.uint8), cv2.IMREAD_GRAYSCALE)
        self.size, self.blank = [img.shape[1], img.shape[0]], bool(img.std() <= 4)
        return {"index": url, "size": self.size, "blank": self.blank}

    def stop(self):
        self.run = False
        if self.thread:
            self.thread.join(timeout=2)
        self.cap = self.thread = self.jpeg = None


CAMERA = Camera()


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".glb": "model/gltf-binary"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/camera/"):
            try:
                if self.path.startswith("/camera/frame.jpg"):
                    if not CAMERA.jpeg:
                        return self._json(503, {"error": "camera not started"})
                    data = CAMERA.jpeg
                    self.send_response(200)
                    self.send_header("Content-Type", "image/jpeg")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    return self.wfile.write(data)
                if self.path.startswith("/camera/start"):
                    from urllib.parse import urlparse, parse_qs
                    q = parse_qs(urlparse(self.path).query)
                    src = q["url"][0] if "url" in q else int(q.get("i", ["0"])[0])
                    return self._json(200, CAMERA.start(src))
                if self.path.startswith("/camera/stop"):
                    CAMERA.stop()
                    return self._json(200, {})
            except Exception as e:
                return self._json(500, {"error": str(e)})
            return self._json(404, {"error": "not found"})
        return super().do_GET()

    def do_POST(self):
        if not self.path.startswith("/bridge/"):
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        req = json.loads(self.rfile.read(n) or b"{}")
        try:
            if self.path == "/bridge/open":
                return self._json(200, {"port": BRIDGE.open()})
            if self.path == "/bridge/close":
                BRIDGE.close()
                return self._json(200, {})
            if self.path == "/bridge/stop":
                BRIDGE.stop()
                return self._json(200, {})
            if self.path == "/bridge/cmd":
                return self._json(200, {"lines": BRIDGE.cmd(str(req["text"]), float(req.get("timeout", 30)))})
        except Exception as e:
            if not isinstance(e, TimeoutError):
                BRIDGE.close()
            return self._json(500, {"error": str(e)})
        return self._json(404, {"error": "not found"})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), partial(Handler, directory=str(Path(__file__).parent)))
    url = f"http://localhost:{PORT}"
    print(f"Bare PCB Tester: {url}   (Ctrl+C to stop)")
    if "--quiet" not in sys.argv:
        webbrowser.open(url + "/captest.html")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
