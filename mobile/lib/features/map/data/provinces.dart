// Which province a position is in, worked out on the phone so it also works without a connection.
// The real borders (geoBoundaries gbOpen: ZIMSTAT / OCHA ROSEA, CC BY 3.0 IGO); the same rules as
// the server (province.rs) and the web (provinces.ts).
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/services.dart' show rootBundle;

class Provinces {
  /// The outlines are simplified: a place this close to the border still counts as inside.
  static const _borderKm = 2.0;
  static Map<String, List<double>>? _outlines;

  static Future<void> _load() async {
    _outlines ??= (jsonDecode(await rootBundle.loadString('assets/zw-provinces.json')) as Map)
        .map((k, v) => MapEntry(k as String, [for (final n in v as List) (n as num) / 10000]));
  }

  /// The province at a position, or null outside Zimbabwe.
  static Future<String?> at(double lat, double lng) async {
    await _load();
    String? near;
    var best = _borderKm;
    final kx = 111.32 * math.cos(lat * math.pi / 180);
    const ky = 110.57;
    for (final e in _outlines!.entries) {
      final r = e.value; // lng, lat, lng, lat, …
      var inside = false;
      var j = r.length - 2;
      for (var i = 0; i < r.length; i += 2) {
        final xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
        if ((yi > lat) != (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
        final ax = (xj - lng) * kx, ay = (yj - lat) * ky, dx = (xi - xj) * kx, dy = (yi - yj) * ky;
        final len = dx * dx + dy * dy;
        final t = len == 0 ? 0.0 : (-(ax * dx + ay * dy) / len).clamp(0.0, 1.0);
        final px = ax + t * dx, py = ay + t * dy;
        final d = math.sqrt(px * px + py * py);
        if (d <= best) { best = d; near = e.key; }
        j = i;
      }
      if (inside) return e.key;
    }
    return near;
  }
}
