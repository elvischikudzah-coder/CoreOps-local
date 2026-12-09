// The Vantora server this app opens (remembered between runs).
import 'package:shared_preferences/shared_preferences.dart';

class Settings {
  static String? server;
  static late SharedPreferences _p;

  static Future<void> load() async {
    _p = await SharedPreferences.getInstance();
    server = _p.getString('server');
  }

  static Future<void> setServer(String? s) async {
    server = s;
    if (s == null) {
      await _p.remove('server');
    } else {
      await _p.setString('server', s);
    }
  }

  /// Notifications already shown (so each one pops up only once).
  static Set<String> get seenNotifications => (_p.getStringList('seen_notifications') ?? const []).toSet();
  static Future<void> setSeenNotifications(Set<String> ids) => _p.setStringList('seen_notifications', ids.take(500).toList());

  static double get zoom => _p.getDouble('zoom') ?? 1.0;
  static Future<void> setZoom(double z) => _p.setDouble('zoom', z);
}

/// "coreops.company.co.zw" → "https://coreops.company.co.zw"; "localhost:8080" → "http://localhost:8080".
String normalizeServer(String input) {
  var s = input.trim();
  while (s.endsWith('/')) {
    s = s.substring(0, s.length - 1);
  }
  if (s.isEmpty) return s;
  if (!s.startsWith('http://') && !s.startsWith('https://')) {
    final local = s.startsWith('localhost') || s.startsWith('127.') || s.startsWith('192.168.') || s.startsWith('10.');
    s = '${local ? 'http' : 'https'}://$s';
  }
  return s;
}
