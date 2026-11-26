// Talks to the CoreOps server with the app's session (Authorization: Bearer app_…).
// Every permission check happens on the server, exactly as for the web app.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class ApiError implements Exception {
  final int status;
  final String message;
  ApiError(this.status, this.message);
  bool get offline => status == 0;
  @override
  String toString() => message;
}

class Session extends ChangeNotifier {
  Session._();
  static final Session i = Session._();

  String? server, token, company, lastEmail;
  Map<String, dynamic>? me; // /api/me: user, permissions, modules, nav
  bool onboarded = false;
  /// Unlock with fingerprint / face when the app opens (on by default where the phone supports it).
  bool biometric = true;
  /// The server asked for a new password (first sign-in with a temporary one).
  bool mustChangePassword = false;
  // The sign-in token lives in the phone's secure storage (Android Keystore / iOS Keychain).
  static const _secure = FlutterSecureStorage();

  bool get signedIn => token != null && server != null;
  String get name => (me?['user']?['name'] ?? '') as String;
  bool can(String feature, [String action = 'view']) => ((me?['permissions']?[feature] as List?) ?? const []).contains(action);

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    server = p.getString('server');
    company = p.getString('company');
    lastEmail = p.getString('last_email');
    onboarded = p.getBool('onboarded') ?? false;
    biometric = p.getBool('biometric') ?? true;
    try { token = await _secure.read(key: 'token'); } catch (_) {}
    // Older versions kept the token in plain settings: move it to secure storage.
    final old = p.getString('token');
    if (old != null) { token ??= old; await _secure.write(key: 'token', value: token); await p.remove('token'); }
    final m = p.getString('me');
    if (m != null) me = jsonDecode(m) as Map<String, dynamic>;
  }

  Future<void> setOnboarded() async {
    onboarded = true;
    (await SharedPreferences.getInstance()).setBool('onboarded', true);
    notifyListeners();
  }

  static String cleanServer(String input) {
    var s = input.trim().replaceAll(RegExp(r'/+$'), '');
    if (s.isNotEmpty && !s.startsWith('http')) s = '${RegExp(r'^(localhost|127\.|10\.|192\.168\.)').hasMatch(s) ? 'http' : 'https'}://$s';
    return s;
  }

  /// Sign in with company email and password (same rules as the web).
  Future<void> signInWithPassword(String serverUrl, String email, String password) async {
    final s = cleanServer(serverUrl);
    final r = await Api.raw('POST', '$s/api/mobile/login', body: {'email': email.trim(), 'password': password, 'device_name': '${Platform.operatingSystem} phone'});
    lastEmail = email.trim();
    (await SharedPreferences.getInstance()).setString('last_email', lastEmail!);
    await _start(s, r as Map);
  }

  /// Exchange a one-time code (QR or typed) for a session.
  Future<void> signIn(String serverUrl, String code) async {
    final s = cleanServer(serverUrl);
    final r = await Api.raw('POST', '$s/api/mobile/signin', body: {'code': code, 'device_name': '${Platform.operatingSystem} phone'});
    await _start(s, r as Map);
  }

  Future<void> _start(String s, Map r) async {
    server = s;
    token = r['token'] as String;
    company = r['company'] as String?;
    mustChangePassword = r['must_change_password'] == true;
    final p = await SharedPreferences.getInstance();
    await p.setString('server', s);
    await p.setString('company', company ?? '');
    await _secure.write(key: 'token', value: token);
    await refreshMe();
    notifyListeners();
  }

  Future<void> changePassword(String current, String next) async {
    await Api.post('/api/auth/change-password', {'current_password': current, 'new_password': next});
    mustChangePassword = false;
    await refreshMe();
    notifyListeners();
  }

  Future<void> setBiometric(bool on) async {
    biometric = on;
    (await SharedPreferences.getInstance()).setBool('biometric', on);
    notifyListeners();
  }

  Future<void> refreshMe() async {
    me = await Api.get('/api/me');
    if (me?['user']?['must_change_password'] == true) mustChangePassword = true;
    (await SharedPreferences.getInstance()).setString('me', jsonEncode(me));
    notifyListeners();
  }

  Future<void> signOut() async {
    try { await Api.post('/api/mobile/logout', {}); } catch (_) {}
    token = null;
    me = null;
    mustChangePassword = false;
    final p = await SharedPreferences.getInstance();
    await p.remove('me');
    try { await _secure.delete(key: 'token'); } catch (_) {}
    notifyListeners();
  }
}

class Api {
  static Map<String, String> _headers() => {
        'Content-Type': 'application/json',
        if (Session.i.token != null) 'Authorization': 'Bearer ${Session.i.token}',
      };

  static Future<dynamic> get(String path) => raw('GET', '${Session.i.server}$path');
  static Future<dynamic> post(String path, Map<String, dynamic> body) => raw('POST', '${Session.i.server}$path', body: body);
  static Future<dynamic> delete(String path) => raw('DELETE', '${Session.i.server}$path');

  static Future<dynamic> raw(String method, String url, {Map<String, dynamic>? body}) async {
    http.Response res;
    try {
      final req = http.Request(method, Uri.parse(url))..headers.addAll(_headers());
      if (body != null) req.body = jsonEncode(body);
      res = await http.Response.fromStream(await req.send().timeout(const Duration(seconds: 25)));
    } catch (_) {
      throw ApiError(0, "You're offline or CoreOps can't be reached.");
    }
    return _decode(res);
  }

  /// Uploads files (multipart), e.g. receipt photos.
  static Future<dynamic> upload(String path, List<File> files, {String field = 'file', Map<String, String> fields = const {}, Map<String, File> extra = const {}}) async {
    final req = http.MultipartRequest('POST', Uri.parse('${Session.i.server}$path'));
    req.fields.addAll(fields);
    if (Session.i.token != null) req.headers['Authorization'] = 'Bearer ${Session.i.token}';
    for (final f in files) {
      req.files.add(await http.MultipartFile.fromPath(field, f.path, filename: f.uri.pathSegments.last));
    }
    for (final e in extra.entries) {
      req.files.add(await http.MultipartFile.fromPath(e.key, e.value.path, filename: e.value.uri.pathSegments.last));
    }
    http.Response res;
    try {
      res = await http.Response.fromStream(await req.send().timeout(const Duration(seconds: 120)));
    } catch (_) {
      throw ApiError(0, "You're offline or CoreOps can't be reached.");
    }
    return _decode(res);
  }

  static dynamic _decode(http.Response res) {
    dynamic data;
    try { data = res.body.isEmpty ? null : jsonDecode(res.body); } catch (_) {}
    if (res.statusCode >= 400) {
      if (res.statusCode == 401 && Session.i.token != null) {
        // Session ended (signed out from the web, or expired).
        Session.i.signOut();
      }
      throw ApiError(res.statusCode, (data is Map ? data['message'] : null) as String? ?? 'Request failed (${res.statusCode}).');
    }
    return data;
  }
}
