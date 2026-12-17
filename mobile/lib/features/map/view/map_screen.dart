// Compliance on the phone, in the tracking-app design:
// * Overview — greeting, "Today's compliance / Status update.", a search pill, two overview cards
//   (locations, average score), this week's inspections as bars, and the locations (nearest first).
// * Capture location / New inspection — grouped cards (position by GPS, details, the checklist)
//   with the live score and the save button in a bar at the bottom.
// * A location — the map on top (route from you in navy), and a sheet with its status and the
//   timeline of inspections; Directions and New inspection at the bottom.
// Your position is used only on these screens, on the phone; routes come from the OSRM service
// (start and end coordinates only).
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/map/data/mapstyle.dart';
import 'package:vantora/features/map/data/offline_maps.dart';
import 'package:vantora/features/map/data/provinces.dart';
import 'package:vantora/features/map/data/routing.dart';
import 'package:vantora/features/map/view/navigate_page.dart';

// The app's own colours (core/ui/theme.dart), so these screens look like every other one.

(String, Color) _band(num? s) {
  if (s == null) return ('Not inspected', const Color(0xFF8D98A9));
  if (s >= 80) return ('Compliant', const Color(0xFF2E9E6A));
  if (s >= 50) return ('At risk', const Color(0xFFC98A1B));
  return ('Non-compliant', const Color(0xFFE5484D));
}

IconData _typeIcon(String t) => t == 'Booth' ? Icons.storefront_outlined : t == 'Lite Branch' ? Icons.home_outlined : Icons.apartment;

Future<LatLng?> _myPosition({bool ask = true}) async {
  try {
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied && ask) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return null;
    final pos = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 15)));
    return LatLng(pos.latitude, pos.longitude);
  } catch (_) {
    return null;
  }
}

double _distance(LatLng a, double lat, double lng) {
  double rad(num d) => d * math.pi / 180;
  final dLat = rad(lat - a.latitude), dLng = rad(lng - a.longitude);
  final h = math.pow(math.sin(dLat / 2), 2) + math.cos(rad(a.latitude)) * math.cos(rad(lat)) * math.pow(math.sin(dLng / 2), 2);
  return 2 * 6371.0 * math.asin(math.sqrt(h));
}

String _eta(double minutes) => minutes < 60 ? '${minutes.round()} min' : '${minutes ~/ 60} h ${(minutes % 60).round()} min';

/// Directions inside Vantora: turn-by-turn on the Vantora map (no other maps app).
Future<void> _directions(BuildContext context, Map l, {NavRoute? route}) => Navigator.push(context, MaterialPageRoute(
      builder: (_) => NavigatePage(to: LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble()), name: '${l['name']}', route: route)));

// ================================================================== overview

class MapTab extends StatefulWidget {
  const MapTab({super.key});
  @override
  State<MapTab> createState() => _MapTabState();
}

