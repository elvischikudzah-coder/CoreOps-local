// Spoken turn-by-turn directions, the same wording and timing as the web app
// (web/src/features/operations/voice.tsx): each turn is announced as you pass 500 m, 200 m and
// 50 m before it, once each, with the road name; the start, arriving and re-routing are said too.
// Uses the phone's own text-to-speech (free, works offline with the installed voice).
import 'package:flutter_tts/flutter_tts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:coreops/features/map/data/routing.dart';

const _ord = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

String _distance(double m) {
  if (m >= 1000) {
    final k = (m / 100).round() / 10;
    return '${k == k.roundToDouble() ? k.toInt() : k} kilometres';
  }
  final r = ((m / 50).round() * 50).clamp(50, 1000);
  return '$r metres';
}

/// What to do at a manoeuvre, in words ("turn left onto Samora Machel Avenue").
String spokenAction(Maneuver m, String road) {
  final onto = road.isNotEmpty ? ' onto $road' : '';
  final dir = (m.modifier ?? '').replaceAll('uturn', 'U-turn');
  switch (m.type) {
    case 'depart': return 'head off${road.isNotEmpty ? ' on $road' : ''}';
    case 'arrive': return 'you will arrive at your destination';
    case 'roundabout':
    case 'rotary':
    case 'exit roundabout':
    case 'exit rotary':
      final e = m.exit ?? 0;
      return 'at the roundabout, take the ${e > 0 && e < _ord.length ? _ord[e] : 'next'} exit$onto';
    case 'continue':
    case 'new name': return 'continue straight${road.isNotEmpty ? ' on $road' : ''}';
    case 'merge': return 'merge$onto';
    case 'fork': return 'keep ${dir.isEmpty ? 'ahead' : dir}$onto';
    case 'end of road': return 'at the end of the road, turn $dir$onto';
  }
  if (dir == 'U-turn') return 'make a U-turn$onto';
  if (dir == 'straight') return 'go straight$onto';
  return 'turn ${dir.isEmpty ? 'ahead' : dir}$onto';
}

String _cap(String s) => s.isEmpty ? s : '${s[0].toUpperCase()}${s.substring(1)}';

class VoiceGuide {
  final FlutterTts _tts = FlutterTts();
  bool on = true;
  final Set<String> _said = {};
  bool _ready = false;

  Future<void> init() async {
    try {
      on = (await SharedPreferences.getInstance()).getBool('nav_voice') ?? true;
      await _tts.setLanguage('en-GB');
      await _tts.setSpeechRate(.5);
      await _tts.awaitSpeakCompletion(false);
      _ready = true;
    } catch (_) {}
  }

  Future<void> setOn(bool v) async {
    on = v;
    if (!v) await _tts.stop();
    (await SharedPreferences.getInstance()).setBool('nav_voice', v);
  }

  Future<void> say(String text, {bool always = false}) async {
    if (!_ready || (!on && !always)) return;
    try { await _tts.speak(text); } catch (_) {}
  }

  /// A new route: say the first instruction and the distance.
  void start(NavRoute r) {
    _said.clear();
    final first = r.steps.isEmpty ? null : r.steps.first;
    if (first == null) return;
    say('${_cap(spokenAction(first.man, first.name))}. The trip is ${_distance(r.km * 1000)}.');
  }

  /// Called on every position fix: announces the next turn at 500 m, 200 m and 50 m.
  void progress(NavRoute r, int next, double metresToTurn) {
    if (next <= 0 || next >= r.steps.length) return;
    final st = r.steps[next];
    final action = spokenAction(st.man, st.name);
    for (final mark in const [500, 200, 50]) {
      final key = '$next@$mark';
      if (_said.contains(key)) continue;
      // Only once you've come within this mark (and not if you're already well past it).
      if (metresToTurn <= mark && metresToTurn > (mark == 50 ? -30 : mark * .4)) {
        _said.add(key);
        for (final m in const [500, 200, 50]) { if (m > mark) _said.add('$next@$m'); } // don't go back to farther ones
        say(mark == 50 ? '${_cap(action)} now.' : 'In ${_distance(metresToTurn < mark * .8 ? metresToTurn : mark.toDouble())}, $action.');
        break;
      }
    }
  }

  void rerouting() => say('Finding a new route.');
  void arrived(String place) => say('You have arrived at $place.');

  Future<void> dispose() async { try { await _tts.stop(); } catch (_) {} }
}
