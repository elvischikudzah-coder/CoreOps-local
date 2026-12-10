// Road routes and live navigation maths, the same as the web app's (features/operations/navigation.ts):
// routes from OpenStreetMap data (FOSSGIS OSRM, the project's public OSRM as a fallback; only the
// start and end coordinates are sent), the same turn-by-turn wording, and the same "where am I on
// the route" maths. The last route to each place is kept on the phone, so navigation can start
// offline from where it was planned.
import 'dart:convert';
import 'dart:math' as math;

import 'package:http/http.dart' as http;
import 'package:maplibre_gl/maplibre_gl.dart';

import 'package:coreops/core/offline/offline_store.dart';

const _routers = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  'https://router.project-osrm.org/route/v1/driving',
];

class Maneuver {
  final String type;
  final String? modifier;
  final int? exit;
  const Maneuver(this.type, this.modifier, this.exit);
}

class RouteStep {
  final String text, name;
  final double km, min, startKm;
  final LatLng at;
  final Maneuver man;
  const RouteStep({required this.text, required this.name, required this.km, required this.min, required this.startKm, required this.at, required this.man});
}

class NavRoute {
  final List<LatLng> coords;
  final List<double> cum;
  final double km, min;
  final List<RouteStep> steps;
  /// The route was saved earlier (no connection now).
  final bool saved;
  const NavRoute({required this.coords, required this.cum, required this.km, required this.min, required this.steps, this.saved = false});
}

double distKm(LatLng a, LatLng b) {
  double rad(num d) => d * math.pi / 180;
  final dLat = rad(b.latitude - a.latitude), dLng = rad(b.longitude - a.longitude);
  final h = math.pow(math.sin(dLat / 2), 2) + math.cos(rad(a.latitude)) * math.cos(rad(b.latitude)) * math.pow(math.sin(dLng / 2), 2);
  return 2 * 6371.0 * math.asin(math.sqrt(h));
}

double bearing(LatLng a, LatLng b) {
  double rad(num d) => d * math.pi / 180;
  final y = math.sin(rad(b.longitude - a.longitude)) * math.cos(rad(b.latitude));
  final x = math.cos(rad(a.latitude)) * math.sin(rad(b.latitude)) - math.sin(rad(a.latitude)) * math.cos(rad(b.latitude)) * math.cos(rad(b.longitude - a.longitude));
  return (math.atan2(y, x) * 180 / math.pi + 360) % 360;
}

/// Turn-by-turn wording for an OSRM step (as on the web).
String stepText(Map st) {
  final m = (st['maneuver'] as Map?) ?? const {};
  final t = m['type'] as String?, mod = m['modifier'] as String? ?? '';
  final name = (st['name'] as String?) ?? '';
  final road = name.isNotEmpty ? ' onto $name' : '';
  if (t == 'depart') return 'Head off${name.isNotEmpty ? ' on $name' : ''}';
  if (t == 'arrive') return 'Arrive at the location';
  if (t == 'roundabout' || t == 'rotary') return m['exit'] != null ? 'At the roundabout take exit ${m['exit']}$road' : 'At the roundabout take the exit$road';
  if (t == 'continue' || t == 'new name') return 'Continue${name.isNotEmpty ? ' on $name' : ' straight'}';
  if (t == 'merge') return 'Merge$road';
  if (t == 'fork') return 'Keep ${mod.isEmpty ? 'ahead' : mod}$road';
  if (t == 'end of road') return 'At the end of the road turn $mod$road';
  if (mod == 'uturn') return 'Make a U-turn$road';
  if (mod == 'straight') return 'Go straight$road';
  return 'Turn ${mod.isEmpty ? 'ahead' : mod}$road';
}

