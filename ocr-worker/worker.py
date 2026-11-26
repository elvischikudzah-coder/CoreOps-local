"""CoreOps OCR worker: OpenCV image enhancement + TrOCR handwriting reading.

Runs next to the CoreOps server (localhost only). The server keeps doing the printed-text
reading with Tesseract; this worker adds what Tesseract can't do well:

  POST /enhance      analyse a receipt photo (skew, blur, contrast, shadows, faint print) and
                     write only the enhancement variants it needs. Never touches the original.
  POST /handwriting  find text lines Tesseract didn't read confidently (likely handwriting),
                     read them line by line with TrOCR, and return text + box + score.
  GET  /health       model state.

The TrOCR model (microsoft/trocr-base-handwritten) is loaded once at start, on CPU, and only
one handwriting job runs at a time (OCR_WORKER_JOBS to raise it on bigger servers).

Run:  python worker.py            (OCR_WORKER_BIND=127.0.0.1:8300, OCR_WORKER_TOKEN optional)
"""
from __future__ import annotations

import json
import math
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np

MODEL_NAME = os.environ.get("TROCR_MODEL", "microsoft/trocr-base-handwritten")
BIND = os.environ.get("OCR_WORKER_BIND", "127.0.0.1:8300")
TOKEN = os.environ.get("OCR_WORKER_TOKEN", "")
# Paths the server may ask about: its data folder (ocr-work lives inside it).
ROOTS = [Path(p).resolve() for p in os.environ.get("OCR_WORKER_ROOTS", "").split(os.pathsep) if p]
MAX_LINES = int(os.environ.get("OCR_WORKER_MAX_LINES", "14"))
JOBS = threading.BoundedSemaphore(int(os.environ.get("OCR_WORKER_JOBS", "1")))
MAX_PIXELS = 40_000_000


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


# --------------------------------------------------------------------------- model (loaded once)

class Model:
    processor = None
    model = None
    state = "loading"
    error = ""

    @classmethod
    def load(cls):
        try:
            import torch
            from transformers import TrOCRProcessor, VisionEncoderDecoderModel
            torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
            t = time.time()
            cls.processor = TrOCRProcessor.from_pretrained(MODEL_NAME)
            cls.model = VisionEncoderDecoderModel.from_pretrained(MODEL_NAME).eval()
            cls.state = "ready"
            log(f"TrOCR {MODEL_NAME} ready on CPU in {time.time() - t:.1f}s")
        except Exception as e:  # the worker still enhances images without the model
            cls.state, cls.error = "unavailable", str(e)
            log("TrOCR not available:", e)

    @classmethod
    def read(cls, crops: list[np.ndarray]) -> list[tuple[str, float]]:
        import torch
        from PIL import Image
        imgs = [Image.fromarray(cv2.cvtColor(c, cv2.COLOR_GRAY2RGB) if c.ndim == 2 else cv2.cvtColor(c, cv2.COLOR_BGR2RGB)) for c in crops]
        out: list[tuple[str, float]] = []
        for i in range(0, len(imgs), 4):
            pix = cls.processor(images=imgs[i:i + 4], return_tensors="pt").pixel_values
            with torch.inference_mode():
                g = cls.model.generate(pix, max_new_tokens=40, num_beams=3, output_scores=True, return_dict_in_generate=True)
            texts = cls.processor.batch_decode(g.sequences, skip_special_tokens=True)
            # Length-normalised beam score → mean token probability (0..1). This is the model's
            # own belief, not an accuracy; the server calibrates it separately from Tesseract's.
            scores = g.sequences_scores.tolist() if getattr(g, "sequences_scores", None) is not None else [0.0] * len(texts)
            out += [(t.strip(), float(math.exp(s))) for t, s in zip(texts, scores)]
        return out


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
    faint = ink_level > 110 or (float(np.percentile(small, 2)) > 90)  # print never gets truly dark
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
    return {"quality": q, "base": str(base_path), "deskewed": bool(q["skew"]), "variants": variants}


