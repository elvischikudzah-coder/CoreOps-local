// The service call: when the garage has finished with your vehicle, the phone rings like an
// incoming call. Answering it reads the message out loud; declining (or not answering for 45
// seconds) leaves the ordinary notification. The ringing itself is a call-type notification, so
// it also rings, and lights up the screen, when the phone is locked.
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_tts/flutter_tts.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/theme.dart';

/// "Decline" on the notification: the plugin removes it, nothing else to do.
@pragma('vm:entry-point')
void onBackgroundNotificationAction(NotificationResponse _) {}

class ServiceCall {
  final int id;
  final String title, body;
  final String? link;
  final bool answered;
  const ServiceCall({required this.id, required this.title, required this.body, this.link, this.answered = false});

  static const ringFor = Duration(seconds: 45);
  static const _prefix = 'call:';
  static const _window = MethodChannel('vantora/call');

  /// The call on the screen now, if any.
  static final ValueNotifier<ServiceCall?> current = ValueNotifier(null);

  /// Only the driver's own vehicle rings, and only while it is news.
  static bool shouldRing(Map n) {
    if (n['kind'] != 'vehicle.ready' || !(n['link'] as String? ?? '').startsWith('/my-vehicle')) return false;
    final at = DateTime.tryParse(n['created_at'] as String? ?? '');
    return at != null && DateTime.now().toUtc().difference(at.toUtc()) < const Duration(hours: 2);
  }

  static int _callId(String notification) => 'call:$notification'.hashCode & 0x7fffffff;

  static Future<void> ring(FlutterLocalNotificationsPlugin plugin, Map n) async {
    final id = _callId(n['id'] as String);
    final title = n['title'] as String? ?? 'Your vehicle is ready', body = n['body'] as String? ?? '';
    final payload = _prefix + jsonEncode({'id': id, 'title': title, 'body': body, 'link': n['link']});
    await plugin.show(
      id: id,
      title: 'Vantora is calling',
      body: title,
      payload: payload,
      notificationDetails: NotificationDetails(android: AndroidNotificationDetails(
        'service-call', 'Vehicle service calls',
        channelDescription: 'Rings like a call when the garage has finished with your vehicle',
        importance: Importance.max, priority: Priority.max,
        category: AndroidNotificationCategory.call,
        visibility: NotificationVisibility.public,
        fullScreenIntent: true, ongoing: true, autoCancel: false,
        timeoutAfter: ringFor.inMilliseconds,
        sound: const UriAndroidNotificationSound('content://settings/system/ringtone'),
        audioAttributesUsage: AudioAttributesUsage.notificationRingtone,
        vibrationPattern: Int64List.fromList(const [0, 900, 700, 900, 700]),
        additionalFlags: Int32List.fromList(const [4]), // FLAG_INSISTENT: keeps ringing
        actions: const [
          AndroidNotificationAction('decline', 'Decline', titleColor: Color(0xFFDC2626), cancelNotification: true),
          AndroidNotificationAction('answer', 'Answer', titleColor: Color(0xFF16A34A), showsUserInterface: true, cancelNotification: true),
        ],
      )),
    );
    // Already looking at the app: the call fills the screen instead of only a banner.
    if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
      current.value = ServiceCall(id: id, title: title, body: body, link: n['link'] as String?);
    }
  }

  /// Opens the call screen when the notification was a call; false for other notifications.
  static bool open(NotificationResponse? r) {
    final p = r?.payload;
    if (p == null || !p.startsWith(_prefix)) return false;
    final m = jsonDecode(p.substring(_prefix.length)) as Map;
    current.value = ServiceCall(id: m['id'] as int, title: m['title'] as String, body: m['body'] as String,
        link: m['link'] as String?, answered: r?.actionId == 'answer');
    return true;
  }

  static Future<void> stopRinging(int id) async {
    try { await FlutterLocalNotificationsPlugin().cancel(id: id); } catch (_) {}
  }

  /// Takes the call screen away and puts the app back behind the phone's lock.
  static Future<void> end() async {
    final c = current.value;
    current.value = null;
    if (c != null) await stopRinging(c.id);
    try { await _window.invokeMethod('ended'); } catch (_) {}
  }
}

