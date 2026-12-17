// Offline-first data for every screen:
//
// * ReadCache — the last answer for each GET, kept on the device per person, so screens open
//   offline with what was last seen.
// * Outbox — changes made while offline (claims, requests, petty cash, food orders…), kept on the
//   device and sent in order when Vantora can be reached again. Each change carries an
//   Idempotency-Key, so a resend never creates a duplicate on the server.
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

import 'package:vantora/core/offline/storage.dart';

Future<Directory> _dir(String name) async {
  final d = Directory('${(await getApplicationSupportDirectory()).path}${Platform.pathSeparator}$name');
  if (!await d.exists()) await d.create(recursive: true);
  return d;
}

String _safe(String s) => base64Url.encode(utf8.encode(s)).replaceAll('=', '');

class ReadCache {
  static Future<File> _file(String scope, String path) async => File('${(await _dir('cache')).path}${Platform.pathSeparator}${_safe('$scope|$path')}.json');

  static int _writes = 0;
  static Future<void> put(String scope, String path, dynamic data) async {
    try {
      final text = jsonEncode({'at': DateTime.now().toIso8601String(), 'data': data});
      if (text.length > DeviceStorage.cacheEntryLimit) return; // big pages aren't kept offline
      await (await _file(scope, path)).writeAsString(text);
      if (++_writes % 25 == 0) await DeviceStorage.trimCache();
    } catch (_) {}
  }

  /// The last saved answer and when it was saved, or null.
  static Future<(dynamic, DateTime)?> get(String scope, String path) async {
    try {
      final f = await _file(scope, path);
      if (!await f.exists()) return null;
      final m = jsonDecode(await f.readAsString()) as Map;
      return (m['data'], DateTime.parse(m['at'] as String));
    } catch (_) {
      return null;
    }
  }

  /// Signing out: nothing of this person's stays on the device.
  static Future<void> clear() async {
    try { await (await _dir('cache')).delete(recursive: true); } catch (_) {}
  }
}

class OutboxItem {
  final String key, method, path, label;
  final Map<String, dynamic> body;
  /// Photos/files sent with the change (form field → copy kept in the app's own storage).
  final Map<String, String> files;
  final DateTime created;
  int attempts;
  String? error;
  OutboxItem({required this.key, required this.method, required this.path, required this.body, required this.label, required this.created, this.files = const {}, this.attempts = 0, this.error});

  Map<String, dynamic> toJson() => {'key': key, 'method': method, 'path': path, 'body': body, 'files': files, 'label': label, 'created': created.toIso8601String(), 'attempts': attempts, 'error': error};
  static OutboxItem fromJson(Map m) => OutboxItem(
        key: m['key'] as String, method: m['method'] as String, path: m['path'] as String, label: m['label'] as String? ?? 'Change',
        body: Map<String, dynamic>.from(m['body'] as Map? ?? {}), files: Map<String, String>.from(m['files'] as Map? ?? {}), created: DateTime.parse(m['created'] as String),
        attempts: (m['attempts'] as num?)?.toInt() ?? 0, error: m['error'] as String?);
}

/// Sends one change; returns normally when the server accepted (or refused) it, throws
/// [OfflineError] when Vantora couldn't be reached.
typedef Sender = Future<dynamic> Function(OutboxItem item);

class OfflineError implements Exception {}

class Outbox extends ChangeNotifier {
  Outbox._();
  static final Outbox i = Outbox._();

  final List<OutboxItem> items = [];
  bool sending = false;
  bool _loaded = false;
  Sender? sender;

  int get waiting => items.where((x) => x.error == null).length;
  int get failed => items.where((x) => x.error != null).length;

  static String newKey() {
    final r = Random.secure();
    return 'co-${DateTime.now().microsecondsSinceEpoch}-${List.generate(8, (_) => r.nextInt(36).toRadixString(36)).join()}';
  }

  Future<File> get _file async => File('${(await _dir('outbox')).path}${Platform.pathSeparator}outbox.json');

  Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final f = await _file;
      if (await f.exists()) items.addAll((jsonDecode(await f.readAsString()) as List).map((x) => OutboxItem.fromJson(x as Map)));
    } catch (_) {}
    notifyListeners();
  }

  Future<void> _save() async {
    try { await (await _file).writeAsString(jsonEncode(items.map((x) => x.toJson()).toList())); } catch (_) {}
  }

  /// Keeps copies of files for a waiting change (the originals may be temporary photos).
  static Future<Map<String, String>> keepFiles(String key, Map<String, File> files) async {
    final dir = await _dir('outbox');
    final out = <String, String>{};
    for (final e in files.entries) {
      final name = e.value.uri.pathSegments.last;
      out[e.key] = (await e.value.copy('${dir.path}${Platform.pathSeparator}$key-${e.key}-$name')).path;
    }
    return out;
  }

  Future<void> _dropFiles(OutboxItem item) async {
    for (final f in item.files.values) { try { await File(f).delete(); } catch (_) {} }
  }

  Future<void> add(OutboxItem item) async {
    await load();
    items.add(item);
    await _save();
    notifyListeners();
  }

  /// Changes waiting for one endpoint (to show them in lists as "Waiting to send").
  List<OutboxItem> pendingFor(String path) => items.where((x) => x.path.split('?').first == path).toList();

  Future<void> discard(OutboxItem item) async {
    items.remove(item);
    await _dropFiles(item);
    await _save();
    notifyListeners();
  }

  /// Puts a change Vantora refused back in the queue and tries again.
  Future<int> retry(OutboxItem item) async {
    item.error = null;
    await _save();
    notifyListeners();
    return flush();
  }

  /// Sends everything waiting, oldest first. Stops at the first "can't reach Vantora"; a change
  /// the server refuses (e.g. no longer allowed) is kept with the reason so the person can see it.
  Future<int> flush() async {
    await load();
    if (sending || sender == null) return 0;
    sending = true;
    notifyListeners();
    var sent = 0;
    try {
      for (final item in [...items.where((x) => x.error == null)]) {
        item.attempts++;
        try {
          await sender!(item);
          items.remove(item);
          await _dropFiles(item);
          sent++;
        } on OfflineError {
          break;
        } catch (e) {
          item.error = e.toString();
        }
        await _save();
        notifyListeners();
      }
    } finally {
      sending = false;
      notifyListeners();
    }
    return sent;
  }

  Future<void> clear() async {
    for (final i in items) { await _dropFiles(i); }
    items.clear();
    await _save();
    notifyListeners();
  }
}