# --------------------------------------------------------------------------- handwriting

def line_boxes(g: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Text-line regions: ink joined horizontally into blobs."""
    m = text_mask(g)
    h_med = 18
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    joined = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_RECT, (max(15, g.shape[1] // 60), 3)))
    cnts, _ = cv2.findContours(joined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes = []
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if h < 10 or w < 2 * h or h > g.shape[0] / 6 or w * h < 40 * h_med:
            continue
        ink = m[y:y + h, x:x + w].mean() / 255
        if ink < 0.04:  # specks
            continue
        boxes.append((x, y, x + w, y + h))
    return boxes


def covered(b, others, frac=0.5) -> bool:
    area = max(1, (b[2] - b[0]) * (b[3] - b[1]))
    inter = 0
    for o in others:
        ix = max(0, min(b[2], o[2]) - max(b[0], o[0]))
        iy = max(0, min(b[3], o[3]) - max(b[1], o[1]))
        inter += ix * iy
    return inter >= frac * area


def stroke_irregularity(g: np.ndarray, b) -> float:
    """Pen handwriting has uneven stroke widths; printed text is very even."""
    crop = text_mask(g[b[1]:b[3], b[0]:b[2]])
    if crop.mean() < 3:
        return 0.0
    d = cv2.distanceTransform(crop, cv2.DIST_L2, 3)
    v = d[d > 0]
    return float(v.std() / max(v.mean(), 1e-3)) if v.size > 20 else 0.0


def handwriting(src: Path, known: list, extra: list, detect: bool) -> dict:
    if Model.state != "ready":
        return {"model": Model.state, "lines": []}
    g = load_grey(src)
    cands = []
    if detect:
        for b in line_boxes(g):
            if not covered(b, known):
                cands.append((b, "uncovered", stroke_irregularity(g, b)))
        # Most handwriting-like first; cap the work.
        cands.sort(key=lambda c: -c[2])
        cands = cands[:MAX_LINES]
    for b in extra[:8]:  # second opinions on low-confidence printed fields (total, date)
        cands.append((tuple(int(v) for v in b), "second-opinion", 0.0))
    if not cands:
        return {"model": "ready", "lines": []}
    crops = []
    for b, _, _ in cands:
        pad = max(4, (b[3] - b[1]) // 4)
        x0, y0 = max(0, b[0] - pad), max(0, b[1] - pad)
        x1, y1 = min(g.shape[1], b[2] + pad), min(g.shape[0], b[3] + pad)
        crops.append(g[y0:y1, x0:x1])
    t = time.time()
    with JOBS:
        read = Model.read(crops)
    lines = []
    for (b, why, irr), (text, p) in zip(cands, read):
        if not text or not any(ch.isalnum() for ch in text):
            continue
        lines.append({"box": list(b), "text": text, "score": round(p, 4), "why": why, "irregularity": round(irr, 3)})
    return {"model": "ready", "lines": lines, "seconds": round(time.time() - t, 2)}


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
        return not TOKEN or self.headers.get("authorization") == f"Bearer {TOKEN}"

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True, "model": Model.state, "name": MODEL_NAME, "error": Model.error, "opencv": cv2.__version__})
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
            if self.path == "/handwriting":
                src = allowed(body["src"])
                return self.reply(200, handwriting(src, body.get("known", []), body.get("extra", []), bool(body.get("detect", True))))
            self.reply(404, {"error": "not found"})
        except (PermissionError, FileNotFoundError, ValueError, KeyError) as e:
            self.reply(400, {"error": str(e)})
        except Exception as e:  # never crash the worker on one bad image
            log("error:", repr(e))
            self.reply(500, {"error": str(e)})


def main():
    threading.Thread(target=Model.load, daemon=True).start()
    host, port = BIND.rsplit(":", 1)
    log(f"CoreOps OCR worker on http://{BIND} (OpenCV {cv2.__version__})")
    ThreadingHTTPServer((host, int(port)), Handler).serve_forever()


if __name__ == "__main__":
    main()
