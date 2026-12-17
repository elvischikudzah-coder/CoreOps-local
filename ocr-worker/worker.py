"""Vantora OCR worker: OpenCV image enhancement for receipt photos.

Runs next to the Vantora server (localhost only). The server reads the text with Tesseract;
this worker makes difficult photos readable first:

  POST /enhance      analyse a receipt photo (skew, blur, contrast, shadows, faint print) and
                     write only the enhancement variants it needs. Never touches the original.
  GET  /health       running, and the OpenCV version.

Run:  python worker.py            (OCR_WORKER_BIND=127.0.0.1:8300, OCR_WORKER_TOKEN optional)
"""
from __future__ import annotations

import hmac
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np


def _load_env():
    """Settings come from backend/.env (shared with the server; never committed). Variables
    already set in the environment win."""
    f = Path(__file__).resolve().parent.parent / "backend" / ".env"
    if not f.exists():
        return
    for line in f.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            if v.strip():
                os.environ.setdefault(k.strip(), v.strip())


_load_env()

BIND = os.environ.get("OCR_WORKER_BIND", "127.0.0.1:8300")
TOKEN = os.environ.get("OCR_WORKER_TOKEN", "")
# Paths the server may ask about: its data folder (ocr-work lives inside it).
ROOTS = [Path(p).resolve() for p in os.environ.get("OCR_WORKER_ROOTS", "").split(os.pathsep) if p]
MAX_PIXELS = 40_000_000


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


# --------------------------------------------------------------------------- image analysis

def load_grey(path: Path) -> np.ndarray:
    img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise ValueError("not an image")
    if img.shape[0] * img.shape[1] > MAX_PIXELS:
        raise ValueError("image too large")
    return img


def text_mask(g: np.ndarray) -> np.ndarray:
    """Ink pixels (white on black), robust to uneven light."""
    return cv2.adaptiveThreshold(g, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 15)


def skew_angle(g: np.ndarray) -> float:
    """Dominant text-line angle in degrees (0 when unsure)."""
    small = cv2.resize(g, None, fx=0.5, fy=0.5) if max(g.shape) > 1600 else g
    m = text_mask(small)
    # Join letters into line blobs, then take the median angle of the long ones.
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3)))
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    angles = []
    for c in cnts:
        (_, _), (w, h), a = cv2.minAreaRect(c)
        if w < h:
            w, h, a = h, w, a - 90
        if w > 60 and w > 4 * h:
            angles.append(a)
    if len(angles) < 4:
        return 0.0
    a = float(np.median(angles))
    return a if 0.4 <= abs(a) <= 15 else 0.0


def analyse(g: np.ndarray) -> dict:
    small = cv2.resize(g, (0, 0), fx=800 / max(g.shape), fy=800 / max(g.shape)) if max(g.shape) > 800 else g
    blur = float(cv2.Laplacian(small, cv2.CV_64F).var())
    mean, std = float(small.mean()), float(small.std())
    bg = cv2.medianBlur(cv2.resize(small, (0, 0), fx=0.25, fy=0.25), 15)
    shadow = float(bg.std() / max(bg.mean(), 1))             # uneven light across the page
    ink = small[text_mask(small) > 0]
    ink_level = float(np.percentile(ink, 20)) if ink.size else 255.0
    faint = ink_level > 95 or (float(np.percentile(small, 2)) > 80)  # print never gets truly dark
    return {
        "blur": round(blur, 1), "blurry": blur < 120,
        "brightness": round(mean, 1), "dark": mean < 80,
        "contrast": round(std, 1), "low_contrast": std < 40,
        "shadow": round(shadow, 3), "uneven_light": shadow > 0.12,
        "ink_level": round(ink_level, 1), "faint": bool(faint),
        "skew": round(skew_angle(g), 2),
    }


# --------------------------------------------------------------------------- enhancement

