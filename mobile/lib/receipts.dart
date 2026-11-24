// Receipt scans, offline first.
//
// 1. Capture: the photo is checked on the phone for blur and light (blurry photos are refused).
// 2. Next: the scan is saved on the phone and read on the phone (Google ML Kit, works offline):
//    shop, date and total are picked out so you see them straight away.
// 3. Sync: as soon as there's internet the photo is uploaded to CoreOps (Receipts), where the
//    server reads it again for Finance. Works in the background too (every 15 minutes).
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image/image.dart' as img;
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

// ------------------------------------------------------------------ photo quality (pure, isolate)

class Quality {
  final double sharpness; // variance of the Laplacian on a 480 px grey copy
  final double brightness; // 0-255 mean
  final double contrast; // std dev of grey levels
  const Quality(this.sharpness, this.brightness, this.contrast);

  static const minSharpness = 60.0;
  bool get blurry => sharpness < minSharpness;
  bool get dark => brightness < 55;
  bool get glare => brightness > 235;
  bool get flat => contrast < 18; // nothing in frame / receipt not filling the frame
  bool get ok => !blurry && !dark && !glare && !flat;

  String? get problem => blurry
      ? 'The photo is blurry. Hold the phone still and tap to focus.'
      : dark
          ? 'Too dark. Move to better light or turn on the flash.'
          : glare
              ? 'Too bright — there is glare on the receipt.'
              : flat
                  ? "Can't see the receipt. Fill the frame with it."
                  : null;
}

/// Runs in a background isolate: crop to the guide frame, grey, Laplacian variance.
Quality measureQuality(Map<String, dynamic> a) {
  final bytes = a['bytes'] as Uint8List;
  final frame = a['frame'] as List<double>; // left, top, width, height as fractions
  var im = img.decodeImage(bytes)!;
  im = img.bakeOrientation(im);
  final cx = (frame[0] * im.width).round(), cy = (frame[1] * im.height).round();
  final cw = (frame[2] * im.width).round(), ch = (frame[3] * im.height).round();
  im = img.copyCrop(im, x: cx, y: cy, width: math.max(1, cw), height: math.max(1, ch));
  final small = img.grayscale(img.copyResize(im, width: 480));
  final w = small.width, h = small.height;
  final g = List<double>.generate(w * h, (i) => small.getPixel(i % w, i ~/ w).r.toDouble());
  double sum = 0, sum2 = 0;
  for (final v in g) { sum += v; sum2 += v * v; }
  final mean = sum / g.length;
  final std = math.sqrt(math.max(0, sum2 / g.length - mean * mean));
  double ls = 0, ls2 = 0;
  var n = 0;
  for (var y = 1; y < h - 1; y++) {
    for (var x = 1; x < w - 1; x++) {
      final i = y * w + x;
      final l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      ls += l; ls2 += l * l; n++;
    }
  }
  final lm = ls / n;
  return Quality(ls2 / n - lm * lm, mean, std);
}

/// Crops the photo to the guide frame (what was lined up), saves it as JPEG.
Uint8List cropToFrame(Map<String, dynamic> a) {
  final frame = a['frame'] as List<double>;
  var im = img.bakeOrientation(img.decodeImage(a['bytes'] as Uint8List)!);
  im = img.copyCrop(im, x: (frame[0] * im.width).round(), y: (frame[1] * im.height).round(), width: (frame[2] * im.width).round(), height: (frame[3] * im.height).round());
  if (im.width > 1800) im = img.copyResize(im, width: 1800);
  return Uint8List.fromList(img.encodeJpg(im, quality: 88));
}

// ------------------------------------------------------------------ the queue

class Scan {
  final String id, path;
  final DateTime takenAt;
  String status; // Reading | Waiting for internet | Uploading | Synced | Failed
  String? shop, date, total, error, serverId;
  int lines;
  Scan({required this.id, required this.path, required this.takenAt, this.status = 'Reading', this.shop, this.date, this.total, this.error, this.serverId, this.lines = 0});

  Map<String, dynamic> toJson() => {'id': id, 'path': path, 'takenAt': takenAt.toIso8601String(), 'status': status, 'shop': shop, 'date': date, 'total': total, 'error': error, 'serverId': serverId, 'lines': lines};
  static Scan fromJson(Map<String, dynamic> j) => Scan(id: j['id'], path: j['path'], takenAt: DateTime.parse(j['takenAt']), status: j['status'], shop: j['shop'], date: j['date'],
      total: j['total'], error: j['error'], serverId: j['serverId'], lines: j['lines'] ?? 0);
}

class Receipts extends ChangeNotifier {
  Receipts._();
  static final Receipts i = Receipts._();
  final List<Scan> scans = [];
  bool _syncing = false;
  StreamSubscription? _net;

