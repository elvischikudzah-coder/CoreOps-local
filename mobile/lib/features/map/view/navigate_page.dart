// Turn-by-turn navigation inside Vantora (no other maps app): the Vantora map in its navigation
// look, the road route in navy (the part already driven greyed), the camera following you and
// turning with you, the next turn on top and the time, distance and arrival time at the bottom.
// Leaving the route plans a new one (when there's a connection); arriving says so. The route and
// the map around the locations are kept on the phone, so this also works without a connection.
// Your speed shows in a circle with the road's speed limit beside it; above the limit the road
// ahead turns red and a message gives the limit until you are back under it.
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/map/data/mapstyle.dart';
import 'package:vantora/features/map/data/routing.dart';
import 'package:vantora/features/map/data/voice.dart';

const _route = '#FFFFFF';
const _speeding = '#E5484D';
/// You: a green dot. The destination: a dark pin with a white ring.
const _you = '#2E9E6A';
const _dest = '#111827';
/// km/h over the limit before it counts as speeding (GPS speed wobbles a little).
const _tolerance = 3;

IconData maneuverIcon(Maneuver m) {
  final mod = m.modifier ?? '';
  switch (m.type) {
    case 'depart': return Icons.navigation_rounded;
    case 'arrive': return Icons.flag_rounded;
    case 'roundabout':
    case 'rotary': return Icons.roundabout_right_rounded;
    case 'merge': return Icons.merge_rounded;
    case 'fork': return mod.contains('left') ? Icons.fork_left_rounded : Icons.fork_right_rounded;
  }
  if (mod == 'uturn') return Icons.u_turn_left_rounded;
  if (mod == 'sharp left') return Icons.turn_sharp_left_rounded;
  if (mod == 'sharp right') return Icons.turn_sharp_right_rounded;
  if (mod == 'slight left') return Icons.turn_slight_left_rounded;
  if (mod == 'slight right') return Icons.turn_slight_right_rounded;
  if (mod == 'left') return Icons.turn_left_rounded;
  if (mod == 'right') return Icons.turn_right_rounded;
  return Icons.straight_rounded;
}

class NavigatePage extends StatefulWidget {
  final LatLng to;
  final String name;
  final NavRoute? route;
  const NavigatePage({super.key, required this.to, required this.name, this.route});
  @override
  State<NavigatePage> createState() => _NavigatePageState();
}

class _NavigatePageState extends State<NavigatePage> {
  MapLibreMapController? ctl;
  NavRoute? route;
  Line? ahead, done;
  StreamSubscription<Position>? sub;
  LatLng? me;
  Located? at;
  bool following = true, rerouting = false, arrived = false, noRoute = false;
  int offCount = 0;
  DateTime lastReroute = DateTime.fromMillisecondsSinceEpoch(0);
  final voice = VoiceGuide();
  bool spoke = false, saidArrived = false;
  SpeedLimits? limits;
  /// Your speed (km/h, smoothed) and the limit where you are (null: not known / off the route).
  double? kmh;
  int? limit;
  bool usual = false, over = false;
  Position? lastFix;
  Circle? youDot;
  Timer? still;
  bool firstFix = true;
  ScaffoldMessengerState? messenger;

