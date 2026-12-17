// Receipt scans, offline first.
//
// 1. Capture (camera) or import (gallery / files, many at once). Camera photos are checked for
//    blur and light first (blurry photos are refused).
// 2. Read on the phone (Google ML Kit, works offline): shop, date and total straight away.
// 3. Enhance on the phone (OpenCV): a clean copy for Finance. The photo itself is kept as is.
// 4. Sync: as soon as there's internet, the photo and its clean copy go to Vantora, where the
//    server reads it again for Finance. Works in the background too (every 15 minutes).
// Every receipt stays on the phone (the gallery) after it is sent.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/painting.dart';
import 'dart:math' as math;

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image/image.dart' as img;
import 'package:path_provider/path_provider.dart';
import 'package:vantora/features/receipts/data/enhance.dart';
import 'package:vantora/features/receipts/data/receipt_parser.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:workmanager/workmanager.dart';

import 'package:vantora/core/api/api.dart';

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
  String? shop, date, total, error, serverId, number, time, currency;
  /// Approved is final: it can't be edited or deleted. [approvedBy] is the Finance person, or null
  /// while only Vantora's automatic approval stands.
  bool approved = false;
  /// A colleague's receipt I'm adding: theirs once sent ([forId] goes with the upload).
  String? forId, forName;
  /// A colleague who added this receipt of mine for me.
  String? addedBy;
  /// What was saved differently from the receipt ("Total: the receipt reads 43.21, saved as 49.69…").
  List<String> changes = const [];
  bool checkValues = false;
  String? approvedBy;
  String get approvedText => approvedBy == null ? 'Approved automatically' : 'Approved by $approvedBy';
  /// The OpenCV copy (null until made, or for PDFs).
  String? enhancedPath;
  List<String> ops;
  final String mime;
  int lines;
  List<String> text; // what the phone read, line by line (sent with the upload)
  Scan({required this.id, required this.path, required this.takenAt, this.status = 'Reading', this.shop, this.date, this.total, this.error, this.serverId, this.lines = 0,
      this.number, this.time, this.currency, this.text = const [], this.enhancedPath, this.ops = const [], this.mime = 'image/jpeg'});

  bool get isPdf => mime == 'application/pdf';
  /// The receipt's own date when it was read, else the day it was scanned (for the gallery).
  DateTime get day => DateTime.tryParse(date ?? '') ?? DateTime(takenAt.year, takenAt.month, takenAt.day);

  /// The phone's reading, sent with the photo; the server merges it with its own.
  Map<String, dynamic> get reading => {'shop': shop, 'number': number, 'date': date, 'time': time, 'currency': currency, 'total': total, 'lines': text};

  Map<String, dynamic> toJson() => {'id': id, 'path': path, 'takenAt': takenAt.toIso8601String(), 'status': status, 'shop': shop, 'date': date, 'total': total, 'error': error,
        'serverId': serverId, 'lines': lines, 'number': number, 'time': time, 'currency': currency, 'text': text, 'enhanced': enhancedPath, 'ops': ops, 'mime': mime,
        'approved': approved, 'approvedBy': approvedBy, 'forId': forId, 'forName': forName, 'addedBy': addedBy, 'changes': changes, 'checkValues': checkValues};
  static Scan fromJson(Map<String, dynamic> j) => Scan(id: j['id'], path: j['path'], takenAt: DateTime.parse(j['takenAt']), status: j['status'], shop: j['shop'], date: j['date'],
      total: j['total'], error: j['error'], serverId: j['serverId'], lines: j['lines'] ?? 0, number: j['number'], time: j['time'], currency: j['currency'],
      text: ((j['text'] as List?) ?? const []).cast<String>(), enhancedPath: j['enhanced'] as String?, ops: ((j['ops'] as List?) ?? const []).cast<String>(),
      mime: j['mime'] as String? ?? 'image/jpeg')
    ..approved = j['approved'] == true
    ..approvedBy = j['approvedBy'] as String?
    ..forId = j['forId'] as String?
    ..forName = j['forName'] as String?
    ..addedBy = j['addedBy'] as String?
    ..changes = ((j['changes'] as List?) ?? const []).cast<String>()
    ..checkValues = j['checkValues'] == true;

  /// The server's view of it: approval, whose it is, and values that don't match the receipt.
  void follow(Map it) {
    approved = it['approved'] == true;
    approvedBy = it['approved_by'] as String?;
    forName = it['mine'] == false ? it['owner_name'] as String? : null;
    addedBy = it['mine'] != false && it['uploaded_by'] != null && it['uploaded_by'] != it['user_id'] ? it['uploaded_by_name'] as String? : null;
    checkValues = it['check_values'] == true;
    changes = [for (final c in (it['changes'] as List?) ?? const [])
      '${c['field']}: the receipt reads ${c['read']}, saved as ${c['saved']}${c['by'] != null ? ', by ${c['by']}' : ''}.${c['on_receipt'] == false ? ' ${c['saved']} isn’t printed on the receipt.' : ''}'];
  }
}