class _MapTabState extends State<MapTab> {
  List<Map<String, dynamic>> locs = [];
  List inspections = const [];
  LatLng? me;
  bool loading = true;
  String? error;
  String q = '';
  final search = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    await LocalMap.check();
    try {
      final r = await Api.get('/api/compliance/locations');
      locs = (r['items'] as List).cast<Map<String, dynamic>>();
      error = null;
    } on ApiError catch (e) {
      error = e.message;
    }
    if (Session.i.can('ops.inspections')) {
      try { inspections = ((await Api.get('/api/compliance/inspections'))['items'] as List?) ?? const []; } catch (_) {}
    }
    if (mounted) setState(() => loading = false);
    OfflineMaps.keep(locs); // maps of these locations kept on the phone (Wi-Fi, in the background)
    final p = await _myPosition(ask: false);
    if (p != null && mounted) setState(() => me = p);
  }

  double? _km(Map l) => me == null ? null : _distance(me!, (l['lat'] as num).toDouble(), (l['lng'] as num).toDouble());

  List<Map<String, dynamic>> get _shown {
    final f = locs.where((l) => q.isEmpty || '${l['name']} ${l['province']} ${l['loc_type']}'.toLowerCase().contains(q.toLowerCase())).toList();
    if (me != null) { f.sort((a, b) => _km(a)!.compareTo(_km(b)!)); } else { f.sort((a, b) => '${a['name']}'.compareTo('${b['name']}')); }
    return f;
  }

  Future<void> _open(Widget page) async {
    final changed = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => page));
    if (changed == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    final hour = DateTime.now().hour;
    final greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    final scored = locs.where((l) => l['score'] != null).toList();
    final avg = scored.isEmpty ? null : scored.fold<num>(0, (a, l) => a + (l['score'] as num)) / scored.length;
    final compliant = scored.where((l) => (l['score'] as num) >= 80).length;
    final shown = _shown;
    return Scaffold(
      backgroundColor: Colors.transparent, // the app's glass backdrop
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 12, Space.page, Space.bottom), children: [
            // ------------------------------------------------ greeting
            Row(children: [
              Initials(s.name, size: 50),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Icon(hour < 17 ? Icons.wb_sunny_outlined : Icons.nights_stay_outlined, size: 14, color: c.ink2),
                  const SizedBox(width: 4),
                  Text(greet, style: TextStyle(fontSize: 12.5, color: c.ink2)),
                ]),
                Text(s.name.split(' ').first, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w600, color: C.of(context).inkStrong)),
              ])),
              _Pill(label: 'Map', onTap: () => _open(LocationsMap(locs: locs, me: me))),
              if (s.can('ops.loc_add', 'create')) ...[
                const SizedBox(width: 8),
                _Circle(icon: Icons.add_rounded, tooltip: 'Capture a location', onTap: () => _open(const InspectionForm())),
              ],
            ]),
            const SizedBox(height: 22),
            Text('Today’s compliance', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w500, color: C.of(context).inkStrong, height: 1.15, letterSpacing: -.4)),
            Text('Status update.', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w400, color: c.ink2, height: 1.15, letterSpacing: -.4)),
            const SizedBox(height: 18),
            // ------------------------------------------------ search + nearest
            Row(children: [
              Expanded(child: Container(
                height: 54,
                decoration: BoxDecoration(color: C.of(context).glass.withValues(alpha: .72), borderRadius: BorderRadius.circular(99), border: Border.all(color: C.of(context).edge)),
                child: TextField(
                  controller: search,
                  onChanged: (v) => setState(() => q = v),
                  decoration: InputDecoration(
                    hintText: 'Find a location', prefixIcon: Icon(Icons.search_rounded, color: C.of(context).inkStrong),
                    suffixIcon: q.isEmpty ? null : IconButton(icon: const Icon(Icons.close_rounded), onPressed: () { search.clear(); setState(() => q = ''); }),
                    filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none,
                    contentPadding: const EdgeInsets.symmetric(vertical: 17),
                  ),
                ),
              )),
              const SizedBox(width: 10),
              _Circle(icon: Icons.my_location_rounded, dark: true, size: 54, tooltip: 'Nearest to me', onTap: () async {
                final p = await _myPosition();
                if (!context.mounted) return;
                if (p == null) { toast(context, 'Turn on location to sort by distance.', tone: ToastTone.warning); return; }
                setState(() => me = p);
              }),
            ]),
            // ------------------------------------------------ add a location (clearly, not only the + up top)
            if (s.can('ops.loc_add', 'create')) ...[
              const SizedBox(height: 12),
              SizedBox(width: double.infinity, height: 54, child: FilledButton.icon(
                onPressed: () => _open(const InspectionForm()),
                icon: const Icon(Icons.add_location_alt_outlined), label: const Text('Add a location'))),
            ],
            const SizedBox(height: 24),
            // ------------------------------------------------ overview cards
            _Heading(title: 'Compliance overview', action: 'See all', onAction: () => _open(LocationsMap(locs: locs, me: me))),
            const SizedBox(height: 10),
            if (loading)
              const _Card(child: Padding(padding: EdgeInsets.symmetric(vertical: 30), child: Center(child: LogoLoader(size: 44))))
            else if (error != null)
              _Card(child: Text(error!, style: TextStyle(color: c.ink2)))
            else ...[
              Row(children: [
                Expanded(child: _StatCard(icon: Icons.place_outlined, chip: 'All', value: '${locs.length}', label: 'Locations',
                    foot: '${locs.length - scored.length} not inspected', up: null)),
                const SizedBox(width: 12),
                Expanded(child: _StatCard(icon: Icons.verified_outlined, chip: 'Avg', value: avg == null ? '—' : '${avg.round()}%', label: 'Average score',
                    foot: '$compliant compliant', up: avg == null ? null : avg >= 80)),
              ]),
              if (inspections.isNotEmpty) ...[
                const SizedBox(height: 12),
                _WeekChart(inspections: inspections),
              ],
            ],
            const SizedBox(height: 24),
            // ------------------------------------------------ locations
            _Heading(title: me == null ? 'Locations' : 'Nearest locations', action: '${shown.length}', onAction: null),
            const SizedBox(height: 10),
            if (!loading && error == null)
              shown.isEmpty
                  ? _Card(child: Text(q.isEmpty ? (s.can('ops.loc_add', 'create') ? 'No locations yet. Stand at a booth or branch and tap “Add a location”.' : 'No locations yet.') : 'No location matches “$q”.', style: TextStyle(color: c.ink2)))
                  : _Card(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                      child: Column(children: [
                        for (final (i, l) in shown.take(40).indexed) ...[
                          if (i > 0) Divider(height: 1, color: C.of(context).line),
                          _LocationRow(l: l, km: _km(l), onTap: () => _open(LocationPage(id: '${l['id']}', summary: l, me: me))),
                        ],
                      ]),
                    ),
          ]),
        ),
      ),
    );
  }
}

class _LocationRow extends StatelessWidget {
  final Map l;
  final double? km;
  final VoidCallback onTap;
  const _LocationRow({required this.l, required this.km, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final (label, col) = _band(l['score'] as num?);
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(children: [
          Container(width: 44, height: 44, decoration: BoxDecoration(color: C.of(context).bg, borderRadius: BorderRadius.circular(14)),
              child: Icon(_typeIcon('${l['loc_type']}'), color: C.of(context).inkStrong, size: 22)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${l['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: C.of(context).inkStrong)),
            const SizedBox(height: 2),
            Text([if (km != null) '${km!.toStringAsFixed(1)} km', '${l['loc_type']}', '${l['province']}'].join(' · '), maxLines: 1, overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12, color: c.ink2)),
          ])),
          const SizedBox(width: 8),
          _StatusChip(text: l['score'] == null ? label : '${l['score']}%', color: col),
        ]),
      ),
    );
  }
}