  @override
  void initState() {
    super.initState();
    route = widget.route;
    if (route != null) _loadLimits();
    voice.init().then((_) { if (mounted) setState(() {}); if (route != null) { voice.start(route!); spoke = true; } });
    _start();
    // No new fix for a few seconds (a phone standing still sends none): you are not moving.
    still = Timer.periodic(const Duration(seconds: 2), (_) {
      final f = lastFix;
      if (f == null || (kmh ?? 0) == 0 || DateTime.now().difference(f.timestamp).inSeconds < 5) return;
      kmh = 0;
      _checkSpeed(at);
      if (mounted) setState(() {});
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    messenger = ScaffoldMessenger.maybeOf(context);
  }

  @override
  void dispose() {
    if (over) messenger?.hideCurrentSnackBar();
    sub?.cancel();
    still?.cancel();
    voice.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) {
      if (mounted) setState(() => noRoute = true);
      return;
    }
    // Start at once from where the phone last knew it was (if recent); live fixes follow.
    try {
      final last = await Geolocator.getLastKnownPosition();
      if (last != null && me == null && DateTime.now().difference(last.timestamp).inMinutes < 5) await _fix(last);
    } catch (_) {}
    sub = Geolocator.getPositionStream(locationSettings: const LocationSettings(accuracy: LocationAccuracy.bestForNavigation, distanceFilter: 4))
        .listen(_fix, onError: (_) {});
  }

  Future<void> _plan(LatLng from) async {
    if (route != null) voice.rerouting();
    rerouting = true;
    if (mounted) setState(() {});
    final r = await fetchRoute(from, widget.to);
    rerouting = false;
    lastReroute = DateTime.now();
    if (!mounted) return;
    if (r != null) {
      route = r;
      noRoute = false;
      if (!spoke) { voice.start(r); spoke = true; }
      limits = null;
      _loadLimits();
      await _draw();
    } else if (route == null) {
      noRoute = true;
    }
    setState(() {});
  }

  /// The speed limits along the route; tried again a few times when the service doesn't answer.
  /// Shown at once, not only at the next GPS fix (a phone standing still sends almost none).
  Future<void> _loadLimits() async {
    final r = route;
    for (var tries = 0; r != null && tries < 4; tries++) {
      if (tries > 0) await Future<void>.delayed(const Duration(seconds: 20));
      if (!mounted || route != r) return;
      final l = await fetchSpeedLimits(r, widget.to);
      if (!mounted || route != r) return;
      if (l != null) {
        limits = l;
        _checkSpeed(at);
        setState(() {});
        return;
      }
    }
  }

  /// Speed from the GPS (or from the last two fixes when the phone gives none), smoothed.
  void _speed(Position p) {
    double? s = p.speed >= 0 ? p.speed * 3.6 : null;
    // GPS speed while standing still wobbles a few km/h: below walking pace, or no surer than
    // its own error, it counts as not moving.
    if (s != null && (s < 4 || (p.speedAccuracy > 0 && p.speed < p.speedAccuracy))) s = 0;
    final prev = lastFix;
    if (s == null && prev != null) {
      final secs = p.timestamp.difference(prev.timestamp).inMilliseconds / 1000;
      if (secs > 0.5) s = distKm(LatLng(prev.latitude, prev.longitude), LatLng(p.latitude, p.longitude)) / secs * 3600;
    }
    lastFix = p;
    if (s == null) return;
    kmh = kmh == null ? s : kmh! * .4 + s * .6;
    if (kmh! < 4) kmh = 0;
  }

  /// Over the limit: the road ahead turns red and a message gives the limit; back under it, both go.
  void _checkSpeed(Located? l) {
    final onRoute = l != null && l.offKm < 0.05 && !arrived;
    limit = onRoute ? limits?.at(l.alongKm) : null;
    usual = onRoute && (limits?.usualAt(l.alongKm) ?? false);
    final lim = limit, v = kmh;
    final now = lim != null && v != null && (over ? v > lim : v > lim + _tolerance);
    if (now == over) {
      if (now && _shownLimit != lim) _showSpeeding(lim); // a new limit while still too fast
      return;
    }
    over = now;
    if (ahead != null) ctl?.updateLine(ahead!, LineOptions(lineColor: over ? _speeding : _route));
    if (over) {
      _showSpeeding(lim!);
      if (voice.on) voice.say('Slow down. The speed limit is $lim.');
    } else {
      _shownLimit = null;
      messenger?.hideCurrentSnackBar();
    }
  }

  int? _shownLimit;
  void _showSpeeding(int lim) {
    _shownLimit = lim;
    final m = messenger;
    if (m == null) return;
    m.hideCurrentSnackBar();
    m.showSnackBar(SnackBar(
      duration: const Duration(days: 1),
      behavior: SnackBarBehavior.floating,
      backgroundColor: const Color(0xFFD93036),
      margin: EdgeInsets.fromLTRB(14, 0, 14, MediaQuery.sizeOf(context).height * .2 + 150),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      content: Row(children: [
        const Icon(Icons.speed_rounded, color: Colors.white),
        const SizedBox(width: 10),
        Expanded(child: Text('Too fast. The speed limit here is $lim km/h.', style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w700))),
      ]),
    ));
  }

