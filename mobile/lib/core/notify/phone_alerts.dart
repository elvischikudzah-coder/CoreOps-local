// Phone notifications: new Vantora notifications (e.g. "Your vehicle is ready for collection")
// appear in the phone's notification shade. The app checks every 20 seconds while it is open and
// every 15 minutes in the background (with the receipt sync). Each notification is shown once.
// A finished vehicle service also rings like a phone call (service_call.dart).
import 'dart:convert';

import 'package:flutter/foundation.dart';

import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/notify/service_call.dart';

class PhoneAlerts {
  static final _plugin = FlutterLocalNotificationsPlugin();
  static bool _ready = false;
  static const _seenKey = 'alerted_notifications';
  /// The link of a notification the person tapped in the shade; the app opens its page.
  static final ValueNotifier<String?> tapped = ValueNotifier(null);

  static Future<void> init({bool askPermission = false}) async {
    if (!_ready) {
      await _plugin.initialize(
        settings: const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
        onDidReceiveNotificationResponse: (r) { if (!ServiceCall.open(r)) tapped.value = r.payload; },
        onDidReceiveBackgroundNotificationResponse: onBackgroundNotificationAction,
      );
      _ready = true;
      // The app was started by tapping one of its notifications.
      final launch = await _plugin.getNotificationAppLaunchDetails();
      if ((launch?.didNotificationLaunchApp ?? false) && !ServiceCall.open(launch?.notificationResponse)) tapped.value = launch?.notificationResponse?.payload;
    }
    if (askPermission) {
      await _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.requestNotificationsPermission();
    }
  }

  /// Shows the unread notifications not shown before. The first time (fresh install or sign-in)
  /// existing ones are only remembered, so the phone isn't flooded with old news.
  static Future<void> showNew(List items) async {
    try {
      await init();
      final p = await SharedPreferences.getInstance();
      final raw = p.getString(_seenKey);
      final seen = raw == null ? null : (jsonDecode(raw) as List).cast<String>().toSet();
      final unread = items.whereType<Map>().where((n) => n['read_at'] == null && n['id'] != null).toList();
      if (seen != null) {
        for (final n in unread.where((n) => !seen.contains(n['id']))) {
          final ready = n['kind'] == 'vehicle.ready';
          final call = ServiceCall.shouldRing(n);
          await _plugin.show(
            id: (n['id'] as String).hashCode & 0x7fffffff,
            title: n['title'] as String?,
            body: n['body'] as String?,
            notificationDetails: NotificationDetails(android: AndroidNotificationDetails(
              ready ? 'vehicle' : 'general', ready ? 'Vehicle ready for collection' : 'Vantora notifications',
              channelDescription: ready ? 'When the garage has finished with your vehicle' : 'Approvals, reminders and updates',
              importance: ready ? Importance.high : Importance.defaultImportance,
              priority: ready ? Priority.high : Priority.defaultPriority,
              silent: call, // the call makes the sound
              styleInformation: BigTextStyleInformation(n['body'] as String? ?? ''),
            )),
            payload: n['link'] as String?,
          );
          if (call) await ServiceCall.ring(_plugin, n);
        }
      }
      final keep = {...?seen, ...items.whereType<Map>().map((n) => n['id']).whereType<String>()};
      await p.setString(_seenKey, jsonEncode(keep.toList().reversed.take(500).toList()));
    } catch (_) {
      // Notifications are a convenience; never break the app over them.
    }
  }

  /// Background check (WorkManager): signed in → fetch → show the new ones.
  static Future<void> backgroundCheck() async {
    try {
      await Session.i.load();
      if (!Session.i.signedIn) return;
      final items = (await Api.get('/api/notifications'))['items'] as List;
      await showNew(items);
    } catch (_) {}
  }
}
