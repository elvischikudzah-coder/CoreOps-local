// Talks to the Vantora server with the app's session (Authorization: Bearer app_…).
// Every permission check happens on the server, exactly as for the web app.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'package:vantora/core/offline/offline_store.dart';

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

  /// Moves to a new Vantora address (for example, the PC's Wi-Fi address changed) and stays
  /// signed in: the new address must answer for this sign-in first.
  Future<void> changeServer(String input) async {
    final s = cleanServer(input);
    if (s.isEmpty) throw ApiError(400, 'Enter the Vantora address.');
    final me = await Api.raw('GET', '$s/api/me');
    server = s;
    if (me is Map) this.me = Map<String, dynamic>.from(me);
    final p = await SharedPreferences.getInstance();
    await p.setString('server', s);
    if (this.me != null) await p.setString('me', jsonEncode(this.me));
    Api.offline = false;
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
    // Nothing of this person's stays on the device.
    await ReadCache.clear();
    await Outbox.i.clear();
    notifyListeners();
  }
}

class Api {
  static Map<String, String> _headers() => {
        'Content-Type': 'application/json',
        'X-Vantora-Client': 'mobile',
        if (Session.i.token != null) 'Authorization': 'Bearer ${Session.i.token}',
      };

  /// Who the device cache belongs to (server + person), so people never see each other's data.
  static String get _scope => '${Session.i.server}|${Session.i.me?['user']?['id'] ?? ''}';

  /// True when the last read couldn't reach Vantora and the copy on the device was shown.
  static bool offline = false;

  /// Reads from Vantora and keeps a copy on the device; offline, the last copy is returned.
  static Future<dynamic> get(String path) async {
    try {
      final data = await raw('GET', '${Session.i.server}$path');
      ReadCache.put(_scope, path, data);
      offline = false;
      return data;
    } on ApiError catch (e) {
      if (e.status != 0) rethrow;
      offline = true;
      final cached = await ReadCache.get(_scope, path);
      if (cached == null) rethrow;
      return cached.$1;
    }
  }

  /// Fetches the main pages in the background (kept on the device for offline use). Pages the
  /// person isn't allowed to see are simply skipped.
  static Future<void> warm() async {
    const pages = ['/api/home', '/api/receipts', '/api/expenses', '/api/requests', '/api/options', '/api/notifications', '/api/meals/orders',
      '/api/my-vehicle', '/api/compliance/locations', '/api/compliance/template', '/api/requests/approvers', '/api/requests/to-approve'];
    for (final p in pages) {
      try { await get(p); } catch (_) {}
    }
  }

  static Future<dynamic> post(String path, Map<String, dynamic> body) => change('POST', path, body);
  static Future<dynamic> delete(String path) => change('DELETE', path, const {});

  /// A change (create, update, cancel…). Offline it waits on the device and is sent when Vantora
  /// is reachable again; the answer is then `{'queued': true, 'message': …}`. Sign-in and
  /// password changes always need the server.
  static Future<dynamic> change(String method, String path, Map<String, dynamic> body) async {
    final key = Outbox.newKey();
    try {
      return await raw(method, '${Session.i.server}$path', body: method == 'DELETE' ? null : body, key: key);
    } on ApiError catch (e) {
      if (e.status != 0 || path.startsWith('/api/auth/') || path.startsWith('/api/mobile/')) rethrow;
      await Outbox.i.add(OutboxItem(key: key, method: method, path: path, body: body, label: labelFor(path), created: DateTime.now()));
      return {'queued': true, 'message': 'Saved on this device. It will be sent when you’re back online.'};
    }
  }

  /// A short name for a waiting change ("Expense claim", "Food order"…).
  static String labelFor(String path) {
    if (path.startsWith('/api/expenses')) return path.endsWith('/submit') ? 'Submit claim' : path.endsWith('/withdraw') ? 'Withdraw claim' : 'Expense claim';
    if (path.startsWith('/api/requests')) return path.contains('decision') ? 'Approval' : path.endsWith('/cancel') ? 'Cancel request' : 'Request';
    if (path.startsWith('/api/meals')) return 'Food order';
    if (path.startsWith('/api/notifications')) return 'Mark notifications read';
    if (path.startsWith('/api/my-vehicle')) return path.contains('/fuel') ? 'Fuel fill-up' : 'Vehicle';
    return 'Change';
  }

  /// Sends one waiting change (with the key it was given when it was made).
  static Future<dynamic> sendQueued(OutboxItem item) async {
    try {
      if (item.files.isNotEmpty) {
        return await upload(item.path, const [], fields: item.body.map((k, v) => MapEntry(k, '$v')),
            extra: item.files.map((k, v) => MapEntry(k, File(v))), key: item.key);
      }
      return await raw(item.method, '${Session.i.server}${item.path}', body: item.method == 'DELETE' ? null : item.body, key: item.key);
    } on ApiError catch (e) {
      if (e.status == 0 || e.status == 409 || e.status == 429 || e.status >= 500) throw OfflineError();
      rethrow;
    }
  }

  static Future<dynamic> raw(String method, String url, {Map<String, dynamic>? body, String? key}) async {
    http.Response res;
    try {
      final req = http.Request(method, Uri.parse(url))..headers.addAll(_headers());
      if (key != null) req.headers['Idempotency-Key'] = key;
      if (body != null) req.body = jsonEncode(body);
      res = await http.Response.fromStream(await req.send().timeout(const Duration(seconds: 25)));
    } catch (_) {
      throw ApiError(0, _unreachable(url));
    }
    return _decode(res);
  }

  /// "localhost" on a phone is the phone itself, not the computer running Vantora.
  static String _unreachable(String url) {
    final host = Uri.tryParse(url)?.host ?? '';
    if (host == 'localhost' || host.startsWith('127.')) {
      return "Vantora can't be reached at $host. On a phone, \"$host\" is the phone itself: enter your computer's address instead, such as http://192.168.1.20:8080.";
    }
    return "You're offline or Vantora can't be reached.";
  }

  /// Uploads files (multipart), e.g. receipt photos.
  /// An upload that, offline, waits on the phone (with copies of its files) and is sent later.
  /// The answer is then `{'queued': true, 'message': …}`.
  static Future<dynamic> uploadOrQueue(String path, {Map<String, String> fields = const {}, required Map<String, File> files}) async {
    final key = Outbox.newKey();
    try {
      return await upload(path, const [], fields: fields, extra: files, key: key);
    } on ApiError catch (e) {
      if (e.status != 0) rethrow;
      final kept = await Outbox.keepFiles(key, files);
      await Outbox.i.add(OutboxItem(key: key, method: 'POST', path: path, body: Map<String, dynamic>.from(fields), files: kept, label: labelFor(path), created: DateTime.now()));
      return {'queued': true, 'message': 'Saved on this device. It will be sent when you’re back online.'};
    }
  }

  static Future<dynamic> upload(String path, List<File> files, {String field = 'file', Map<String, String> fields = const {}, Map<String, File> extra = const {}, String? key}) async {
    final req = http.MultipartRequest('POST', Uri.parse('${Session.i.server}$path'));
    if (key != null) req.headers['Idempotency-Key'] = key;
    req.fields.addAll(fields);
    req.headers['X-Vantora-Client'] = 'mobile'; // the server marks receipts as uploaded from the app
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
      throw ApiError(0, _unreachable(req.url.toString()));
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