/// Covers the whole app, its fingerprint lock included, while there is a call.
class ServiceCallLayer extends StatelessWidget {
  final Widget child;
  final void Function(String link) onOpen;
  const ServiceCallLayer({super.key, required this.child, required this.onOpen});

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<ServiceCall?>(
      valueListenable: ServiceCall.current,
      builder: (context, call, _) => PopScope(
            canPop: call == null,
            child: Stack(fit: StackFit.expand, children: [
              child,
              if (call != null) _CallScreen(key: ValueKey('${call.id}-${call.answered}'), call: call, onOpen: onOpen),
            ]),
          ));
}

class _CallScreen extends StatefulWidget {
  final ServiceCall call;
  final void Function(String link) onOpen;
  const _CallScreen({super.key, required this.call, required this.onOpen});
  @override
  State<_CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends State<_CallScreen> {
  final _tts = FlutterTts();
  late bool answered = widget.call.answered;

  @override
  void initState() {
    super.initState();
    if (answered) {
      _answer();
    } else {
      // Nobody picked up: the notification has stopped ringing, so the screen goes too.
      Future.delayed(ServiceCall.ringFor, () { if (mounted && !answered) ServiceCall.end(); });
    }
  }

  @override
  void dispose() {
    _tts.stop();
    super.dispose();
  }

  Future<void> _answer() async {
    if (!answered) setState(() => answered = true);
    await ServiceCall.stopRinging(widget.call.id);
    await _speak();
  }

  Future<void> _speak() async {
    final first = Session.i.name.split(' ').first;
    // Number plates are spelled out: "ABZ 4412" → "A B Z 4412".
    final text = '${widget.call.title}. ${widget.call.body}'
        .replaceAllMapped(RegExp(r'\b[A-Z]{2,3}(?=[ -]?\d)'), (m) => m[0]!.split('').join(' '));
    try {
      await _tts.setLanguage('en-GB');
      await _tts.setSpeechRate(.45);
      await _tts.speak('Hello${first.isEmpty ? '' : ' $first'}. This is Vantora. $text');
    } catch (_) {} // no voice on this phone: the message is on the screen
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.call;
    return Material(
      color: Colors.black,
      child: DecoratedBox(
        decoration: const BoxDecoration(gradient: kHero),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 48, 28, 36),
            child: Column(children: [
              Text(answered ? 'Vantora' : 'Vantora is calling', style: const TextStyle(color: Color(0xFFC4C4C4), fontSize: 15)),
              const SizedBox(height: 28),
              Container(
                width: 104, height: 104,
                decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle),
                child: const Icon(Icons.directions_car_rounded, size: 50, color: Color(0xFF111111)),
              ),
              const SizedBox(height: 28),
              Expanded(
                child: SingleChildScrollView(
                  child: Column(children: [
                    Text(c.title, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 24, height: 1.25, fontWeight: FontWeight.w700)),
                    if (answered) ...[
                      const SizedBox(height: 14),
                      Text(c.body, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFFDADADA), fontSize: 16, height: 1.45)),
                      const SizedBox(height: 22),
                      Wrap(alignment: WrapAlignment.center, spacing: 10, runSpacing: 10, children: [
                        _pill(Icons.replay_rounded, 'Hear it again', () async { await _tts.stop(); await _speak(); }),
                        if (c.link != null) _pill(Icons.directions_car_outlined, 'Open my vehicle', () { ServiceCall.end(); widget.onOpen(c.link!); }),
                      ]),
                    ],
                  ]),
                ),
              ),
              const SizedBox(height: 20),
              Row(mainAxisAlignment: answered ? MainAxisAlignment.center : MainAxisAlignment.spaceAround, children: [
                _round(Icons.call_end_rounded, answered ? 'End' : 'Decline', const Color(0xFFDC2626), ServiceCall.end),
                if (!answered) _round(Icons.call_rounded, 'Answer', const Color(0xFF15803D), _answer),
              ]),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _pill(IconData icon, String label, VoidCallback onTap) => TextButton.icon(
      onPressed: onTap,
      icon: Icon(icon, size: 18),
      label: Text(label),
      style: TextButton.styleFrom(foregroundColor: Colors.white, backgroundColor: const Color(0x29FFFFFF),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12), shape: const StadiumBorder()));

  Widget _round(IconData icon, String label, Color color, VoidCallback onTap) => Semantics(
      button: true,
      label: label,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Material(
          color: color,
          shape: const CircleBorder(),
          child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: SizedBox(width: 72, height: 72, child: Icon(icon, color: Colors.white, size: 32))),
        ),
        const SizedBox(height: 10),
        ExcludeSemantics(child: Text(label, style: const TextStyle(color: Colors.white, fontSize: 14))),
      ]));
}