/// This week's inspections, one bar per day; today in black with its count above.
class _WeekChart extends StatelessWidget {
  final List inspections;
  const _WeekChart({required this.inspections});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final now = DateTime.now();
    final monday = DateTime(now.year, now.month, now.day).subtract(Duration(days: now.weekday - 1));
    final counts = List.filled(7, 0);
    for (final i in inspections) {
      final d = DateTime.tryParse('${i['created_at']}')?.toLocal();
      if (d == null) continue;
      final k = DateTime(d.year, d.month, d.day).difference(monday).inDays;
      if (k >= 0 && k < 7) counts[k]++;
    }
    final top = counts.reduce(math.max).clamp(1, 1 << 30);
    final today = now.weekday - 1;
    return _Card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('Weekly inspections', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: C.of(context).inkStrong))),
          _Pill(label: 'This week', small: true, onTap: null),
        ]),
        const SizedBox(height: 14),
        SizedBox(
          height: 150,
          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            for (var i = 0; i < 7; i++)
              Expanded(child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                  if (i == today)
                    Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                      decoration: BoxDecoration(color: C.of(context).sheet, borderRadius: BorderRadius.circular(8), boxShadow: const [BoxShadow(color: Color(0x22000000), blurRadius: 8)]),
                      child: Text('${counts[i]}', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: C.of(context).inkStrong)),
                    ),
                  AnimatedContainer(
                    duration: const Duration(milliseconds: 500),
                    curve: Curves.easeOutCubic,
                    height: 14 + 86 * counts[i] / top,
                    decoration: BoxDecoration(
                      color: i == today ? c.primary : c.primary.withValues(alpha: .18),
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(['M', 'T', 'W', 'T', 'F', 'S', 'S'][i], style: TextStyle(fontSize: 11, color: i == today ? C.of(context).inkStrong : c.ink2, fontWeight: i == today ? FontWeight.w700 : FontWeight.w500)),
                ]),
              )),
          ]),
        ),
      ]),
    );
  }
}

// ================================================================== all locations on the map

class LocationsMap extends StatefulWidget {
  final List<Map<String, dynamic>> locs;
  final LatLng? me;
  const LocationsMap({super.key, required this.locs, this.me});
  @override
  State<LocationsMap> createState() => _LocationsMapState();
}

class _LocationsMapState extends State<LocationsMap> {
  MapLibreMapController? ctl;

  Future<void> _pins() async {
    final c = ctl;
    if (c == null) return;
    for (final l in widget.locs) {
      final col = _band(l['score'] as num?).$2;
      await c.addCircle(CircleOptions(geometry: LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble()), circleRadius: 9,
          circleColor: '#${(col.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}', circleStrokeColor: '#ffffff', circleStrokeWidth: 2.5), {'id': l['id']});
    }
  }

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Scaffold(
      body: Stack(children: [
        MapLibreMap(
          styleString: vantoraStyle(dark: dark),
          initialCameraPosition: CameraPosition(target: widget.me ?? const LatLng(-19.0, 29.85), zoom: widget.me == null ? 5.6 : 10),
          cameraTargetBounds: CameraTargetBounds(LatLngBounds(southwest: LatLng(zimSouthWest[0], zimSouthWest[1]), northeast: LatLng(zimNorthEast[0], zimNorthEast[1]))),
          minMaxZoomPreference: const MinMaxZoomPreference(5.3, 18),
          rotateGesturesEnabled: false, tiltGesturesEnabled: false, compassEnabled: false,
          myLocationEnabled: widget.me != null,
          onMapCreated: (m) {
            ctl = m;
            m.onCircleTapped.add((circle) {
              final l = widget.locs.where((x) => x['id'] == circle.data?['id']).firstOrNull;
              if (l != null) Navigator.push(context, MaterialPageRoute(builder: (_) => LocationPage(id: '${l['id']}', summary: l, me: widget.me)));
            });
          },
          onStyleLoadedCallback: _pins,
        ),
        SafeArea(child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
          child: Row(children: [
            _Circle(icon: Icons.arrow_back_rounded, onTap: () => Navigator.pop(context)),
            const Expanded(child: Center(child: _Title('All locations'))),
            const SizedBox(width: 48),
          ]),
        )),
      ]),
    );
  }
}

// ================================================================== one location

class LocationPage extends StatefulWidget {
  final String id;
  final Map summary;
  final LatLng? me;
  const LocationPage({super.key, required this.id, required this.summary, this.me});
  @override
  State<LocationPage> createState() => _LocationPageState();
}

class _LocationPageState extends State<LocationPage> {
  Map? data;
  MapLibreMapController? ctl;
  LatLng? me;
  double? km, minutes;
  NavRoute? planned;
  bool changed = false;

  Map get l => (data?['location'] as Map?) ?? widget.summary;
  LatLng get at => LatLng((l['lat'] as num).toDouble(), (l['lng'] as num).toDouble());

  @override
  void initState() {
    super.initState();
    me = widget.me;
    _load();
  }

  Future<void> _load() async {
    try { data = await Api.get('/api/compliance/locations/${widget.id}') as Map; } catch (_) {}
    if (mounted) setState(() {});
  }

