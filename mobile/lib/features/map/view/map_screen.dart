// Locations: MapLibre map in the CoreOps style (OpenStreetMap data from OpenFreeMap, locked to
// Zimbabwe), or a list nearest first. Tap a marker for its card: distance, drive time and
// directions; the road route is drawn in green. Your position is used only on this screen, on the
// phone; the route comes from the OSRM routing service (start and end coordinates only).
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/features/map/data/mapstyle.dart';
import 'package:coreops/core/ui/theme.dart';

const _route = '#5EE6B0';

class MapTab extends StatefulWidget {
  const MapTab({super.key});
  @override
  State<MapTab> createState() => _MapTabState();
}

class _Route {
  final double km, minutes;
  _Route(this.km, this.minutes);
}

class _MapTabState extends State<MapTab> {
  MapLibreMapController? ctl;
  List<Map<String, dynamic>> locs = [];
  LatLng? me;
  Map<String, dynamic>? sel;
  _Route? route;
  Line? routeLine;
  bool listView = false, loading = true, styled = false;
  String? error;
  String q = '';
  bool? darkStyle;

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
    if (mounted) setState(() => loading = false);
    _locate();
    _drawMarkers();
  }

  Future<void> _locate() async {
    try {
      var p = await Geolocator.checkPermission();
      if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
      if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return;
      final pos = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 15)));
      if (mounted) setState(() => me = LatLng(pos.latitude, pos.longitude));
    } catch (_) {}
  }

  double? _km(Map l) {
    if (me == null) return null;
    const r = 6371.0;
    double rad(num d) => d * math.pi / 180;
    final la = (l['lat'] as num).toDouble(), lo = (l['lng'] as num).toDouble();
    final dLat = rad(la - me!.latitude), dLng = rad(lo - me!.longitude);
    final h = math.pow(math.sin(dLat / 2), 2) + math.cos(rad(me!.latitude)) * math.cos(rad(la)) * math.pow(math.sin(dLng / 2), 2);
    return 2 * r * math.asin(math.sqrt(h));
  }

  List<Map<String, dynamic>> get _sorted {
    final f = locs.where((l) => q.isEmpty || '${l['name']} ${l['province']} ${l['loc_type']}'.toLowerCase().contains(q.toLowerCase())).toList();
    if (me != null) f.sort((a, b) => _km(a)!.compareTo(_km(b)!));
    return f;
  }

  static (String, Color) band(num? s) {
    if (s == null) return ('No inspection', const Color(0xFF9A9AA6));
    if (s >= 80) return ('Compliant', const Color(0xFF2E9E6A));
    if (s >= 50) return ('At risk', const Color(0xFFC98A1B));
    return ('Non-compliant', const Color(0xFFE5484D));
  }

  /// Pins coloured by compliance (green / amber / red; grey = not inspected yet) with a white
  /// edge; the score shows under a pin only when there is one.
  Future<void> _drawMarkers() async {
    final c = ctl;
    if (c == null || !styled) return;
    await c.clearCircles();
    await c.clearSymbols();
    final dark = darkStyle ?? true;
    for (final l in locs) {
      final pos = LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble());
      final selected = sel?['id'] == l['id'];
      final col = band(l['score'] as num?).$2;
      final hex = '#${(col.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}';
      await c.addCircle(CircleOptions(geometry: pos, circleRadius: selected ? 13 : 9, circleColor: l['score'] == null ? '#8D98A9' : hex, circleStrokeColor: selected ? '#3B5583' : '#ffffff',
          circleStrokeWidth: selected ? 4 : 2.5, circleOpacity: 1), {'id': l['id']});
      if (l['score'] != null) {
        await c.addSymbol(SymbolOptions(geometry: pos, textField: '${l['score']}%', textSize: 11, textOffset: const Offset(0, 1.7), fontNames: ['Noto Sans Bold'],
            textColor: dark ? '#ffffff' : '#162033', textHaloColor: dark ? '#141418' : '#ffffff', textHaloWidth: 2));
      }
    }
  }

  Future<void> _select(Map<String, dynamic> l, {bool move = true}) async {
    setState(() { sel = l; route = null; listView = false; });
    final dest = LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble());
    _drawMarkers();
    if (routeLine != null) { await ctl?.removeLine(routeLine!); routeLine = null; }
    if (move) ctl?.animateCamera(CameraUpdate.newLatLngZoom(dest, 13));
    if (me == null) return;
    try {
      final u = Uri.parse('https://router.project-osrm.org/route/v1/driving/${me!.longitude},${me!.latitude};${dest.longitude},${dest.latitude}?overview=full&geometries=geojson');
      final r = jsonDecode((await http.get(u).timeout(const Duration(seconds: 12))).body) as Map<String, dynamic>;
      final rt = (r['routes'] as List).first as Map<String, dynamic>;
      final pts = ((rt['geometry'] as Map)['coordinates'] as List).map((p) => LatLng((p[1] as num).toDouble(), (p[0] as num).toDouble())).toList();
      if (!mounted || sel != l) return;
      setState(() => route = _Route((rt['distance'] as num) / 1000, (rt['duration'] as num) / 60));
      routeLine = await ctl?.addLine(LineOptions(geometry: pts, lineColor: _route, lineWidth: 4, lineOpacity: 0.95, lineJoin: 'round'));
      final b = _bounds([me!, dest, ...pts]);
      ctl?.animateCamera(CameraUpdate.newLatLngBounds(b, left: 40, top: 80, right: 40, bottom: 300));
    } catch (_) {
      // Offline or routing unavailable: the card shows a straight-line estimate instead.
    }
  }

  LatLngBounds _bounds(List<LatLng> p) {
    final la = p.map((e) => e.latitude), lo = p.map((e) => e.longitude);
    return LatLngBounds(southwest: LatLng(la.reduce(math.min), lo.reduce(math.min)), northeast: LatLng(la.reduce(math.max), lo.reduce(math.max)));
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
    final dark = Theme.of(context).brightness == Brightness.dark;
    if (darkStyle != null && darkStyle != dark) { styled = false; }
    return Scaffold(
      appBar: AppBar(
        title: const Text('Locations'),
        leading: sel != null ? IconButton(tooltip: 'Close', icon: const Icon(Icons.close), onPressed: () async {
          setState(() { sel = null; route = null; });
          if (routeLine != null) { await ctl?.removeLine(routeLine!); routeLine = null; }
          _drawMarkers();
        }) : null,
        actions: [TextButton.icon(onPressed: () => setState(() => listView = !listView), icon: Icon(listView ? Icons.map_outlined : Icons.list), label: Text(listView ? 'Map' : 'List'))],
      ),
      body: loading
          ? const Center(child: LogoLoader(size: 48))
          : error != null
              ? Center(child: Text(error!, style: TextStyle(color: c.ink2)))
              : IndexedStack(index: listView ? 1 : 0, children: [_map(c, dark), _list(c)]),
    );
  }

  Widget _map(C c, bool dark) {
    return Stack(children: [
      MapLibreMap(
        key: ValueKey(dark), // a new style when the theme changes
        styleString: coreOpsStyle(dark: dark),
        initialCameraPosition: CameraPosition(target: me ?? const LatLng(-19.0, 29.85), zoom: me == null ? 5.6 : 11),
        cameraTargetBounds: CameraTargetBounds(LatLngBounds(southwest: LatLng(zimSouthWest[0], zimSouthWest[1]), northeast: LatLng(zimNorthEast[0], zimNorthEast[1]))),
        minMaxZoomPreference: const MinMaxZoomPreference(5.3, 18), // never further out than Zimbabwe
        rotateGesturesEnabled: false,
        tiltGesturesEnabled: false,
        compassEnabled: false,
        myLocationEnabled: me != null,
        attributionButtonPosition: AttributionButtonPosition.bottomLeft,
        onMapCreated: (m) {
          ctl = m;
          m.onCircleTapped.add((circle) {
            final id = circle.data?['id'];
            final l = locs.where((x) => x['id'] == id).firstOrNull;
            if (l != null) _select(l, move: false);
          });
        },
        onStyleLoadedCallback: () { styled = true; darkStyle = dark; _drawMarkers(); },
      ),
      Positioned(right: 16, top: 16, child: FloatingActionButton.small(heroTag: 'me', tooltip: 'My location', backgroundColor: c.surface, foregroundColor: c.inkStrong,
          onPressed: () async { await _locate(); if (me != null) ctl?.animateCamera(CameraUpdate.newLatLngZoom(me!, 13)); }, child: const Icon(Icons.my_location))),
      if (sel == null)
        Positioned(left: 16, right: 16, bottom: 16, child: FilledButton.icon(
            onPressed: () => setState(() => listView = true), icon: const Icon(Icons.search), label: Text(me == null ? 'Search locations' : 'Nearest locations'))),
      if (sel != null) Positioned(left: 12, right: 12, bottom: 12, child: _card(sel!)),
    ]);
  }

  /// The dark location card (same as the web), in both themes.
  Widget _card(Map<String, dynamic> l) {
    final km = route?.km ?? _km(l);
    final (label, col) = band(l['score'] as num?);
    final eta = route != null ? _eta(route!.minutes) : km != null ? '~${_eta(km * 1.3)}' : null;
    const white = Colors.white;
    final dim = Colors.white.withValues(alpha: .6);
    Widget chip(IconData i, String t) => Expanded(child: Container(
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(border: Border.all(color: Colors.white.withValues(alpha: .14)), borderRadius: BorderRadius.circular(10)),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(i, size: 14, color: dim), const SizedBox(width: 4), Text(t, style: const TextStyle(color: white, fontSize: 12))]),
        ));
    final type = l['loc_type'] as String;
    return Material(
      color: const Color(0xF718181B),
      elevation: 10,
      borderRadius: BorderRadius.circular(22),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            CircleAvatar(radius: 20, backgroundColor: white, child: Icon(type == 'Booth' ? Icons.storefront_outlined : type == 'Lite Branch' ? Icons.home_outlined : Icons.apartment, color: const Color(0xFF111114), size: 20)),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l['name'] as String, style: const TextStyle(color: white, fontSize: 15, fontWeight: FontWeight.w700), maxLines: 1, overflow: TextOverflow.ellipsis),
              Text.rich(TextSpan(style: TextStyle(color: dim, fontSize: 12), children: [
                TextSpan(text: [if (km != null) '${km.toStringAsFixed(1)} km', if (eta != null) '$eta drive'].join(' · ')),
                const TextSpan(text: '  •  '),
                TextSpan(text: label, style: TextStyle(color: col)),
              ])),
            ])),
          ]),
          const SizedBox(height: 12),
          Row(children: [
            chip(Icons.shield_outlined, l['score'] == null ? '—' : '${l['score']}%'),
            const SizedBox(width: 6),
            chip(Icons.people_outline, '${l['tellers']}'),
            const SizedBox(width: 6),
            chip(Icons.event_available_outlined, l['last_inspection'] == null ? '—' : (l['last_inspection'] as String).substring(5, 10).split('-').reversed.join('/')),
          ]),
          const SizedBox(height: 12),
          Text('$type in ${l['province']}', style: const TextStyle(color: white, fontSize: 15, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text('• ${l['partner_status'] == 'Stand-alone' ? 'Stand-alone location' : 'Third-party partner: ${l['partner_name']}'}${l['head_teller'] != null ? ' · head teller ${l['head_teller']}' : ''}',
              style: TextStyle(color: dim, fontSize: 12.5, height: 1.4)),
          if (l['managers'] != null) Text('• Provincial manager: ${l['managers']}', style: TextStyle(color: dim, fontSize: 12.5, height: 1.4)),
          const SizedBox(height: 12),
          SizedBox(width: double.infinity, child: OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: white, side: BorderSide(color: Colors.white.withValues(alpha: .18)), backgroundColor: Colors.white.withValues(alpha: .05)),
            onPressed: () => _directions(l), icon: const Icon(Icons.navigation_outlined, size: 18), label: const Text('Directions'))),
        ]),
      ),
    );
  }

  Widget _list(C c) {
    final items = _sorted;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
        child: Row(children: [
          Expanded(child: TextField(onChanged: (v) => setState(() => q = v), decoration: const InputDecoration(hintText: 'Search…', suffixIcon: Icon(Icons.search), isDense: true))),
          const SizedBox(width: 10),
          Text(me == null ? 'A–Z' : 'Nearest', style: TextStyle(color: c.ink2)),
        ]),
      ),
      Expanded(
        child: ListView.builder(
          padding: const EdgeInsets.fromLTRB(8, 0, 8, 24),
          itemCount: items.length,
          itemBuilder: (_, i) {
            final l = items[i];
            final km = _km(l);
            final (label, col) = band(l['score'] as num?);
            final type = l['loc_type'] as String;
            return ListTile(
              onTap: () => _select(l),
              leading: CircleAvatar(backgroundColor: Colors.white, child: Icon(type == 'Booth' ? Icons.storefront_outlined : type == 'Lite Branch' ? Icons.home_outlined : Icons.apartment, color: const Color(0xFF111114), size: 20)),
              title: Text(l['name'] as String, style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w600, fontSize: 14)),
              subtitle: Text.rich(TextSpan(style: TextStyle(color: c.ink3, fontSize: 12), children: [
                TextSpan(text: km != null ? '${km.toStringAsFixed(1)} km' : l['province'] as String),
                const TextSpan(text: '  •  '),
                TextSpan(text: '$label${l['score'] != null ? ' ${l['score']}%' : ''}', style: TextStyle(color: col)),
              ])),
              trailing: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                Icon(Icons.verified_user_outlined, size: 16, color: l['gps_verified'] == 1 ? c.ink2 : c.ink3.withValues(alpha: .4)),
                const SizedBox(height: 4),
                Icon(Icons.people_outline, size: 16, color: c.ink3),
              ]),
            );
          },
        ),
      ),
    ]);
  }
}