NavRoute _build(Map rt, {bool saved = false}) {
  final coords = ((rt['geometry'] as Map)['coordinates'] as List).map((p) => LatLng((p[1] as num).toDouble(), (p[0] as num).toDouble())).toList();
  final cum = <double>[0];
  for (var i = 1; i < coords.length; i++) { cum.add(cum[i - 1] + distKm(coords[i - 1], coords[i])); }
  var start = 0.0;
  final steps = <RouteStep>[];
  for (final st in (((rt['legs'] as List?)?.firstOrNull as Map?)?['steps'] as List?) ?? const []) {
    final m = (st['maneuver'] as Map?) ?? const {};
    final loc = m['location'] as List?;
    final km = (st['distance'] as num).toDouble() / 1000;
    steps.add(RouteStep(
      text: stepText(st as Map), name: (st['name'] as String?) ?? '', km: km, min: (st['duration'] as num).toDouble() / 60, startKm: start,
      at: loc == null ? coords.first : LatLng((loc[1] as num).toDouble(), (loc[0] as num).toDouble()),
      man: Maneuver((m['type'] as String?) ?? 'turn', m['modifier'] as String?, (m['exit'] as num?)?.toInt()),
    ));
    start += km;
  }
  return NavRoute(coords: coords, cum: cum, km: (rt['distance'] as num).toDouble() / 1000, min: (rt['duration'] as num).toDouble() / 60, steps: steps, saved: saved);
}

String _key(LatLng to) => '/route/${to.latitude.toStringAsFixed(5)},${to.longitude.toStringAsFixed(5)}';

/// A driving route from [from] to [to]; offline, the last route saved for that place (or null).
Future<NavRoute?> fetchRoute(LatLng from, LatLng to) async {
  for (final base in _routers) {
    try {
      final u = Uri.parse('$base/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=full&geometries=geojson&steps=true');
      final j = jsonDecode((await http.get(u).timeout(const Duration(seconds: 15))).body) as Map;
      final rt = (j['routes'] as List?)?.firstOrNull as Map?;
      if (rt != null) {
        ReadCache.put('routes', _key(to), {'from': [from.latitude, from.longitude], 'rt': rt});
        return _build(rt);
      }
    } catch (_) {/* next router, or offline */}
  }
  final saved = await ReadCache.get('routes', _key(to));
  if (saved == null) return null;
  final m = saved.$1 as Map;
  final f = m['from'] as List;
  // Only useful if you're still near where it started.
  if (distKm(from, LatLng((f[0] as num).toDouble(), (f[1] as num).toDouble())) > 3) return null;
  return _build(m['rt'] as Map, saved: true);
}

class Located {
  final double offKm, alongKm, heading;
  final int seg;
  final LatLng point;
  const Located(this.offKm, this.alongKm, this.seg, this.point, this.heading);
}

/// Nearest point on the route to [p] (flat-earth maths per segment: fine at street scale).
Located locate(NavRoute r, LatLng p) {
  final kx = 111.32 * math.cos(p.latitude * math.pi / 180), ky = 110.57;
  var off = double.infinity, along = 0.0, seg = 0;
  var point = r.coords.first;
  for (var i = 0; i < r.coords.length - 1; i++) {
    final a = r.coords[i], b = r.coords[i + 1];
    final ax = (a.longitude - p.longitude) * kx, ay = (a.latitude - p.latitude) * ky;
    final bx = (b.longitude - p.longitude) * kx, by = (b.latitude - p.latitude) * ky;
    final dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    final t = len2 == 0 ? 0.0 : (-(ax * dx + ay * dy) / len2).clamp(0.0, 1.0);
    final x = ax + t * dx, y = ay + t * dy;
    final o = math.sqrt(x * x + y * y);
    if (o < off) {
      off = o; seg = i; along = r.cum[i] + t * (r.cum[i + 1] - r.cum[i]);
      point = LatLng(a.latitude + t * (b.latitude - a.latitude), a.longitude + t * (b.longitude - a.longitude));
    }
  }
  var k = seg;
  while (k < r.coords.length - 2 && distKm(r.coords[k], r.coords[k + 1]) < 0.001) { k++; }
  return Located(off, along, seg, point, bearing(r.coords[k], r.coords[math.min(k + 1, r.coords.length - 1)]));
}