  /// Takes the location off the map (its Provincial Managers, heads of department, the Company
  /// Admin and people given "Remove locations"). Its inspections stay in the audit.
  Future<void> _remove() async {
    final reason = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Remove location?'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${l['name']} will no longer show on the map or in lists. Its inspections stay in the audit log.'),
        const SizedBox(height: 12),
        TextField(controller: reason, decoration: const InputDecoration(labelText: 'Reason (optional)', hintText: 'e.g. Closed, duplicate')),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
        FilledButton(style: FilledButton.styleFrom(backgroundColor: Theme.of(ctx).colorScheme.error), onPressed: () => Navigator.pop(ctx, true), child: const Text('Remove')),
      ],
    ));
    if (ok != true || !mounted) return;
    try {
      await Api.post('/api/compliance/locations/remove', {'ids': [widget.id], 'reason': reason.text.trim()});
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${l['name']} removed from the map.')));
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _drawn() async {
    final c = ctl;
    if (c == null) return;
    final col = _band(l['score'] as num?).$2;
    await c.addCircle(CircleOptions(geometry: at, circleRadius: 11, circleColor: '#${(col.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}', circleStrokeColor: '#ffffff', circleStrokeWidth: 3));
    me ??= await _myPosition(ask: false);
    if (me == null) return;
    km = _distance(me!, at.latitude, at.longitude);
    if (mounted) setState(() {});
    // Road route (same routing as the web; kept on the phone so it's there offline too).
    final r = await fetchRoute(me!, at);
    if (r == null || !mounted) return; // offline and not planned before: the straight-line distance is shown
    planned = r;
    setState(() { km = r.km; minutes = r.min; });
    // Read the theme before awaiting again (the screen may be closed by then).
    final ink = Theme.of(context).brightness == Brightness.dark ? '#FFFFFF' : '#111111';
    await c.addLine(LineOptions(geometry: r.coords, lineColor: ink, lineWidth: 5, lineJoin: 'round'));
    await c.addCircle(CircleOptions(geometry: me!, circleRadius: 7, circleColor: ink, circleStrokeColor: '#ffffff', circleStrokeWidth: 3));
    final la = [...r.coords.map((p) => p.latitude)], lo = [...r.coords.map((p) => p.longitude)];
    c.animateCamera(CameraUpdate.newLatLngBounds(LatLngBounds(southwest: LatLng(la.reduce(math.min), lo.reduce(math.min)), northeast: LatLng(la.reduce(math.max), lo.reduce(math.max))),
        left: 50, top: 110, right: 50, bottom: 40));
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    final (label, col) = _band(l['score'] as num?);
    final ins = (data?['inspections'] as List?) ?? const [];
    final canInspect = data?['can_edit'] == true;
    final h = MediaQuery.sizeOf(context).height;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) { if (!didPop) Navigator.pop(context, changed); },
      child: Scaffold(
        backgroundColor: C.of(context).sheet,
        body: Stack(children: [
          SizedBox(
            height: h * .42,
            child: MapLibreMap(
              styleString: vantoraStyle(dark: dark),
              initialCameraPosition: CameraPosition(target: at, zoom: 13),
              rotateGesturesEnabled: false, tiltGesturesEnabled: false, compassEnabled: false,
              attributionButtonPosition: AttributionButtonPosition.bottomLeft,
              onMapCreated: (m) => ctl = m,
              onStyleLoadedCallback: _drawn,
            ),
          ),
          SafeArea(child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
            child: Row(children: [
              _Circle(icon: Icons.arrow_back_rounded, onTap: () => Navigator.pop(context, changed)),
              const Expanded(child: Center(child: _Title('Location'))),
              _Circle(icon: Icons.center_focus_strong_outlined, tooltip: 'Centre', onTap: () => ctl?.animateCamera(CameraUpdate.newLatLngZoom(at, 14))),
              if (data?['can_remove'] == true) ...[
                const SizedBox(width: 10),
                _Circle(icon: Icons.delete_outline_rounded, tooltip: 'Remove location', onTap: _remove),
              ],
            ]),
          )),
          // ------------------------------------------------ sheet
          DraggableScrollableSheet(
            initialChildSize: .6, minChildSize: .6, maxChildSize: .92,
            builder: (context, scroll) => Container(
              decoration: BoxDecoration(color: C.of(context).sheet, borderRadius: const BorderRadius.vertical(top: Radius.circular(30)),
                  boxShadow: [BoxShadow(color: Color(0x1A000000), blurRadius: 20, offset: Offset(0, -4))]),
              child: ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(22, 10, 22, 120), children: [
                Center(child: Container(width: 40, height: 4, decoration: BoxDecoration(color: C.of(context).ink3.withValues(alpha: .4), borderRadius: BorderRadius.circular(99)))),
                const SizedBox(height: 16),
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${l['name']}', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: C.of(context).inkStrong, letterSpacing: -.3)),
                    const SizedBox(height: 4),
                    Row(children: [
                      Icon(_typeIcon('${l['loc_type']}'), size: 14, color: c.ink2),
                      const SizedBox(width: 4),
                      Flexible(child: Text('${l['loc_type']} · ${l['province']}', style: TextStyle(fontSize: 12.5, color: c.ink2))),
                      if (km != null) ...[
                        Icon(Icons.arrow_right_alt_rounded, size: 18, color: c.ink3),
                        Text('${km!.toStringAsFixed(1)} km${minutes != null ? ' · ${_eta(minutes!)}' : ''}', style: TextStyle(fontSize: 12.5, color: c.ink2)),
                      ],
                    ]),
                  ])),
                  _StatusChip(text: l['score'] == null ? label : '$label · ${l['score']}%', color: col, big: true),
                ]),
                const SizedBox(height: 18),
                _Facts(rows: [
                  ('Partner', l['partner_status'] == 'Stand-alone' ? 'Stand-alone' : '${l['partner_name'] ?? 'Third-party partner'}'),
                  ('Tellers', '${(data?['tellers'] as List?)?.length ?? l['tellers'] ?? '—'}'),
                  ('Managers', ((data?['managers'] as List?) ?? const []).map((m) => m['name']).join(', ')),
                ]),
                const SizedBox(height: 20),
                Text('Inspections', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: C.of(context).inkStrong)),
                const SizedBox(height: 12),
                if (data == null)
                  const Padding(padding: EdgeInsets.symmetric(vertical: 20), child: Center(child: LogoLoader(size: 40)))
                else if (ins.isEmpty)
                  Text('Not inspected yet.', style: TextStyle(color: c.ink2))
                else
                  for (final (i, x) in ins.indexed) _TimelineStep(x: x, first: i == 0, last: i == ins.length - 1),
              ]),
            ),
          ),
          // ------------------------------------------------ actions
          Positioned(
            left: 0, right: 0, bottom: 0,
            child: Container(
              color: C.of(context).sheet,
              padding: EdgeInsets.fromLTRB(20, 10, 20, 12 + MediaQuery.paddingOf(context).bottom),
              child: Row(children: [
                Expanded(child: SizedBox(height: 54, child: FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: c.primary, shape: const StadiumBorder()),
                  onPressed: () => _directions(context, l, route: planned), icon: const Icon(Icons.navigation_outlined, size: 19), label: const Text('Directions')))),
                if (canInspect) ...[
                  const SizedBox(width: 12),
                  Expanded(child: SizedBox(height: 54, child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(foregroundColor: C.of(context).inkStrong, side: BorderSide(color: C.of(context).line), shape: StadiumBorder()),
                    onPressed: () async {
                      final done = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => InspectionForm(location: l)));
                      if (done == true) { changed = true; _load(); }
                    },
                    icon: const Icon(Icons.fact_check_outlined, size: 19), label: const Text('New inspection')))),
                ],
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

