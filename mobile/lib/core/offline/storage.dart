// Keeps Vantora small on the device: limits for the read cache and memory, temporary files
// cleared, and "Free up space". Receipts already sent are removed from the device after a while
// (they stay on the server and are shown from there) — see Receipts.tidy().
import 'dart:io';

import 'package:flutter/painting.dart';
import 'package:path_provider/path_provider.dart';

class DeviceStorage {
  /// The read cache never grows past this (oldest pages go first).
  static const cacheLimit = 25 * 1024 * 1024;
  /// A single page bigger than this isn't kept offline.
  static const cacheEntryLimit = 1024 * 1024;

  /// At app start: cap image memory, clear old temporary files (picker copies, camera shots).
  static Future<void> startup() async {
    final images = PaintingBinding.instance.imageCache;
    images.maximumSizeBytes = 48 * 1024 * 1024;
    images.maximumSize = 250;
    await clearTemp(olderThan: const Duration(hours: 6));
    await trimCache();
  }

  static Future<void> clearTemp({Duration olderThan = Duration.zero}) async {
    try {
      final tmp = await getTemporaryDirectory();
      final now = DateTime.now();
      await for (final e in tmp.list(recursive: true, followLinks: false)) {
        if (e is File) {
          try { if (now.difference(await e.lastModified()) >= olderThan) await e.delete(); } catch (_) {}
        }
      }
    } catch (_) {}
  }

  static Future<Directory> _cacheDir() async => Directory('${(await getApplicationSupportDirectory()).path}${Platform.pathSeparator}cache');

  /// Removes the oldest cached pages until the cache is under its limit.
  static Future<void> trimCache() async {
    try {
      final d = await _cacheDir();
      if (!await d.exists()) return;
      final files = <(File, int, DateTime)>[];
      await for (final e in d.list()) {
        if (e is File) { final st = await e.stat(); files.add((e, st.size, st.modified)); }
      }
      var total = files.fold<int>(0, (a, f) => a + f.$2);
      files.sort((a, b) => a.$3.compareTo(b.$3));
      for (final f in files) {
        if (total <= cacheLimit) break;
        try { await f.$1.delete(); total -= f.$2; } catch (_) {}
      }
    } catch (_) {}
  }

  static Future<int> _size(Directory d) async {
    var n = 0;
    try {
      if (!await d.exists()) return 0;
      await for (final e in d.list(recursive: true, followLinks: false)) { if (e is File) n += await e.length(); }
    } catch (_) {}
    return n;
  }

  /// Space Vantora uses on this device, in bytes: (receipts, cache, temporary).
  static Future<(int, int, int)> usage() async {
    final docs = await getApplicationDocumentsDirectory();
    return (
      await _size(Directory('${docs.path}${Platform.pathSeparator}receipts')),
      await _size(await _cacheDir()),
      await _size(await getTemporaryDirectory()),
    );
  }

  static String human(int bytes) => bytes < 1024 * 1024 ? '${(bytes / 1024).ceil()} KB' : '${(bytes / 1024 / 1024).toStringAsFixed(1)} MB';
}