class Receipts extends ChangeNotifier {
  Receipts._();
  static final Receipts i = Receipts._();
  final List<Scan> scans = [];

  /// The colleague whose receipts are being added now (null: mine). Set only while the person is
  /// adding them, so the next receipt isn't given to a colleague by mistake.
  (String, String)? addingFor;
  bool _syncing = false;
  Timer? _alive;

  /// While the app runs it says so every 20 s; the background task leaves receipts to the app then
  /// (the two would otherwise overwrite each other's list).
  static const _aliveKey = 'receipts_app_alive';
  void _heartbeat() {
    Future<void> beat() async => (await SharedPreferences.getInstance()).setInt(_aliveKey, DateTime.now().millisecondsSinceEpoch);
    unawaited(beat());
    _alive ??= Timer.periodic(const Duration(seconds: 20), (_) => beat());
  }

  /// Receipts just added are sent by Android soon after the app is closed (once there's a
  /// connection), not only at the next 15-minute background run.
  void _sendSoonEvenIfClosed() {
    if (!Platform.isAndroid) return;
    unawaited(Workmanager().registerOneOffTask('sync-receipts-now', 'sync-receipts',
        initialDelay: const Duration(minutes: 1),
        constraints: Constraints(networkType: NetworkType.connected),
        existingWorkPolicy: ExistingWorkPolicy.replace).catchError((_) {}));
  }
  StreamSubscription? _net;