class _TimelineStep extends StatelessWidget {
  final Map x;
  final bool first, last;
  const _TimelineStep({required this.x, required this.first, required this.last});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final (label, col) = _band(x['score'] as num?);
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(width: 26, child: Column(children: [
          Container(
            width: 16, height: 16, margin: const EdgeInsets.only(top: 2),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: first ? C.of(context).sheet : C.of(context).inkStrong,
              border: Border.all(color: C.of(context).inkStrong, width: first ? 4 : 0),
            ),
          ),
          if (!last) Expanded(child: Container(width: 3, color: C.of(context).inkStrong.withValues(alpha: first ? 1 : .85))),
        ])),
        const SizedBox(width: 10),
        Expanded(child: Padding(
          padding: const EdgeInsets.only(bottom: 18),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(x['score'] == null ? 'Inspected' : '${x['score']}% · $label', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: C.of(context).inkStrong)),
              const SizedBox(height: 3),
              Text(niceDate(x['created_at'] as String?), style: TextStyle(fontSize: 12.5, color: c.ink2)),
            ])),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text('${x['submitted_by'] ?? ''}', style: TextStyle(fontSize: 12.5, color: c.inkBody)),
              const SizedBox(height: 3),
              Text('${x['yes_count'] ?? 0} yes · ${x['no_count'] ?? 0} no', style: TextStyle(fontSize: 11.5, color: col)),
            ]),
          ]),
        )),
      ]),
    );
  }
}

// ================================================================== capture / inspect

/// Capture a new location (with its first inspection) or, given [location], inspect it again.
class InspectionForm extends StatefulWidget {
  final Map? location;
  const InspectionForm({super.key, this.location});
  @override
  State<InspectionForm> createState() => _InspectionFormState();
}

class _InspectionFormState extends State<InspectionForm> {
  Map? tpl;
  final name = TextEditingController(), partner = TextEditingController(), typed = TextEditingController();
  String? type, province;
  String partnerStatus = 'Stand-alone';
  LatLng? pos;
  bool locating = false, busy = false;
  /// The position isn't in Zimbabwe: shown on the form, and it can't be saved.
  bool outside = false, byHand = false;
  Timer? _typing;
  final answers = <String, String>{};

  bool get capture => widget.location == null;
  List get items => [for (final cat in (tpl?['categories'] as List?) ?? const []) ...(cat['items'] as List)];
  int? get score {
    final y = answers.values.where((a) => a == 'Yes').length, n = answers.values.where((a) => a == 'No').length;
    return y + n == 0 ? null : (y / (y + n) * 100).round();
  }

  @override
  void initState() {
    super.initState();
    Api.get('/api/compliance/template').then((t) { if (mounted) setState(() => tpl = t as Map); }).catchError((_) {});
    if (capture) _locate();
  }

  @override
  void dispose() {
    _typing?.cancel();
    name.dispose();
    partner.dispose();
    typed.dispose();
    super.dispose();
  }

  Future<void> _locate() async {
    setState(() => locating = true);
    final p = await _myPosition();
    if (mounted) setState(() => locating = false);
    if (p != null) { typed.clear(); await _place(p, hand: false); }
    if (p == null && mounted) toast(context, 'Couldn’t get your position. Turn on location and try again.', tone: ToastTone.warning);
  }