/// Index of the next turn: the first step whose start is still ahead of you.
int nextStep(NavRoute r, double alongKm) {
  for (var i = 1; i < r.steps.length; i++) {
    if (r.steps[i].startKm > alongKm + 0.015) return i;
  }
  return r.steps.length - 1;
}

String fmtKm(double km) => km < 1 ? '${(km * 1000 / 10).round() * 10} m' : '${km.toStringAsFixed(km < 10 ? 1 : 0)} km';
String fmtMin(double m) => m < 60 ? '${math.max(1, m.round())} min' : '${m ~/ 60} h ${(m % 60).round()} min';

/// Speed limits along a route: for each stretch, where it ends (km from the start) and its limit.
/// From OpenStreetMap (the FOSSGIS Valhalla server matches the planned route to the roads; only the
/// route is sent, never your live position). Roads with no limit mapped get Zimbabwe's usual
/// limits: 60 km/h in town and on residential streets, 80 on smaller roads, 120 on main roads.
class SpeedLimits {
  final List<double> endKm;
  final List<int> kmh;
  /// The limit is the usual one for that kind of road (none is mapped).
  final List<bool> usual;
  const SpeedLimits(this.endKm, this.kmh, this.usual);

  /// The stretch at [km] along the route (null past the end).
  int? _index(double km) {
    for (var i = 0; i < endKm.length; i++) {
      if (km <= endKm[i]) return i;
    }
    return null;
  }

  int? at(double km) { final i = _index(km); return i == null ? null : kmh[i]; }
  bool usualAt(double km) { final i = _index(km); return i != null && usual[i]; }
}

int usualLimit(String? roadClass, num? density) {
  const town = {'residential', 'service_other', 'service', 'living_street'};
  if (town.contains(roadClass) || (density ?? 0) >= 6) return 60;
  if (const {'motorway', 'trunk', 'primary'}.contains(roadClass)) return 120;
  return 80;
}

SpeedLimits _limits(List edges, double routeKm) {
  final total = edges.fold<double>(0, (a, e) => a + ((e['length'] as num?)?.toDouble() ?? 0));
  final scale = total > 0 ? routeKm / total : 1.0;
  final ends = <double>[], kmh = <int>[], usual = <bool>[];
  var km = 0.0;
  for (final e in edges) {
    km += ((e['length'] as num?)?.toDouble() ?? 0) * scale;
    final mapped = (e['speed_limit'] as num?)?.toInt();
    final ok = mapped != null && mapped > 0 && mapped < 200;
    ends.add(km);
    kmh.add(ok ? mapped : usualLimit(e['road_class'] as String?, e['density'] as num?));
    usual.add(!ok);
  }
  return SpeedLimits(ends, kmh, usual);
}

/// The speed limits along [r] (kept on the phone with the route, so they work offline too).
Future<SpeedLimits?> fetchSpeedLimits(NavRoute r, LatLng to) async {
  final key = '${_key(to)}/${r.km.toStringAsFixed(2)}';
  try {
    // Every point is needed for the roads to be matched; very long routes are thinned.
    final step = math.max(1, (r.coords.length / 4000).ceil());
    final shape = [for (var i = 0; i < r.coords.length; i += step) {'lat': r.coords[i].latitude, 'lon': r.coords[i].longitude}];
    if (step > 1) shape.add({'lat': r.coords.last.latitude, 'lon': r.coords.last.longitude});
    final res = await http.post(Uri.parse('https://valhalla1.openstreetmap.de/trace_attributes'),
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({'shape': shape, 'costing': 'auto', 'shape_match': 'map_snap',
          'filters': {'attributes': ['edge.speed_limit', 'edge.length', 'edge.road_class', 'edge.density'], 'action': 'include'}})).timeout(const Duration(seconds: 25));
    final edges = (jsonDecode(res.body) as Map)['edges'] as List?;
    if (edges != null && edges.isNotEmpty) {
      ReadCache.put('limits', key, edges);
      return _limits(edges, r.km);
    }
  } catch (_) {/* offline: the saved copy */}
  final saved = await ReadCache.get('limits', key);
  return saved == null ? null : _limits(saved.$1 as List, r.km);
}
