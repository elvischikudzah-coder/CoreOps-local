// OpenCV on the phone: after the receipt is read (offline, ML Kit), a clean copy is made for
// Finance — straightened light, local contrast (CLAHE), and faint print darkened. The photo
// itself is never changed; both are uploaded and kept.
//
// Like the server, it looks at the photo first and only applies what it needs.
import 'dart:typed_data';

import 'package:opencv_dart/opencv_dart.dart' as cv;

class Enhanced {
  final Uint8List jpeg;
  final List<String> ops;
  final Map<String, double> quality;
  const Enhanced(this.jpeg, this.ops, this.quality);
}

/// Runs in a background isolate (pure: bytes in, bytes out).
Enhanced? enhanceReceipt(Uint8List bytes) {
  final mats = <cv.Mat>[];
  cv.Mat keep(cv.Mat m) { mats.add(m); return m; }
  try {
    var g = keep(cv.imdecode(bytes, cv.IMREAD_GRAYSCALE));
    if (g.isEmpty) return null;
    // Work at a sensible size: big enough for small print, small enough to be quick.
    final long = g.cols > g.rows ? g.cols : g.rows;
    if (long > 2400) {
      final k = 2400 / long;
      g = keep(cv.resize(g, ((g.cols * k).round(), (g.rows * k).round()), interpolation: cv.INTER_AREA));
    }

    // ---- analyse
    final lap = keep(cv.laplacian(g, cv.MatType.CV_64F));
    final sharp = lap.stdDev().val1 * lap.stdDev().val1;
    final (mean, sd) = cv.meanStdDev(g);
    final small = keep(cv.resize(g, (g.cols ~/ 8 + 1, g.rows ~/ 8 + 1), interpolation: cv.INTER_AREA));
    final bg = keep(cv.medianBlur(small, 15));
    final (bgMean, bgSd) = cv.meanStdDev(bg);
    final uneven = bgSd.val1 / (bgMean.val1 < 1 ? 1 : bgMean.val1) > 0.12;
    final lowContrast = sd.val1 < 40;
    final faint = mean.val1 > 170 && sd.val1 < 55;
    final blurry = sharp < 120;
    final ops = <String>[];

    // ---- enhance (only what this photo needs)
    var w = g;
    if (uneven || mean.val1 < 80) {
      final big = keep(cv.resize(bg, (g.cols, g.rows), interpolation: cv.INTER_LINEAR));
      w = keep(cv.divide(w, big, scale: 255));
      ops.add('shadow removal');
    }
    if (blurry) {
      final blur = keep(cv.gaussianBlur(w, (0, 0), 1.6));
      w = keep(cv.addWeighted(w, 1.7, blur, -0.7, 0));
      ops.add('sharpen');
    }
    if (lowContrast || faint || mean.val1 < 80) {
      final clahe = cv.CLAHE(faint ? 3.0 : 2.0, (8, 8));
      w = keep(clahe.apply(w));
      clahe.dispose();
      ops.add('CLAHE');
    }
    if (faint) {
      final k = keep(cv.getStructuringElement(cv.MORPH_RECT, (2, 2)));
      w = keep(cv.erode(w, k));
      ops.add('faint-print darkening');
    }
    if (ops.isEmpty) {
      // Already clear: a gentle local-contrast pass still helps on screen.
      final clahe = cv.CLAHE(1.5, (8, 8));
      w = keep(clahe.apply(w));
      clahe.dispose();
      ops.add('CLAHE (light)');
    }
    final (ok, jpg) = cv.imencode('.jpg', w, params: cv.VecI32.fromList([cv.IMWRITE_JPEG_QUALITY, 88]));
    if (!ok) return null;
    return Enhanced(jpg, ops, {'sharpness': sharp, 'brightness': mean.val1, 'contrast': sd.val1});
  } catch (_) {
    return null; // never block a receipt because enhancement failed
  } finally {
    for (final m in mats) {
      m.dispose();
    }
  }
}
