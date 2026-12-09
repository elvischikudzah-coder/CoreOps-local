// Native notifications (Windows toast / macOS Notification Center) for new Vantora notifications.
// The list is read through the signed-in page itself, so no extra login is needed.
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

class DesktopNotifications {
  static final _plugin = FlutterLocalNotificationsPlugin();
  static void Function(String? link)? onOpen;
  static bool _ready = false;

  static Future<void> init() async {
    try {
      _ready = await _plugin.initialize(
            settings: const InitializationSettings(
              macOS: DarwinInitializationSettings(requestAlertPermission: true, requestBadgePermission: true, requestSoundPermission: true),
              windows: WindowsInitializationSettings(appName: 'Vantora', appUserModelId: 'Vantora.Desktop.App', guid: '5b9c1d3e-7a42-4f6e-9c1b-2d8e4a6f0c37'),
            ),
            onDidReceiveNotificationResponse: (r) => onOpen?.call(r.payload),
          ) ??
          false;
    } catch (_) {
      _ready = false; // notifications are a convenience; the app works without them
    }
  }

  static Future<void> show(int id, String title, String body, String? link) async {
    if (!_ready) return;
    await _plugin.show(
      id: id,
      title: title,
      body: body,
      notificationDetails: const NotificationDetails(macOS: DarwinNotificationDetails(), windows: WindowsNotificationDetails()),
      payload: link,
    );
  }
}