  Future<void> _fix(Position p) async {
    final fix = LatLng(p.latitude, p.longitude);
    // Standing still the GPS position drifts (tens of metres where the signal is weak): a small
    // shift without real speed is ignored, so the dot stays where you are.
    final prev = me;
    if (prev != null && p.speed < 1.5 && distKm(prev, fix) * 1000 < math.max(12, p.accuracy * .8)) {
      lastFix = p;
      kmh = 0;
      _checkSpeed(at);
      if (mounted) setState(() {});
      return;
    }
    _speed(p);
    me = fix;
    if (route == null) {
      _checkSpeed(null);
      _moveYou(me!);
      if (following) _chase(me!, 0);
      if (mounted) setState(() {});
      if (!rerouting) await _plan(me!);
      return;
    }
    final l = locate(route!, me!);
    at = l;
    if (route!.km - l.alongKm < 0.03 || distKm(me!, widget.to) < 0.03) arrived = true;
    if (arrived && !saidArrived) { saidArrived = true; voice.arrived(widget.name); }
    if (!arrived) {
      final ni = nextStep(route!, l.alongKm);
      voice.progress(route!, ni, (route!.steps[ni].startKm - l.alongKm) * 1000);
    }
    // A saved route planned from somewhere else: plan it again from where you are now.
    final wasFirst = firstFix;
    firstFix = false;
    if (wasFirst && l.offKm > 0.15 && !rerouting && !arrived) _plan(me!);
    // Off the road route for a few fixes: plan again (not more than every 15 s).
    offCount = l.offKm > 0.06 ? offCount + 1 : 0;
    if (offCount >= 3 && !rerouting && !arrived && DateTime.now().difference(lastReroute).inSeconds > 15) {
      offCount = 0;
      _plan(me!);
    }
    _checkSpeed(l);
    _updateLines(l);
    _moveYou(l.offKm < 0.05 ? l.point : me!);
    if (following) _chase(l.offKm < 0.05 ? l.point : me!, l.heading);
    if (mounted) setState(() {});
  }

  /// Navigation camera, as on the desktop: close in (zoom 17), tilted 58°, turned to the direction
  /// of travel, with you in the lower part of the screen so the road ahead shows.
  void _chase(LatLng at, double heading) {
    ctl?.animateCamera(CameraUpdate.newCameraPosition(CameraPosition(target: at, zoom: 17, tilt: 58, bearing: heading)), duration: const Duration(milliseconds: 900));
  }

  Future<void> _draw() async {
    final c = ctl, r = route;
    if (c == null || r == null) return;
    await c.clearLines();
    await c.clearCircles();
    done = await c.addLine(LineOptions(geometry: [r.coords.first, r.coords.first], lineColor: '#7A7A7A', lineWidth: 7, lineOpacity: .8, lineJoin: 'round'));
    await c.addLine(LineOptions(geometry: r.coords, lineColor: '#000000', lineWidth: 11, lineJoin: 'round'));
    ahead = await c.addLine(LineOptions(geometry: r.coords, lineColor: over ? _speeding : _route, lineWidth: 7, lineJoin: 'round'));
    await c.addCircle(CircleOptions(geometry: widget.to, circleRadius: 10, circleColor: _dest, circleStrokeColor: '#FFFFFF', circleStrokeWidth: 4));
    youDot = null;
    if (at != null) _updateLines(at!);
    final m = me;
    if (m != null) _moveYou(at != null && at!.offKm < 0.05 ? at!.point : m);
  }

  /// The green dot: where you are (on the road when you're on the route).
  Future<void> _moveYou(LatLng p) async {
    final c = ctl;
    if (c == null) return;
    final d = youDot;
    if (d != null) {
      await c.updateCircle(d, CircleOptions(geometry: p));
    } else {
      youDot = await c.addCircle(CircleOptions(geometry: p, circleRadius: 9, circleColor: _you, circleStrokeColor: '#FFFFFF', circleStrokeWidth: 3));
    }
  }

