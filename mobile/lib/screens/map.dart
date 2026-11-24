// Locations: map with pins (or a list, nearest first). Tap one for its card: distance, arrival
// time by road and directions in the phone's maps app. Your position is used only on this
// screen, on the phone; the route is fetched from the OSRM routing service (start and end
// coordinates only).
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../logo.dart';
import '../theme.dart';

class MapTab extends StatefulWidget {
  const MapTab({super.key});
  @override
  State<MapTab> createState() => _MapTabState();
}

class _Route {
  final double km, minutes;
  final List<LatLng> line;
  _Route(this.km, this.minutes, this.line);
}

class _MapTabState extends State<MapTab> {
  final map = MapController();
  List<Map<String, dynamic>> locs = [];
  LatLng? me;
  Map<String, dynamic>? sel;
  _Route? route;
  bool listView = false, loading = true, routing = false;
  String? error;
  String q = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/api/compliance/locations');
      locs = (r['items'] as List).cast<Map<String, dynamic>>();
    } on ApiError catch (e) {
      error = e.message;
    }
    setState(() => loading = false);
    _locate();
  }

  Future<void> _locate() async {
    try {
      var p = await Geolocator.checkPermission();
      if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
      if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return;
      final pos = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 15)));
      setState(() => me = LatLng(pos.latitude, pos.longitude));
    } catch (_) {}
  }

  double? _km(Map l) => me == null ? null : const Distance().as(LengthUnit.Meter, me!, LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble())) / 1000;

  List<Map<String, dynamic>> get _sorted {
    final f = locs.where((l) => q.isEmpty || '${l['name']} ${l['province']} ${l['loc_type']}'.toLowerCase().contains(q.toLowerCase())).toList();
    if (me != null) f.sort((a, b) => _km(a)!.compareTo(_km(b)!));
    return f;
  }

  Future<void> _select(Map<String, dynamic> l, {bool move = true}) async {
    setState(() { sel = l; route = null; listView = false; });
    final dest = LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble());
    if (move) map.move(dest, math.max(map.camera.zoom, 13));
    if (me == null) return;
    setState(() => routing = true);
    try {
      final u = Uri.parse('https://router.project-osrm.org/route/v1/driving/${me!.longitude},${me!.latitude};${dest.longitude},${dest.latitude}?overview=simplified&geometries=geojson');
      final r = jsonDecode((await http.get(u).timeout(const Duration(seconds: 12))).body) as Map<String, dynamic>;
      final rt = (r['routes'] as List).first as Map<String, dynamic>;
      final pts = ((rt['geometry'] as Map)['coordinates'] as List).map((p) => LatLng((p[1] as num).toDouble(), (p[0] as num).toDouble())).toList();
      if (mounted && sel == l) setState(() => route = _Route((rt['distance'] as num) / 1000, (rt['duration'] as num) / 60, pts));
    } catch (_) {
      // Offline or routing unavailable: estimate from the straight-line distance (shown as an estimate).
    } finally {
      if (mounted) setState(() => routing = false);
    }
  }

  Future<void> _directions(Map l) async {
    final u = Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${l['lat']},${l['lng']}&travelmode=driving');
    if (!await launchUrl(u, mode: LaunchMode.externalApplication)) {
      await launchUrl(Uri.parse('geo:${l['lat']},${l['lng']}?q=${l['lat']},${l['lng']}(${Uri.encodeComponent(l['name'] as String)})'));
    }
  }

  static String _eta(double minutes) => minutes < 60 ? '${minutes.round()} min' : '${minutes ~/ 60} h ${(minutes % 60).round()} min';

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Locations'),
        leading: sel != null ? IconButton(tooltip: 'Close', icon: const Icon(Icons.close), onPressed: () => setState(() { sel = null; route = null; })) : null,
        actions: [
          TextButton.icon(onPressed: () => setState(() => listView = !listView), icon: Icon(listView ? Icons.map_outlined : Icons.list), label: Text(listView ? 'Map' : 'List')),
        ],
      ),
      body: loading ? const Center(child: LogoLoader(size: 48)) : error != null ? Center(child: Text(error!, style: TextStyle(color: c.ink2))) : listView ? _list(c) : _map(c),
    );
  }

  Widget _map(C c) {
    final markers = <Marker>[
      for (final l in locs)
        Marker(
          point: LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble()),
          width: 40, height: 40, alignment: Alignment.topCenter,
          child: GestureDetector(onTap: () => _select(l, move: false), child: Icon(Icons.location_on, size: 40, color: sel == l ? c.error : c.primary)),
        ),
      if (me != null) Marker(point: me!, width: 22, height: 22, child: Container(decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0xFF3B82F6), border: Border.all(color: Colors.white, width: 3)))),
    ];
    return Stack(children: [
      FlutterMap(
        mapController: map,
        options: MapOptions(initialCenter: me ?? const LatLng(-19.0, 29.85), initialZoom: me == null ? 6 : 12, onTap: (_, __) => setState(() { sel = null; route = null; })),
        children: [
          TileLayer(urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', userAgentPackageName: 'co.coreops.app'),
          if (route != null) PolylineLayer(polylines: [Polyline(points: route!.line, strokeWidth: 5, color: c.primary)]),
          MarkerLayer(markers: markers),
          const RichAttributionWidget(attributions: [TextSourceAttribution('OpenStreetMap contributors')]),
        ],
      ),
      Positioned(right: 16, bottom: sel == null ? 88 : 230, child: FloatingActionButton.small(heroTag: 'me', tooltip: 'My location', onPressed: () async {
        await _locate();
        if (me != null) map.move(me!, 14);
      }, child: const Icon(Icons.my_location))),
      if (sel == null)
        Positioned(left: 16, right: 16, bottom: 16, child: FilledButton.icon(
          onPressed: () => setState(() => listView = true), icon: const Icon(Icons.search), label: Text(me == null ? 'Search locations' : 'Nearest locations'))),
      if (sel != null) Positioned(left: 12, right: 12, bottom: 12, child: _card(c, sel!)),
    ]);
  }

  Widget _card(C c, Map<String, dynamic> l) {
    final km = _km(l);
    final eta = route != null ? '${_eta(route!.minutes)} · ${route!.km.toStringAsFixed(1)} km by road' : km != null ? (routing ? 'Working out the route…' : '~${_eta(km * 1.3 / 60 * 60)} (estimate) · ${km.toStringAsFixed(1)} km') : 'Turn on location for distance and ETA';
    return Material(
      color: c.surface,
      elevation: 8,
      borderRadius: BorderRadius.circular(24),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: c.line, borderRadius: BorderRadius.circular(2)))),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: Text(l['name'] as String, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: c.inkStrong))),
            if (km != null) Text('${km.toStringAsFixed(1)} km', style: TextStyle(color: c.ink2, fontWeight: FontWeight.w600)),
          ]),
          const SizedBox(height: 4),
          Text('${l['loc_type']} · ${l['province']}${l['partner_name'] != null ? ' · ${l['partner_name']}' : ''}', style: TextStyle(color: c.ink2)),
          const SizedBox(height: 8),
          Row(children: [Icon(Icons.schedule, size: 16, color: c.success), const SizedBox(width: 6), Expanded(child: Text(eta, style: TextStyle(color: c.success, fontWeight: FontWeight.w500)))]),
          const SizedBox(height: 10),
          Wrap(spacing: 6, children: [
            if (l['score'] != null) _chip(c, 'Compliance ${l['score']}%'),
            if (l['head_teller'] != null) _chip(c, 'Head teller: ${l['head_teller']}'),
            if (l['managers'] != null) _chip(c, l['managers'] as String),
          ]),
          const SizedBox(height: 12),
          SizedBox(width: double.infinity, child: FilledButton.icon(onPressed: () => _directions(l), icon: const Icon(Icons.navigation_outlined), label: const Text('Directions'))),
        ]),
      ),
    );
  }

  Widget _chip(C c, String t) => Container(margin: const EdgeInsets.only(top: 4), padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: c.muted, borderRadius: BorderRadius.circular(8)), child: Text(t, style: TextStyle(fontSize: 12, color: c.ink2)));

  Widget _list(C c) {
    final items = _sorted;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
        child: Row(children: [
          Expanded(child: TextField(onChanged: (v) => setState(() => q = v), decoration: const InputDecoration(hintText: 'Search locations', prefixIcon: Icon(Icons.search), isDense: true))),
          const SizedBox(width: 10),
          Text(me == null ? 'A–Z' : 'Nearest', style: TextStyle(color: c.ink2)),
        ]),
      ),
      Expanded(
        child: ListView.separated(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
          itemCount: items.length,
          separatorBuilder: (_, __) => const SizedBox(height: 10),
          itemBuilder: (_, i) {
            final l = items[i];
            final km = _km(l);
            return Material(
              color: c.surface,
              borderRadius: BorderRadius.circular(20),
              child: InkWell(
                borderRadius: BorderRadius.circular(20),
                onTap: () => _select(l),
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Row(children: [
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(l['name'] as String, style: TextStyle(fontWeight: FontWeight.w700, color: c.inkStrong)),
                      const SizedBox(height: 4),
                      Text('${l['loc_type']} · ${l['province']}', style: TextStyle(color: c.ink2, fontSize: 13)),
                      if (km != null) Padding(padding: const EdgeInsets.only(top: 6), child: Row(children: [
                        Icon(Icons.schedule, size: 14, color: c.success), const SizedBox(width: 4),
                        Text('~${_eta(km * 1.3)} drive', style: TextStyle(color: c.success, fontSize: 12)),
                      ])),
                    ])),
                    Column(children: [
                      CircleAvatar(backgroundColor: c.primaryTint, child: Icon(Icons.store_mall_directory_outlined, color: c.primary)),
                      const SizedBox(height: 6),
                      Text(km == null ? '' : '${km.toStringAsFixed(1)} km', style: TextStyle(fontSize: 12, color: c.ink2)),
                    ]),
                  ]),
                ),
              ),
            );
          },
        ),
      ),
    ]);
  }
}