  int get pending => scans.where((s) => s.status != 'Synced').length;

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    scans
      ..clear()
      ..addAll(((jsonDecode(p.getString('scans') ?? '[]') as List).cast<Map<String, dynamic>>()).map(Scan.fromJson).where((s) => File(s.path).existsSync()));
    // Sync whenever the connection comes back.
    _net ??= Connectivity().onConnectivityChanged.listen((r) { if (!r.contains(ConnectivityResult.none)) sync(); });
    for (final s in scans.where((s) => s.status == 'Reading')) { unawaited(_read(s)); }
    notifyListeners();
    unawaited(sync());
  }

  Future<void> _save() async {
    (await SharedPreferences.getInstance()).setString('scans', jsonEncode(scans.map((s) => s.toJson()).toList()));
    notifyListeners();
  }

  /// "Next" after a good photo: keep it, read it on the phone, sync when possible.
  Future<Scan> add(Uint8List jpeg) async {
    final dir = Directory('${(await getApplicationDocumentsDirectory()).path}/receipts');
    await dir.create(recursive: true);
    final id = DateTime.now().microsecondsSinceEpoch.toString();
    final f = File('${dir.path}/$id.jpg');
    await f.writeAsBytes(jpeg, flush: true);
    final s = Scan(id: id, path: f.path, takenAt: DateTime.now());
    scans.insert(0, s);
    await _save();
    unawaited(_read(s).then((_) => sync()));
    return s;
  }

  Future<void> remove(Scan s) async {
    scans.remove(s);
    try { await File(s.path).delete(); } catch (_) {}
    await _save();
  }

  /// On-device text recognition (offline) and a light parse of shop, date and total.
  Future<void> _read(Scan s) async {
    final rec = TextRecognizer(script: TextRecognitionScript.latin);
    try {
      final r = await rec.processImage(InputImage.fromFilePath(s.path));
      final lines = r.blocks.expand((b) => b.lines).map((l) => l.text.trim()).where((t) => t.isNotEmpty).toList();
      final p = parseReceipt(lines);
      s
        ..lines = lines.length
        ..shop = p['shop']
        ..date = p['date']
        ..total = p['total']
        ..error = lines.length < 4 ? 'Little text found — the photo may be hard to read. Retake it if the total is missing.' : null;
    } catch (e) {
      s.error = 'Could not read on the phone; CoreOps will read it after upload.';
    } finally {
      await rec.close();
      if (s.status == 'Reading') s.status = 'Waiting for internet';
      await _save();
    }
  }

  /// Uploads every scan that isn't synced yet. Safe to call often.
  Future<void> sync() async {
    if (_syncing || !Session.i.signedIn) return;
    _syncing = true;
    try {
      for (final s in scans.where((s) => s.status == 'Waiting for internet' || s.status == 'Failed').toList()) {
        s.status = 'Uploading';
        notifyListeners();
        try {
          final r = await Api.upload('/api/receipts', [File(s.path)]);
          s.serverId = ((r['items'] as List).first as Map)['id'] as String?;
          s.status = 'Synced';
          s.error = null;
        } on ApiError catch (e) {
          s.status = e.offline ? 'Waiting for internet' : 'Failed';
          if (!e.offline) s.error = e.message;
          if (e.offline) break;
        }
        await _save();
      }
    } finally {
      _syncing = false;
      notifyListeners();
    }
  }
}

final _money = RegExp(r'(\d{1,3}(?:[ ,]\d{3})*(?:[.,]\d{2}))');
final _dateRe = RegExp(r'\b(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{2}-\d{2})\b');

/// Shop (first meaningful line), date, and the total (line with TOTAL / AMOUNT DUE, else the
/// largest amount). The server re-reads every receipt; this is only for showing it right away.
Map<String, String?> parseReceipt(List<String> lines) {
  String? shop, date, total;
  for (final l in lines.take(4)) {
    if (RegExp(r'[A-Za-z]{3,}').hasMatch(l) && !RegExp(r'receipt|invoice|tax|vat|tel|www', caseSensitive: false).hasMatch(l)) { shop = l; break; }
  }
  for (final l in lines) { final m = _dateRe.firstMatch(l); if (m != null) { date = m.group(1); break; } }
  for (var k = 0; k < lines.length; k++) {
    final l = lines[k];
    if (RegExp(r'\b(grand\s*)?total\b|amount\s*due|to\s*pay', caseSensitive: false).hasMatch(l) && !RegExp(r'sub\s*-?total|total\s*items', caseSensitive: false).hasMatch(l)) {
      final m = _money.firstMatch(l) ?? (k + 1 < lines.length ? _money.firstMatch(lines[k + 1]) : null);
      if (m != null) total = m.group(1)!.replaceAll(' ', '').replaceAll(',', '.');
    }
  }
  if (total == null) {
    double best = 0;
    for (final l in lines) {
      for (final m in _money.allMatches(l)) {
        final v = double.tryParse(m.group(1)!.replaceAll(RegExp(r'[ ,](?=\d{3})'), '').replaceAll(',', '.')) ?? 0;
        if (v > best && v < 100000) { best = v; total = v.toStringAsFixed(2); }
      }
    }
  }
  return {'shop': shop, 'date': date, 'total': total};
}

/// Background task (app closed): upload whatever is waiting. Text is read again on the server.
Future<bool> backgroundSync() async {
  await Session.i.load();
  if (!Session.i.signedIn) return true;
  final r = Receipts.i;
  final p = await SharedPreferences.getInstance();
  r.scans
    ..clear()
    ..addAll(((jsonDecode(p.getString('scans') ?? '[]') as List).cast<Map<String, dynamic>>()).map(Scan.fromJson).where((s) => File(s.path).existsSync()));
  for (final s in r.scans.where((s) => s.status == 'Reading')) { s.status = 'Waiting for internet'; }
  await r.sync();
  return true;
}