  /// Takes a position and fills in its province (it can still be changed below).
  Future<void> _place(LatLng? p, {required bool hand}) async {
    final found = p == null ? null : await Provinces.at(p.latitude, p.longitude);
    if (!mounted) return;
    setState(() { pos = p; byHand = hand; outside = p != null && found == null; province = found; });
    if (outside) toast(context, 'This position is outside Zimbabwe.', tone: ToastTone.error);
  }

  /// "-17.8292, 31.0522", read once the person stops typing.
  void _onTyped(String t) {
    _typing?.cancel();
    if (t.trim().isEmpty) return;
    setState(() { pos = null; outside = false; }); // the old position no longer counts
    _typing = Timer(const Duration(milliseconds: 800), () {
      final m = RegExp(r'^\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)\s*$').firstMatch(t);
      final lat = double.tryParse(m?[1] ?? ''), lng = double.tryParse(m?[2] ?? '');
      if (!mounted) return;
      if (lat == null || lng == null || lat.abs() > 90 || lng.abs() > 180) { _place(null, hand: true); return; }
      _place(LatLng(lat, lng), hand: true);
    });
  }

  Future<void> _save() async {
    final missing = items.where((i) => !answers.containsKey(i['key'])).length;
    if (capture && outside) { toast(context, 'This position is outside Zimbabwe. Check it before saving.', tone: ToastTone.error); return; }
    if (capture && (name.text.trim().isEmpty || type == null || province == null || pos == null)) {
      toast(context, 'Add the name, type, province and the position.', tone: ToastTone.error);
      return;
    }
    if (missing > 0) { toast(context, 'Answer every checklist item ($missing left).', tone: ToastTone.error); return; }
    setState(() => busy = true);
    final a = {for (final e in answers.entries) e.key: {'answer': e.value}};
    try {
      final r = capture
          ? await Api.post('/api/compliance/locations', {
              'name': name.text.trim(), 'loc_type': type, 'province': province, 'partner_status': partnerStatus,
              'partner_name': partner.text.trim(), 'lat': pos!.latitude, 'lng': pos!.longitude, 'position_method': byHand ? 'Typed coordinates' : 'Device GPS', 'answers': a,
            })
          : await Api.post('/api/compliance/locations/${widget.location!['id']}/inspections', {'answers': a});
      if (!mounted) return;
      toast(context, r is Map && r['queued'] == true
          ? 'Saved on this phone. It’s sent when Vantora can be reached.'
          : capture ? 'Location captured · ${r['score'] ?? score}%' : 'Inspection saved · ${r['score'] ?? score}%', tone: ToastTone.success);
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final cats = (tpl?['categories'] as List?) ?? const [];
    final done = answers.length, total = items.length;
    return Scaffold(
      backgroundColor: Colors.transparent, // the app's glass backdrop
      body: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 6),
            child: Row(children: [
              _Circle(icon: Icons.arrow_back_rounded, onTap: () => Navigator.pop(context)),
              Expanded(child: Center(child: _Title(capture ? 'Capture location' : 'New inspection'))),
              const SizedBox(width: 48),
            ]),
          ),
          Expanded(child: tpl == null
              ? const Center(child: LogoLoader(size: 48))
              : ListView(padding: const EdgeInsets.fromLTRB(Space.page, 10, Space.page, 24), children: [
                  if (capture) ...[
                    _Card(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const _Label('Position'),
                      _FieldBox(
                        icon: Icons.place_outlined,
                        text: pos == null ? (locating ? 'Finding your position…' : 'Not set') : '${pos!.latitude.toStringAsFixed(5)}, ${pos!.longitude.toStringAsFixed(5)}',
                        trailing: locating
                            ? const SizedBox(width: 22, height: 22, child: LogoLoader(size: 14))
                            : TextButton(onPressed: _locate, child: Text(pos == null ? 'Use GPS' : 'Update')),
                      ),
                      const SizedBox(height: 6),
                      Text('Stand at the location: its position is taken from your phone’s GPS.', style: TextStyle(fontSize: 11.5, color: c.ink3)),
                      const SizedBox(height: 14),
                      const _Label('Or type the coordinates'),
                      _Input(controller: typed, hint: '-17.8292, 31.0522', onChanged: _onTyped),
                      if (outside) ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border.all(color: c.error)),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Icon(Icons.wrong_location_outlined, size: 20, color: c.error),
                            const SizedBox(width: 10),
                            Expanded(child: Text('Outside Zimbabwe. This location can’t be saved here. Check the coordinates: latitude comes first, with a minus sign.',
                                style: TextStyle(fontSize: 12.5, height: 1.35, color: c.inkStrong))),
                          ]),
                        ),
                      ],
                    ])),
                    const SizedBox(height: 22),
                    const _Section('Location information'),
                    const SizedBox(height: 10),
                    _Card(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const _Label('Name'),
                      _Input(controller: name, hint: 'e.g. Mbare Booth 2'),
                      const SizedBox(height: 14),
                      const _Label('Type'),
                      _Dropdown(value: type, hint: 'Branch, booth or lite branch', items: List<String>.from(tpl!['types'] as List), onChanged: (v) => setState(() => type = v)),
                      const SizedBox(height: 14),
                      const _Label('Province'),
                      _Dropdown(key: ValueKey('province-$province'), value: province, hint: 'Filled in from the position', items: List<String>.from(tpl!['provinces'] as List), onChanged: (v) => setState(() => province = v)),
                      const SizedBox(height: 14),
                      const _Label('Partner'),
                      _Dropdown(value: partnerStatus, hint: '', items: const ['Stand-alone', 'Third-Party Partner'], onChanged: (v) => setState(() => partnerStatus = v ?? partnerStatus)),
                      if (partnerStatus == 'Third-Party Partner') ...[
                        const SizedBox(height: 10),
                        _Input(controller: partner, hint: 'Partner name'),
                      ],
                    ])),
                  ] else
                    _Card(child: Row(children: [
                      Container(width: 46, height: 46, decoration: BoxDecoration(color: C.of(context).bg, borderRadius: BorderRadius.circular(14)),
                          child: Icon(_typeIcon('${widget.location!['loc_type']}'), color: C.of(context).inkStrong)),
                      const SizedBox(width: 12),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('${widget.location!['name']}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: C.of(context).inkStrong)),
                        Text('${widget.location!['loc_type']} · ${widget.location!['province']}', style: TextStyle(fontSize: 12.5, color: c.ink2)),
                      ])),
                    ])),
                  const SizedBox(height: 22),
                  Row(children: [
                    const Expanded(child: _Section('Checklist')),
                    Text('$done of $total', style: TextStyle(fontSize: 12.5, color: c.ink2)),
                  ]),
                  const SizedBox(height: 10),
                  for (final cat in cats) ...[
                    _Card(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${cat['name']}', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: C.of(context).inkStrong)),
                      for (final it in cat['items'] as List) ...[
                        const SizedBox(height: 12),
                        Text('${it['label']}', style: TextStyle(fontSize: 13, color: c.inkBody)),
                        const SizedBox(height: 8),
                        Row(children: [
                          for (final a in ['Yes', 'No', 'N/A']) ...[
                            Expanded(child: _Answer(label: a, on: answers[it['key']] == a, onTap: () => setState(() => answers['${it['key']}'] = a))),
                            if (a != 'N/A') const SizedBox(width: 8),
                          ],
                        ]),
                      ],
                    ])),
                    const SizedBox(height: 12),
                  ],
                ])),
          // ------------------------------------------------ bottom bar: score + save
          Container(
            padding: const EdgeInsets.fromLTRB(22, 14, 16, 14),
            decoration: BoxDecoration(color: C.of(context).sheet, borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
                boxShadow: [BoxShadow(color: Color(0x1A000000), blurRadius: 18, offset: Offset(0, -4))]),
            child: Row(children: [
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text('Score so far', style: TextStyle(fontSize: 12, color: c.ink2)),
                Text.rich(TextSpan(children: [
                  TextSpan(text: score == null ? '—' : '$score%', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: C.of(context).inkStrong)),
                  if (score != null) TextSpan(text: '  ${_band(score).$1}', style: TextStyle(fontSize: 12.5, color: _band(score).$2, fontWeight: FontWeight.w600)),
                ])),
              ])),
              SizedBox(height: 54, child: FilledButton(
                style: FilledButton.styleFrom(backgroundColor: c.primary, shape: const StadiumBorder(), padding: const EdgeInsets.symmetric(horizontal: 26)),
                onPressed: busy || tpl == null ? null : _save,
                child: Text(busy ? 'Saving…' : capture ? 'Save location' : 'Save inspection', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
              )),
            ]),
          ),
        ]),
      ),
    );
  }
}