  int get pending => scans.where((s) => s.status != 'Synced').length;

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    scans
      ..clear()
      // Sent receipts whose photo was tidied away stay listed (shown from the server).
      ..addAll(((jsonDecode(p.getString('scans') ?? '[]') as List).cast<Map<String, dynamic>>()).map(Scan.fromJson)
          .where((s) => File(s.path).existsSync() || (s.status == 'Synced' && s.serverId != null)));
    // Sync whenever the connection comes back.
    _net ??= Connectivity().onConnectivityChanged.listen((r) { if (!r.contains(ConnectivityResult.none)) sync(); });
    _heartbeat();
    // Closed while sending: send again (the same Idempotency-Key, so the server never keeps it twice).
    for (final s in scans.where((s) => s.status == 'Uploading')) { s.status = 'Waiting for internet'; }
    // Closed while reading: read it now.
    for (final s in scans.where((s) => s.status == 'Reading')) { unawaited(_read(s)); }
    notifyListeners();
    unawaited(sync().then((_) => tidy()));
  }

  /// Keeps receipts from filling the device: a receipt already sent to Vantora has its photos
  /// removed from the device after 14 days, or sooner (oldest first) while the receipts here take
  /// more than 150 MB. The receipt stays listed and is shown from the server.
  Future<void> tidy({bool everythingSent = false}) async {
    final sent = scans.where((s) => s.status == 'Synced' && s.serverId != null && File(s.path).existsSync()).toList()
      ..sort((a, b) => a.takenAt.compareTo(b.takenAt));
    int sizeOf(Scan s) => [s.path, s.enhancedPath].whereType<String>().map(File.new).where((f) => f.existsSync()).fold(0, (a, f) => a + f.lengthSync());
    var total = scans.fold<int>(0, (a, s) => a + sizeOf(s));
    final old = DateTime.now().subtract(const Duration(days: 14));
    for (final s in sent) {
      if (!everythingSent && !s.takenAt.isBefore(old) && total <= 150 * 1024 * 1024) continue;
      total -= sizeOf(s);
      for (final p in [s.path, s.enhancedPath].whereType<String>()) { try { await File(p).delete(); } catch (_) {} }
    }
    notifyListeners();
  }

  /// The photo to show: from the device when it's still here, otherwise from Vantora.
  ImageProvider imageOf(Scan s, {bool enhanced = true, int? cacheWidth}) {
    final local = enhanced && s.enhancedPath != null && File(s.enhancedPath!).existsSync() ? s.enhancedPath! : s.path;
    final ImageProvider p = File(local).existsSync()
        ? FileImage(File(local))
        : NetworkImage('${Session.i.server}/api/receipts/${s.serverId}/file${enhanced ? '?version=enhanced' : ''}', headers: {'Authorization': 'Bearer ${Session.i.token}'});
    return cacheWidth == null ? p : ResizeImage(p, width: cacheWidth);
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
    final s = Scan(id: id, path: f.path, takenAt: DateTime.now())..forId = addingFor?.$1..forName = addingFor?.$2;
    scans.insert(0, s);
    await _save();
    _sendSoonEvenIfClosed();
    unawaited(_read(s).then((_) => sync()));
    return s;
  }

  /// Photos or PDFs picked from the gallery or files: kept, read and enhanced like a scan.
  /// Many at once is fine — they're read one after another, then sent.
  Future<int> import(List<File> files) async {
    final dir = Directory('${(await getApplicationDocumentsDirectory()).path}/receipts');
    await dir.create(recursive: true);
    final added = <Scan>[];
    final colleague = addingFor;
    for (final f in files) {
      final lower = f.path.toLowerCase();
      final pdf = lower.endsWith('.pdf');
      if (!pdf && !RegExp(r'\.(jpe?g|png|webp|heic)$').hasMatch(lower)) continue;
      final id = '${DateTime.now().microsecondsSinceEpoch}${added.length}';
      final ext = pdf ? 'pdf' : lower.endsWith('.png') ? 'png' : 'jpg';
      final copy = await f.copy('${dir.path}/$id.$ext');
      final s = Scan(id: id, path: copy.path, takenAt: DateTime.now(), mime: pdf ? 'application/pdf' : ext == 'png' ? 'image/png' : 'image/jpeg',
          status: pdf ? 'Waiting for internet' : 'Reading')..forId = colleague?.$1..forName = colleague?.$2;
      scans.insert(0, s);
      added.add(s);
    }
    await _save();
    if (added.isNotEmpty) _sendSoonEvenIfClosed();
    unawaited(() async {
      for (final s in added.where((s) => !s.isPdf)) { await _read(s); }
      await sync();
    }());
    return added.length;
  }

  Future<void> remove(Scan s) async {
    scans.remove(s);
    try { await File(s.path).delete(); } catch (_) {}
    if (s.enhancedPath != null) { try { await File(s.enhancedPath!).delete(); } catch (_) {} }
    await _save();
  }

  /// Deletes a receipt from this phone and, once sent, from Vantora too (queued while offline).
  /// Throws [ApiError] when Vantora refuses — e.g. it's on a claim that was already submitted.
  Future<void> deleteEverywhere(Scan s) async {
    if (s.serverId != null) {
      try {
        await Api.delete('/api/receipts/${s.serverId}');
      } on ApiError catch (e) {
        if (e.status != 404) rethrow; // already gone from Vantora
      }
    }
    await remove(s);
  }

  /// Corrects what was read. A receipt already sent updates its draft claim on Vantora (queued
  /// while offline); one still on the phone is sent with the corrected details.
  Future<void> edit(Scan s, {required String shop, required String date, required String total, required String currency, required String category, String description = ''}) async {
    if (s.serverId != null) {
      await Api.post('/api/receipts/${s.serverId}/review', {
        'merchant': shop, 'expense_date': date, 'category': category, 'amount': double.tryParse(total.replaceAll(',', '')),
        'currency': currency, 'description': description,
      });
    }
    s
      ..shop = shop
      ..date = date
      ..total = total
      ..currency = currency;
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
        ..text = lines.take(200).toList()
        ..shop = p['shop']
        ..number = p['number']
        ..date = p['date']
        ..time = p['time']
        ..currency = p['currency']
        ..total = p['total']
        ..error = lines.length < 4 ? 'Little text found — the photo may be hard to read. Retake it if the total is missing.' : null;
    } catch (e) {
      s.error = 'Could not read on the phone; Vantora will read it after upload.';
    } finally {
      await rec.close();
    }
    // Then a clean copy for Finance (OpenCV, in the background so the app stays smooth).
    try {
      final e = await compute(enhanceReceipt, await File(s.path).readAsBytes());
      if (e != null) {
        final f = File(s.path.replaceFirst(RegExp(r'\.\w+$'), '-enhanced.jpg'));
        await f.writeAsBytes(e.jpeg, flush: true);
        s.enhancedPath = f.path;
        s.ops = e.ops;
      }
    } catch (_) {}
    if (s.status == 'Reading') s.status = 'Waiting for internet';
    await _save();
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
          final enhanced = s.enhancedPath != null && File(s.enhancedPath!).existsSync() ? {'enhanced': File(s.enhancedPath!)} : const <String, File>{};
          // The phone's reading goes with the photo; a photo the phone hasn't read yet (the app was
          // closed first) is read by the server instead.
          final read = !s.isPdf && s.text.isNotEmpty;
          final r = await Api.upload('/api/receipts', [File(s.path)], fields: {if (read) 'reading': jsonEncode(s.reading), 'for': ?s.forId}, extra: enhanced, key: 'receipt-${s.id}');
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
      await _pull();
    } finally {
      _syncing = false;
      notifyListeners();
    }
  }

  /// Everything on the account shows on every device: receipts sent from another phone or the
  /// web are listed here too (shown from Vantora), details follow what was reviewed there, and
  /// sent receipts deleted elsewhere disappear. Receipts still waiting on this phone are kept.
  Future<void> _pull() async {
    try {
      final r = await Api.get('/api/receipts');
      final items = ((r['items'] as List?) ?? const []).cast<Map>();
      final byServer = {for (final s in scans.where((s) => s.serverId != null)) s.serverId!: s};
      final seen = <String>{};
      String? str(dynamic v) => v == null || '$v'.isEmpty ? null : '$v';
      for (final it in items) {
        final id = it['id'] as String;
        seen.add(id);
        final shop = str(it['merchant'] ?? it['read_shop']);
        final total = (it['amount'] ?? it['read_total']) as num?;
        final currency = str(it['currency'] ?? it['read_currency']);
        final date = str(it['expense_date'] ?? it['read_date']);
        final mine = byServer[id];
        if (mine != null) {
          // Reviewed on the web or another phone: show what was confirmed there.
          mine
            ..shop = shop ?? mine.shop
            ..total = total?.toStringAsFixed(2) ?? mine.total
            ..currency = currency ?? mine.currency
            ..date = date ?? mine.date
            ..follow(it);
        } else {
          scans.add(Scan(
            id: 'server-$id', path: '', serverId: id, status: 'Synced',
            takenAt: DateTime.tryParse('${it['created_at']}')?.toLocal() ?? DateTime.now(),
            shop: shop, total: total?.toStringAsFixed(2), currency: currency, date: date,
            mime: str(it['mime']) ?? 'image/jpeg',
          )..follow(it));
        }
      }
      scans.removeWhere((s) => s.status == 'Synced' && s.serverId != null && !seen.contains(s.serverId));
      scans.sort((a, b) => b.takenAt.compareTo(a.takenAt));
      await _save();
    } catch (_) {
      // Offline or not allowed: the phone's own list stays as it is.
    }
  }
}

/// Background task (app closed): upload whatever is waiting. Photos the phone hadn't read yet are
/// read on the server.
Future<bool> backgroundSync() async {
  await Session.i.load();
  if (!Session.i.signedIn) return true;
  final r = Receipts.i;
  final p = await SharedPreferences.getInstance();
  await p.reload();
  // The app is open (it said so in the last minute): it sends its own receipts.
  final alive = p.getInt(Receipts._aliveKey) ?? 0;
  if (DateTime.now().millisecondsSinceEpoch - alive < 60 * 1000) return true;
  r.scans
    ..clear()
    ..addAll(((jsonDecode(p.getString('scans') ?? '[]') as List).cast<Map<String, dynamic>>()).map(Scan.fromJson).where((s) => File(s.path).existsSync()));
  // Not read on the phone yet, or closed while sending: send it (the server reads unread photos).
  for (final s in r.scans.where((s) => s.status == 'Reading' || s.status == 'Uploading')) { s.status = 'Waiting for internet'; }
  await r.sync();
  return true;
}
