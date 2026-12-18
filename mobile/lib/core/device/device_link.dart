// Company phone management, with no screen in the app. IT adds a phone for an employee on the
// Vantora portal (IT Assets → Managed phones → Add phone). When that employee's app opens signed
// in, this asks Android's side of the app (co.vantora.app.mdm) to link the phone in the background.
// From then on Android checks in by itself (status, IT's commands, lost-phone location).
import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'package:vantora/core/api/api.dart';

class DeviceLink {
  static const _ch = MethodChannel('vantora/mdm');
  static bool _running = false;
  static AppLifecycleListener? _life;

  /// Called once at start-up: links now, after each sign-in, and whenever the app comes back.
  static void start() {
    if (!Platform.isAndroid) return;
    Session.i.addListener(() { if (Session.i.signedIn) unawaited(run()); });
    _life ??= AppLifecycleListener(onResume: () => unawaited(run()));
    unawaited(run());
  }

  static Future<void> run() async {
    if (_running || !Session.i.signedIn || Session.i.mustChangePassword) return;
    _running = true;
    try {
      final s = await _ch.invokeMethod<Map>('link', {'server': Session.i.server, 'session': Session.i.token});
      // Linked: Android asks (once) for what IT needs on a phone that isn't fully company-owned.
      if (s?['enrolled'] == true) await _ch.invokeMethod('askOnce');
    } catch (_) {
      // Quietly retried at the next start or resume.
    } finally {
      _running = false;
    }
  }
}