// ================================================================== small pieces

class _Card extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  const _Card({required this.child, this.padding = const EdgeInsets.all(16)});
  @override
  Widget build(BuildContext context) => SizedBox(width: double.infinity, child: Glass(padding: padding, radius: 22, child: child));
}

class _StatCard extends StatelessWidget {
  final IconData icon;
  final String chip, value, label, foot;
  final bool? up;
  const _StatCard({required this.icon, required this.chip, required this.value, required this.label, required this.foot, required this.up});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return _Card(
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(width: 40, height: 40, decoration: BoxDecoration(color: C.of(context).bg, shape: BoxShape.circle), child: Icon(icon, size: 20, color: C.of(context).inkStrong)),
          const Spacer(),
          _Pill(label: chip, small: true, onTap: null),
        ]),
        const SizedBox(height: 14),
        Text(value, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w600, color: C.of(context).inkStrong, letterSpacing: -.5)),
        Text(label, style: TextStyle(fontSize: 12, color: c.ink2)),
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(color: C.of(context).bg, borderRadius: BorderRadius.circular(12)),
          child: Row(children: [
            if (up != null) Icon(up! ? Icons.arrow_upward_rounded : Icons.arrow_downward_rounded, size: 13, color: up! ? c.success : c.error),
            if (up != null) const SizedBox(width: 3),
            Expanded(child: Text(foot, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: c.inkBody))),
          ]),
        ),
      ]),
    );
  }
}

class _Heading extends StatelessWidget {
  final String title, action;
  final VoidCallback? onAction;
  const _Heading({required this.title, required this.action, required this.onAction});
  @override
  Widget build(BuildContext context) => Row(children: [
        Expanded(child: Text(title, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: C.of(context).inkStrong))),
        GestureDetector(onTap: onAction, child: Text(action, style: TextStyle(fontSize: 13, color: C.of(context).ink2))),
      ]);
}

class _Section extends StatelessWidget {
  final String text;
  const _Section(this.text);
  @override
  Widget build(BuildContext context) => Text(text, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: C.of(context).inkStrong));
}

class _Title extends StatelessWidget {
  final String text;
  const _Title(this.text);
  @override
  Widget build(BuildContext context) => Text(text, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: C.of(context).inkStrong));
}