  Future<void> _updateLines(Located l) async {
    final c = ctl, r = route;
    if (c == null || r == null || ahead == null || done == null) return;
    final passed = [...r.coords.sublist(0, l.seg + 1), l.point];
    final left = [l.point, ...r.coords.sublist(l.seg + 1)];
    await c.updateLine(done!, LineOptions(geometry: passed));
    await c.updateLine(ahead!, LineOptions(geometry: left));
  }

  void _recentre() {
    setState(() => following = true);
    ctl?.updateContentInsets(EdgeInsets.only(top: MediaQuery.sizeOf(context).height * .42), true);
    if (at != null) _chase(at!.point, at!.heading);
  }

  void _overview() {
    final r = route;
    if (r == null || ctl == null) return;
    setState(() => following = false);
    ctl!.updateContentInsets(EdgeInsets.zero, true);
    final la = r.coords.map((p) => p.latitude), lo = r.coords.map((p) => p.longitude);
    ctl!.animateCamera(CameraUpdate.newLatLngBounds(
      LatLngBounds(southwest: LatLng(la.reduce((a, b) => a < b ? a : b), lo.reduce((a, b) => a < b ? a : b)), northeast: LatLng(la.reduce((a, b) => a > b ? a : b), lo.reduce((a, b) => a > b ? a : b))),
      left: 60, top: 220, right: 60, bottom: 220));
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final r = route, l = at;
    final along = l?.alongKm ?? 0;
    final leftKm = r == null ? null : (r.km - along).clamp(0, r.km).toDouble();
    final leftMin = r == null || leftKm == null ? null : r.min * (leftKm / (r.km == 0 ? 1 : r.km));
    final ni = r == null ? null : nextStep(r, along);
    final next = ni == null || r!.steps.isEmpty ? null : r.steps[ni];
    final then = ni == null || r == null || ni + 1 >= r.steps.length ? null : r.steps[ni + 1];
    final toTurn = next == null ? null : (next.startKm - along).clamp(0, 9999).toDouble();
    final eta = leftMin == null ? null : DateTime.now().add(Duration(minutes: leftMin.round()));
    return Scaffold(
      backgroundColor: c.page,
      body: Stack(children: [
        MapLibreMap(
          styleString: vantoraStyle(dark: true),
          // Opens where the trip starts (not at the destination); you are the green dot.
          initialCameraPosition: CameraPosition(target: me ?? widget.route?.coords.first ?? widget.to, zoom: 15, tilt: 58),
          compassEnabled: false,
          attributionButtonPosition: AttributionButtonPosition.bottomLeft,
          onMapCreated: (m) => ctl = m,
          onStyleLoadedCallback: () {
            _draw();
            // Keep you low in the view (like the desktop), the road ahead above.
            ctl?.updateContentInsets(EdgeInsets.only(top: MediaQuery.sizeOf(context).height * .42), false);
            if (at != null && me != null) _chase(at!.point, at!.heading);
          },
          onCameraTrackingDismissed: () { if (mounted) setState(() => following = false); },
        ),
        // ------------------------------------------------ next turn
        SafeArea(child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              // Always the deep navy, so the white directions read in light and dark mode.
              decoration: BoxDecoration(color: kHeroColors[1], borderRadius: BorderRadius.circular(24),
                  boxShadow: [BoxShadow(color: kHeroColors[0].withValues(alpha: .45), blurRadius: 18, offset: const Offset(0, 8))]),
              child: arrived
                  ? Row(children: [
                      const Icon(Icons.flag_rounded, color: Colors.white, size: 36),
                      const SizedBox(width: 14),
                      Expanded(child: Text('You’ve arrived at ${widget.name}', style: const TextStyle(color: Colors.white, fontSize: 19, fontWeight: FontWeight.w700))),
                    ])
                  : next == null
                      ? Row(children: [
                          const SizedBox(width: 28, height: 28, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 3)),
                          const SizedBox(width: 14),
                          Expanded(child: Text(noRoute ? 'No route: turn on location and connect once to plan it' : rerouting ? 'Finding the road route…' : 'Waiting for your position…',
                              style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w600))),
                        ])
                      : Row(children: [
                          Icon(maneuverIcon(next.man), color: Colors.white, size: 44),
                          const SizedBox(width: 14),
                          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(fmtKm(toTurn!), style: const TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w800, height: 1.1)),
                            Text(next.text, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 15.5, fontWeight: FontWeight.w500)),
                          ])),
                        ]),
            ),
            if (then != null && !arrived)
              Align(alignment: Alignment.centerLeft, child: Container(
                margin: const EdgeInsets.only(top: 6, left: 10),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                decoration: BoxDecoration(color: kHeroColors[0], borderRadius: BorderRadius.circular(16)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Text('Then ', style: TextStyle(color: Colors.white70, fontSize: 13)),
                  Icon(maneuverIcon(then.man), color: Colors.white, size: 18),
                ]),
              )),
            if (rerouting && r != null)
              Align(alignment: Alignment.centerLeft, child: Container(
                margin: const EdgeInsets.only(top: 6, left: 10),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                decoration: BoxDecoration(color: c.warning, borderRadius: BorderRadius.circular(16)),
                child: const Text('Off the route — finding a new one', style: TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w600)),
              )),
          ]),
        )),
        // ------------------------------------------------ speed and the speed limit
        Positioned(
          left: 14, bottom: MediaQuery.sizeOf(context).height * .2 + 14,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (limit != null) _LimitSign(kmh: limit!, usual: usual),
            if (limit != null) const SizedBox(height: 10),
            _SpeedCircle(kmh: kmh, over: over),
          ]),
        ),
        // ------------------------------------------------ map buttons
        Positioned(
          right: 14, bottom: MediaQuery.sizeOf(context).height * .2 + 14,
          child: Column(children: [
            _MapButton(icon: Icons.alt_route_rounded, tooltip: 'Whole route', onTap: _overview),
            const SizedBox(height: 10),
            if (!following) _MapButton(icon: Icons.my_location_rounded, tooltip: 'Follow me', onTap: _recentre),
          ]),
        ),
        // ------------------------------------------------ trip + timeline of turns (pull up)
        DraggableScrollableSheet(
          initialChildSize: .2, minChildSize: .2, maxChildSize: .75, snap: true,
          builder: (context, scroll) => Container(
            decoration: BoxDecoration(color: c.sheet, borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
                boxShadow: const [BoxShadow(color: Color(0x26000000), blurRadius: 24, offset: Offset(0, -6))]),
            child: ListView(controller: scroll, padding: EdgeInsets.fromLTRB(20, 8, 14, 16 + MediaQuery.paddingOf(context).bottom), children: [
              Center(child: Container(width: 40, height: 4, decoration: BoxDecoration(color: c.ink3.withValues(alpha: .4), borderRadius: BorderRadius.circular(99)))),
              const SizedBox(height: 10),
              Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                  Text(leftMin == null ? widget.name : arrived ? 'Arrived' : fmtMin(leftMin),
                      maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: arrived ? c.success : c.inkStrong)),
                  const SizedBox(height: 2),
                  Text(
                    leftKm == null ? 'Planning the route' : '${fmtKm(leftKm)} · arrive ${TimeOfDay.fromDateTime(eta!).format(context)}${r!.saved ? ' · saved route' : ''}',
                    style: TextStyle(fontSize: 13.5, color: c.ink2),
                  ),
                  Text(widget.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: c.ink3)),
                ])),
                Tooltip(message: voice.on ? 'Mute directions' : 'Speak directions', child: IconButton.filledTonal(
                  onPressed: () async { await voice.setOn(!voice.on); setState(() {}); if (voice.on && next != null) voice.say(next.text); },
                  icon: Icon(voice.on ? Icons.volume_up_rounded : Icons.volume_off_rounded))),
                const SizedBox(width: 8),
                Tooltip(message: 'End navigation', child: Material(
                  color: c.error, shape: const CircleBorder(),
                  child: InkWell(customBorder: const CircleBorder(), onTap: () => Navigator.pop(context, arrived),
                      child: const SizedBox(width: 54, height: 54, child: Icon(Icons.close_rounded, color: Colors.white, size: 26))),
                )),
              ]),
              if (r != null && r.steps.isNotEmpty) ...[
                const SizedBox(height: 18),
                Text('Turns', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: c.inkStrong)),
                const SizedBox(height: 10),
                for (final (i, st) in r.steps.indexed)
                  _TurnRow(step: st, done: i < (ni ?? 0) || arrived, current: i == ni && !arrived, last: i == r.steps.length - 1,
                      away: i >= (ni ?? 0) ? (st.startKm - along).clamp(0, 9999).toDouble() : null),
              ],
            ]),
          ),
        ),
      ]),
    );
  }
}

