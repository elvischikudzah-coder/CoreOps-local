// The Vantora server this app opens (remembered between runs).
import 'package:shared_preferences/shared_preferences.dart';

class Settings {
  static String? server;
  static late SharedPreferences _p;

  static Future<void> load() async {
    _p = await SharedPreferences.getInstance();
    server = _p.getString('server');
    // Vantora is https only now (also on this computer): older plain-http addresses are upgraded.
    if (server != null && server!.startsWith('http://')) await setServer(normalizeServer(server!));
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

/// Always https: "vantora.company.co.zw" → "https://vantora.company.co.zw"; "localhost:8080" and
/// "http://localhost:8080" → "https://localhost:8080".
String normalizeServer(String input) {
  var s = input.trim();
  while (s.endsWith('/')) {
    s = s.substring(0, s.length - 1);
  }
  if (s.isEmpty) return s;
  final scheme = RegExp(r'^https?://', caseSensitive: false).firstMatch(s);
  if (scheme != null) s = s.substring(scheme.end);
  return s.isEmpty ? s : 'https://$s';
}