def rotate(g: np.ndarray, angle: float) -> np.ndarray:
    h, w = g.shape
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    return cv2.warpAffine(g, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def flatten_light(g: np.ndarray) -> np.ndarray:
    """Divide by the background (a big blur) — removes shadows and uneven light."""
    k = max(31, (max(g.shape) // 25) | 1)
    bg = cv2.medianBlur(cv2.resize(g, (0, 0), fx=0.25, fy=0.25), min(k // 4 | 1, 99))
    bg = cv2.resize(bg, (g.shape[1], g.shape[0]))
    return cv2.divide(g, bg, scale=255)


def clahe(g: np.ndarray, clip=2.5) -> np.ndarray:
    return cv2.createCLAHE(clipLimit=clip, tileGridSize=(8, 8)).apply(g)


def sharpen(g: np.ndarray) -> np.ndarray:
    blur = cv2.GaussianBlur(g, (0, 0), 1.6)
    return cv2.addWeighted(g, 1.7, blur, -0.7, 0)


def darken_faint(g: np.ndarray) -> np.ndarray:
    """Faded thermal print: stretch the ink range, then thicken thin strokes a little."""
    lo, hi = np.percentile(g, 1), np.percentile(g, 60)
    s = np.clip((g.astype(np.float32) - lo) * 255.0 / max(hi - lo, 1), 0, 255).astype(np.uint8)
    s = cv2.LUT(s, np.array([((i / 255.0) ** 1.8) * 255 for i in range(256)], dtype=np.uint8))
    return cv2.erode(s, np.ones((2, 2), np.uint8), iterations=1)


def restore_faint(g: np.ndarray, strong: bool) -> np.ndarray:
    """Faded / faint receipts made clearly readable: remove the paper's shading, stretch the ink so
    the faintest print becomes dark, lift weak strokes with a gamma curve, and thicken them a little.
    The paper stays white, so the result looks like a clean, freshly printed receipt.
    Works at a fixed size (≤1600 px tall) so the clean-up behaves the same for every photo; the
    result is scaled back, so it lines up with the other copies."""
    h0, w0 = g.shape
    if h0 > 1600:
        small = cv2.resize(g, (round(w0 * 1600 / h0), 1600), interpolation=cv2.INTER_AREA)
        return cv2.resize(restore_faint(small, strong), (w0, h0), interpolation=cv2.INTER_CUBIC)
    flat = flatten_light(cv2.medianBlur(g, 3))
    ink = 255.0 - flat.astype(np.float32)                    # ink bright, paper ~0
    hi = float(np.percentile(ink, 99.5))
    ink = np.clip(ink * (255.0 / max(hi, 12.0)), 0, 255) / 255.0
    ink = np.power(ink, 0.55 if strong else 0.75)            # weak strokes up the most
    ink[ink < (0.25 if strong else 0.15)] = 0                # paper grain back to white
    out = (255 - ink * 255).astype(np.uint8)
    out = clean_lines_and_specks(out)
    if strong:
        out = cv2.erode(out, np.ones((2, 2), np.uint8), iterations=1)
    return sharpen(out)


def clean_lines_and_specks(g: np.ndarray) -> np.ndarray:
    """Printed rules that run through text (e.g. a line across "TOTAL") and paper grain stop
    Tesseract reading a line. Remove long thin horizontal/vertical lines and tiny specks; letters
    a rule passed through are closed up again."""
    ink = (g < 150).astype(np.uint8) * 255
    w = g.shape[1]
    horiz = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, w // 6), 1)))
    vert = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(40, g.shape[0] // 8))))
    out = g.copy()
    # Each horizontal rule is a thin band of rows. Along it, a column where ink continues just
    # above and just below the band is a letter the rule crosses: keep it. Elsewhere the band is
    # painted white. (Vertical rules rarely cross text: they are simply removed.)
    n, lab, st, _ = cv2.connectedComponentsWithStats(horiz, 8)
    H = g.shape[0]
    for i in range(1, n):
        x, y, bw, bh = st[i, :4]
        y0, y1 = max(0, y - 1), min(H, y + bh + 1)
        above = ink[max(0, y0 - 3):y0, x:x + bw].max(axis=0) if y0 > 0 else np.zeros(bw, np.uint8)
        below = ink[y1:min(H, y1 + 3), x:x + bw].max(axis=0) if y1 < H else np.zeros(bw, np.uint8)
        keep = (above > 0) & (below > 0)
        band = out[y0:y1, x:x + bw]
        band[:, ~keep] = 255
    vmask = cv2.dilate(vert, np.ones((1, 3), np.uint8))
    out[vmask > 0] = 255
    # Specks: ink blobs far smaller than a letter's dot.
    ink = (out < 150).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, 8)
    small = np.zeros(n, bool)
    small[1:] = st[1:, cv2.CC_STAT_AREA] < max(6, (g.shape[0] * g.shape[1]) // 400000)
    out[small[lab]] = 255
    return out


def enhance(src: Path, out_dir: Path) -> dict:
    g = load_grey(src)
    q = analyse(g)
    ops, variants = [], []
    base = g
    if q["skew"]:
        base = rotate(base, q["skew"])
        ops.append(f"deskew {q['skew']:+.1f}°")
    out_dir.mkdir(parents=True, exist_ok=True)
    base_path = out_dir / "cv-base.png"
    cv2.imwrite(str(base_path), base)

    # Choose only what this receipt needs (not every filter on every photo).
    work = base
    if q["uneven_light"] or q["dark"]:
        work = flatten_light(work); ops.append("shadow removal")
    if q["blurry"]:
        work = cv2.fastNlMeansDenoising(work, None, 7, 7, 21); work = sharpen(work); ops.append("denoise + sharpen")
    if q["low_contrast"] or q["faint"] or q["dark"]:
        work = clahe(work, 3.0 if q["faint"] else 2.0); ops.append("CLAHE")
    p = out_dir / "cv-clean.png"
    cv2.imwrite(str(p), work)
    variants.append({"name": "opencv-clean", "path": str(p), "ops": list(ops)})

    if q["faint"]:
        f = darken_faint(work)
        p = out_dir / "cv-faint.png"
        cv2.imwrite(str(p), f)
        variants.append({"name": "opencv-faint", "path": str(p), "ops": ops + ["faint-print darkening"]})
    if q["uneven_light"] or q["blurry"] or q["faint"]:
        b = cv2.adaptiveThreshold(cv2.medianBlur(work, 3), 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 12)
        p = out_dir / "cv-binary.png"
        cv2.imwrite(str(p), b)
        variants.append({"name": "opencv-binary", "path": str(p), "ops": ops + ["adaptive threshold"]})
    # The copy people look at (and the receipt cut-out): always clean, with faint print restored.
    view = restore_faint(base, q["faint"] or q["low_contrast"])
    vp = out_dir / "cv-view.png"
    cv2.imwrite(str(vp), view)
    if q["faint"]:
        variants.append({"name": "opencv-restored", "path": str(vp), "ops": ops + ["faint-print restoration"]})
    view_ops = ops + (["faint-print restoration"] if q["faint"] or q["low_contrast"] else ["paper whitening"])
    return {"quality": q, "base": str(base_path), "deskewed": bool(q["skew"]), "variants": variants, "view": str(vp), "view_ops": view_ops}


# --------------------------------------------------------------------------- HTTP

def allowed(p: str) -> Path:
    path = Path(p).resolve()
    if ROOTS and not any(path.is_relative_to(r) for r in ROOTS):
        raise PermissionError("path outside the allowed folders")
    if not path.is_file():
        raise FileNotFoundError("file not found")
    return path


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code: int, body: dict):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authorised(self) -> bool:
        return not TOKEN or hmac.compare_digest(self.headers.get("authorization", "").encode(), f"Bearer {TOKEN}".encode())

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True, "opencv": cv2.__version__})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if not self.authorised():
            return self.reply(401, {"error": "unauthorised"})
        try:
            n = int(self.headers.get("content-length", "0"))
            if n > 1_000_000:
                return self.reply(413, {"error": "too large"})
            body = json.loads(self.rfile.read(n) or b"{}")
            if self.path == "/enhance":
                src = allowed(body["src"])
                out = Path(body["out_dir"]).resolve()
                if ROOTS and not any(out.is_relative_to(r) for r in ROOTS):
                    raise PermissionError("output outside the allowed folders")
                return self.reply(200, enhance(src, out))
            self.reply(404, {"error": "not found"})
        except (PermissionError, FileNotFoundError, ValueError, KeyError) as e:
            self.reply(400, {"error": str(e)})
        except Exception as e:  # never crash the worker on one bad image
            log("error:", repr(e))
            self.reply(500, {"error": str(e)})


def main():
    host, port = BIND.rsplit(":", 1)
    log(f"Vantora OCR worker on http://{BIND} (OpenCV {cv2.__version__})")
    ThreadingHTTPServer((host, int(port)), Handler).serve_forever()


if __name__ == "__main__":
    main()