/// Your speed, in a circle: red when over the limit.
class _SpeedCircle extends StatelessWidget {
  final double? kmh;
  final bool over;
  const _SpeedCircle({required this.kmh, required this.over});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final fg = over ? Colors.white : c.inkStrong;
    return Semantics(
      label: kmh == null ? 'Speed not known yet' : 'Speed ${kmh!.round()} kilometres per hour${over ? ', over the limit' : ''}',
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 250),
        width: 78, height: 78,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: over ? const Color(0xFFD93036) : c.sheet,
          border: Border.all(color: over ? Colors.white : c.line, width: 3),
          boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 14, offset: Offset(0, 5))],
        ),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text(kmh == null ? '–' : '${kmh!.round()}', style: TextStyle(fontSize: 27, height: 1, fontWeight: FontWeight.w800, color: fg, fontFeatures: const [FontFeature.tabularFigures()])),
          const SizedBox(height: 2),
          Text('km/h', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: fg.withValues(alpha: .75))),
        ]),
      ),
    );
  }
}

/// The road's speed limit, as the road sign (white disc, red ring). "Usual" when no limit is
/// mapped for the road and the usual one for its kind is shown.
class _LimitSign extends StatelessWidget {
  final int kmh;
  final bool usual;
  const _LimitSign({required this.kmh, required this.usual});
  @override
  Widget build(BuildContext context) => Semantics(
        label: 'Speed limit $kmh${usual ? ', usual for this road' : ''}',
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(
            width: 62, height: 62, alignment: Alignment.center,
            decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white, border: Border.all(color: const Color(0xFFD93036), width: 6),
                boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 12, offset: Offset(0, 4))]),
            child: Text('$kmh', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Colors.black, height: 1)),
          ),
          if (usual)
            Container(
              margin: const EdgeInsets.only(top: 4),
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
              decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(99)),
              child: const Text('usual', style: TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w600)),
            ),
        ]),
      );
}

