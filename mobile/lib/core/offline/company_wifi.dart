// Company Wi-Fi on the phone: when the phone joins a Wi-Fi network (or the app opens on one), the
// network's name (SSID) is sent to Vantora. If the Company Admin registered it, Vantora does what
// they chose — e.g. requests today's lunch (once a day) — and the phone sends everything waiting.
// Android only gives the Wi-Fi name to apps with location permission; without it nothing happens.
import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/widgets.dart';
import 'package:geolocator/geolocator.dart';
import 'package:network_info_plus/network_info_plus.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/offline/offline_store.dart';

class CompanyWifi with WidgetsBindingObserver {
  CompanyWifi._();
  static final CompanyWifi i = CompanyWifi._();

  StreamSubscription? _sub;
  String _last = '';
  void Function(String message)? onDone;

  void start({required void Function(String message) onDone}) {
    this.onDone = onDone;
    if (_sub != null) return;
    WidgetsBinding.instance.addObserver(this);
    _sub = Connectivity().onConnectivityChanged.listen((r) {
      if (r.contains(ConnectivityResult.wifi)) {
        check();
      } else {
        _last = '';
      }
    });
    check();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) { if (state == AppLifecycleState.resumed) check(); }

  Future<void> check() async {
    if (Session.i.token == null) return;
    try {
      final p = await Geolocator.checkPermission();
      if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return;
      final ssid = ((await NetworkInfo().getWifiName()) ?? '').replaceAll('"', '').trim();
      if (ssid.isEmpty || ssid == '<unknown ssid>' || ssid == _last) return;
      _last = ssid;
      // Straight to the server (never queued: "I'm at the office" only means something now).
      final r = await Api.raw('POST', '${Session.i.server}/api/wifi/here', body: {'ssid': ssid}) as Map;
      if (r['company'] != true) return;
      if (r['sync'] == true) Outbox.i.flush();
      for (final m in (r['done'] as List?) ?? const []) { onDone?.call('$m'); }
    } catch (_) {
      _last = ''; // try again next time
    }
  }

  void stop() {
    _sub?.cancel();
    _sub = null;
    WidgetsBinding.instance.removeObserver(this);
  }
}