class _Label extends StatelessWidget {
  final String text;
  const _Label(this.text);
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(text, style: TextStyle(fontSize: 12.5, color: C.of(context).inkBody, fontWeight: FontWeight.w500)));
}

class _FieldBox extends StatelessWidget {
  final IconData icon;
  final String text;
  final Widget? trailing;
  const _FieldBox({required this.icon, required this.text, this.trailing});
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.fromLTRB(14, 6, 8, 6),
        constraints: const BoxConstraints(minHeight: 52),
        decoration: BoxDecoration(color: C.of(context).bg, borderRadius: BorderRadius.circular(16)),
        child: Row(children: [
          Icon(icon, size: 20, color: C.of(context).inkStrong),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: TextStyle(fontSize: 14, color: C.of(context).inkStrong))),
          ?trailing,
        ]),
      );
}

class _Input extends StatelessWidget {
  final TextEditingController controller;
  final String hint;
  final ValueChanged<String>? onChanged;
  const _Input({required this.controller, required this.hint, this.onChanged});
  @override
  Widget build(BuildContext context) => TextField(
        controller: controller,
        onChanged: onChanged,
        textCapitalization: TextCapitalization.words,
        decoration: InputDecoration(
          hintText: hint, filled: true, fillColor: C.of(context).bg,
          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide.none),
          enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide.none),
          focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: C.of(context).primary)),
        ),
      );
}

class _Dropdown extends StatelessWidget {
  final String? value;
  final String hint;
  final List<String> items;
  final ValueChanged<String?> onChanged;
  const _Dropdown({super.key, required this.value, required this.hint, required this.items, required this.onChanged});
  @override
  Widget build(BuildContext context) => DropdownButtonFormField<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, 
        initialValue: value,
        isExpanded: true,
        borderRadius: BorderRadius.circular(16),
        icon: const Icon(Icons.keyboard_arrow_down_rounded),
        hint: Text(hint),
        decoration: InputDecoration(
          filled: true, fillColor: C.of(context).bg,
          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide.none),
          enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide.none),
        ),
        items: [for (final i in items) DropdownMenuItem(value: i, child: Text(i))],
        onChanged: onChanged,
      );
}

class _Answer extends StatelessWidget {
  final String label;
  final bool on;
  final VoidCallback onTap;
  const _Answer({required this.label, required this.on, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final col = label == 'Yes' ? c.success : label == 'No' ? c.error : c.ink2;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        height: 40,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: on ? col : C.of(context).bg, borderRadius: BorderRadius.circular(99)),
        child: Text(label, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: on ? c.onStatus : c.inkBody)),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  final String text;
  final Color color;
  final bool big;
  const _StatusChip({required this.text, required this.color, this.big = false});
  @override
  Widget build(BuildContext context) => Container(
        padding: EdgeInsets.symmetric(horizontal: big ? 14 : 10, vertical: big ? 9 : 5),
        decoration: BoxDecoration(color: color.withValues(alpha: .14), borderRadius: BorderRadius.circular(99)),
        child: Text(text, style: TextStyle(fontSize: big ? 12.5 : 11.5, fontWeight: FontWeight.w600, color: color)),
      );
}

class _Pill extends StatelessWidget {
  final String label;
  final bool small;
  final VoidCallback? onTap;
  const _Pill({required this.label, this.small = false, required this.onTap});
  @override
  Widget build(BuildContext context) => Material(
        color: C.of(context).sheet,
        shape: StadiumBorder(side: BorderSide(color: small ? C.of(context).line : Colors.transparent)),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: Padding(
            padding: EdgeInsets.symmetric(horizontal: small ? 10 : 18, vertical: small ? 5 : 13),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(label, style: TextStyle(fontSize: small ? 11.5 : 14, fontWeight: FontWeight.w500, color: C.of(context).inkStrong)),
              if (small) Icon(Icons.keyboard_arrow_down_rounded, size: 15, color: C.of(context).inkStrong),
            ]),
          ),
        ),
      );
}

class _Circle extends StatelessWidget {
  final IconData icon;
  final VoidCallback onTap;
  final bool dark;
  final double size;
  final String? tooltip;
  const _Circle({required this.icon, required this.onTap, this.dark = false, this.size = 48, this.tooltip});
  @override
  Widget build(BuildContext context) {
    final b = Material(
      color: dark ? C.of(context).inkStrong : C.of(context).sheet,
      shape: const CircleBorder(),
      elevation: dark ? 0 : 2,
      shadowColor: const Color(0x22000000),
      child: InkWell(customBorder: const CircleBorder(), onTap: onTap,
          child: SizedBox(width: size, height: size, child: Icon(icon, color: dark ? C.of(context).sheet : C.of(context).inkStrong, size: size * .44))),
    );
    return tooltip == null ? b : Tooltip(message: tooltip!, child: b);
  }
}

class _Facts extends StatelessWidget {
  final List<(String, String)> rows;
  const _Facts({required this.rows});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
      decoration: BoxDecoration(color: C.of(context).bg, borderRadius: BorderRadius.circular(18)),
      child: Column(children: [
        for (final r in rows)
          if (r.$2.isNotEmpty)
            Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 90, child: Text(r.$1, style: TextStyle(fontSize: 12.5, color: c.ink2))),
              Expanded(child: Text(r.$2, textAlign: TextAlign.right, style: TextStyle(fontSize: 13.5, color: C.of(context).inkStrong))),
            ])),
      ]),
    );
  }
}
