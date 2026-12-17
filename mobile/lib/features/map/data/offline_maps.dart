// Maps kept on the phone for work away from any connection: all of Zimbabwe at overview zooms
// (country, provinces, towns, main roads) and street level around every compliance location the
// person can see. Downloaded in the background when the compliance screens open on Wi-Fi, at most
// once a week (new locations are added at once). OpenStreetMap tiles from OpenFreeMap (free, no
// key; client-side caching is allowed). Removed when the person signs out.
import 'dart:io';
import 'dart:math' as math;

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:vantora/features/map/data/mapstyle.dart';

class OfflineMaps {
  static bool _busy = false;
  static const _country = 'zimbabwe';

  // The app must stay small on the phone: at most this many saved tiles (typically 10-25 KB each),
  // and this much for map areas that were only looked at (the oldest are dropped first).
  static const _maxSavedTiles = 2000;
  static const _maxViewedBytes = 20 * 1024 * 1024;

  /// The style the downloads are made with (OpenFreeMap tiles, as used whenever the Vantora
  /// server can't be reached), saved as a file because downloads need a style address.
  static Future<String> _styleUrl() async {
    final f = File('${(await getApplicationSupportDirectory()).path}${Platform.pathSeparator}offline-style.json');
    final was = LocalMap.available;
    LocalMap.available = false;
    try { await f.writeAsString(vantoraStyle(dark: false)); } finally { LocalMap.available = was; }
    return Uri.file(f.path).toString();
  }

  /// Makes sure the country and these locations are saved (quietly; failures are retried next time).
  static Future<void> keep(List<Map<String, dynamic>> locations) async {
    if (_busy) return;
    _busy = true;
    try {
      await setMaximumAmbientCacheSize(_maxViewedBytes);
      final net = await Connectivity().checkConnectivity();
      if (!net.contains(ConnectivityResult.wifi) && !net.contains(ConnectivityResult.ethernet)) return; // spare mobile data
      final have = {for (final r in await getListOfRegions()) '${r.metadata['name']}'};
      final p = await SharedPreferences.getInstance();
      final last = DateTime.tryParse(p.getString('offline_maps_at') ?? '');
      final week = last == null || DateTime.now().difference(last).inDays >= 7;
      final todo = <(String, LatLngBounds, double, double)>[
        if (!have.contains(_country) || week)
          (_country, LatLngBounds(southwest: LatLng(zimSouthWest[0], zimSouthWest[1]), northeast: LatLng(zimNorthEast[0], zimNorthEast[1])), 5, 9),
        for (final l in locations)
          if (l['lat'] != null && (!have.contains('loc:${l['id']}') || week))
            ('loc:${l['id']}', _around((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble(), 3), 10, 14),
      ];
      if (todo.isEmpty) return;
      await setOfflineTileCountLimit(_maxSavedTiles);
      final style = await _styleUrl();
      for (final (name, bounds, minZ, maxZ) in todo) {
        try {
          // Replace an older copy of the same area.
          for (final r in await getListOfRegions()) { if (r.metadata['name'] == name) await deleteOfflineRegion(r.id); }
          await downloadOfflineRegion(OfflineRegionDefinition(bounds: bounds, mapStyleUrl: style, minZoom: minZ, maxZoom: maxZ), metadata: {'name': name});
        } catch (_) {/* next time */}
      }
      await p.setString('offline_maps_at', DateTime.now().toIso8601String());
    } catch (_) {
      // Offline maps are a bonus; never get in the way.
    } finally {
      _busy = false;
    }
  }

  /// A box of about [km] around a point.
  static LatLngBounds _around(double lat, double lng, double km) {
    final dLat = km / 110.57, dLng = km / (111.32 * math.cos(lat * math.pi / 180));
    return LatLngBounds(southwest: LatLng(lat - dLat, lng - dLng), northeast: LatLng(lat + dLat, lng + dLng));
  }

  /// How many areas are saved (for the overview).
  static Future<int> savedAreas() async {
    try { return (await getListOfRegions()).where((r) => '${r.metadata['name']}'.startsWith('loc:')).length; } catch (_) { return 0; }
  }

  /// Signing out: the maps of this person's locations don't stay on the phone.
  static Future<void> clear() async {
    try { for (final r in await getListOfRegions()) { await deleteOfflineRegion(r.id); } } catch (_) {}
  }
}
