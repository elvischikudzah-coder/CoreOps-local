// Talks to the CoreOps server with the app's session (Authorization: Bearer app_…).
// Every permission check happens on the server, exactly as for the web app.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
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

  String? server, token, company;
  Map<String, dynamic>? me; // /api/me: user, permissions, modules, nav
  bool onboarded = false;

  bool get signedIn => token != null && server != null;
  String get name => (me?['user']?['name'] ?? '') as String;
  bool can(String feature, [String action = 'view']) => ((me?['permissions']?[feature] as List?) ?? const []).contains(action);

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    server = p.getString('server');
    token = p.getString('token');
    company = p.getString('company');
    onboarded = p.getBool('onboarded') ?? false;
    final m = p.getString('me');
    if (m != null) me = jsonDecode(m) as Map<String, dynamic>;
  }

  Future<void> setOnboarded() async {
    onboarded = true;
    (await SharedPreferences.getInstance()).setBool('onboarded', true);
    notifyListeners();
  }

  /// Exchange a one-time code (QR or typed) for a session.
  Future<void> signIn(String serverUrl, String code) async {
    final s = serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
    final r = await Api.raw('POST', '$s/api/mobile/signin', body: {'code': code, 'device_name': '${Platform.operatingSystem} phone'});
    server = s;
    token = r['token'] as String;
    company = r['company'] as String?;
    final p = await SharedPreferences.getInstance();
    await p.setString('server', s);
    await p.setString('token', token!);
    await p.setString('company', company ?? '');
    await refreshMe();
    notifyListeners();
  }

  Future<void> refreshMe() async {
    me = await Api.get('/api/me');
    (await SharedPreferences.getInstance()).setString('me', jsonEncode(me));
    notifyListeners();
  }

  Future<void> signOut() async {
    try { await Api.post('/api/auth/logout', {}); } catch (_) {}
    token = null;
    me = null;
    final p = await SharedPreferences.getInstance();
    await p.remove('token');
    await p.remove('me');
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
  static Future<dynamic> upload(String path, List<File> files, {String field = 'file', Map<String, String> fields = const {}}) async {
    final req = http.MultipartRequest('POST', Uri.parse('${Session.i.server}$path'));
    req.fields.addAll(fields);
    if (Session.i.token != null) req.headers['Authorization'] = 'Bearer ${Session.i.token}';
    for (final f in files) {
      req.files.add(await http.MultipartFile.fromPath(field, f.path, filename: f.uri.pathSegments.last));
    }
    http.Response res;
    try {
      res = await http.Response.fromStream(await req.send().timeout(const Duration(seconds: 60)));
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