class _MapButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final VoidCallback onTap;
  const _MapButton({required this.icon, required this.tooltip, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Tooltip(message: tooltip, child: Material(
      color: c.sheet, shape: const CircleBorder(), elevation: 4, shadowColor: const Color(0x40000000),
      child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: SizedBox(width: 50, height: 50, child: Icon(icon, color: c.primary))),
    ));
  }
}

/// One turn in the timeline: passed (ticked, greyed), the next one (highlighted) or to come.
class _TurnRow extends StatelessWidget {
  final RouteStep step;
  final bool done, current, last;
  final double? away;
  const _TurnRow({required this.step, required this.done, required this.current, required this.last, this.away});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final col = done ? c.ink3 : current ? c.primary : c.inkBody;
    return IntrinsicHeight(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(width: 40, child: Column(children: [
        Container(
          width: 34, height: 34,
          decoration: BoxDecoration(shape: BoxShape.circle, color: current ? c.primary : done ? c.bg : c.primaryTint),
          child: Icon(done ? Icons.check_rounded : maneuverIcon(step.man), size: 19, color: current ? c.onPrimary : col),
        ),
        if (!last) Expanded(child: Container(width: 2.5, margin: const EdgeInsets.symmetric(vertical: 3), color: done ? c.ink3.withValues(alpha: .35) : c.primary.withValues(alpha: .35))),
      ])),
      const SizedBox(width: 10),
      Expanded(child: Padding(
        padding: const EdgeInsets.only(bottom: 14, top: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text(step.text, style: TextStyle(fontSize: 14, fontWeight: current ? FontWeight.w700 : FontWeight.w500, color: col,
              decoration: done ? TextDecoration.lineThrough : null, decorationColor: c.ink3))),
          const SizedBox(width: 8),
          Text(away != null ? fmtKm(away!) : fmtKm(step.km), style: TextStyle(fontSize: 12.5, color: c.ink2)),
        ]),
      )),
    ]));
  }
}
