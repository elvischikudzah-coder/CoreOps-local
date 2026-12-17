// Modules: what each person can use, straight from the server (/api/me → nav). When a Company
// Admin turns a module on or off, or changes someone's groups, the app follows on the next
// refresh — nothing is hard-coded per person. Each person can also pin modules to Home and hide
// ones they don't use (kept on this phone).
//
// A module with a native screen opens it; every other module opens the same page of the web
// app inside Vantora (same sign-in), so the whole of Vantora is available on the phone.
import 'package:flutter/material.dart';

import 'package:vantora/core/ui/glass.dart';

import 'package:vantora/features/expenses/view/expenses_screen.dart';
import 'package:vantora/features/food/view/food_screen.dart';
import 'package:vantora/features/map/view/map_screen.dart';
import 'package:vantora/features/receipts/view/receipts_screen.dart';
import 'package:vantora/features/requests/view/requests_screen.dart';
import 'package:vantora/features/vehicle/view/vehicle_screen.dart';
import 'package:vantora/features/modules/native/records.dart';
import 'package:vantora/features/modules/native/specs.dart';
import 'package:vantora/features/modules/view/desktop_only.dart';

class Module {
  final String key, label, icon, path, portal, portalName, group;
  final List<(String, String)> pages; // sub-pages (label, path)
  const Module({required this.key, required this.label, required this.icon, required this.path, required this.portal, required this.portalName, required this.group, this.pages = const []});
  IconData get iconData => moduleIcon(icon);
  String get id => '$portal/$key';
  /// Short name for the tab bar.
  String get short => label.length <= 10 ? label : label.split(' ').first;
  bool get native => _native.containsKey(key) || nativeSpecs.containsKey(id);
  /// Every module opens a native screen in the app's design (no web pages on the phone).
  Widget open() {
    if (portal == 'employee' && _native.containsKey(key)) return _native[key]!(this);
    final spec = nativeSpecs[id];
    if (spec != null) return NativeModuleScreen(title: spec.$1, pages: spec.$2);
    return _native[key]?.call(this) ?? DesktopOnly(title: label);
  }
}

/// Modules with a native screen in the app.
final Map<String, Widget Function(Module)> _native = {
  'expenses': (_) => const ExpensesScreen(),
  'receipts': (_) => const ReceiptsTab(),
  'requests': (_) => const RequestsScreen(kind: 'general'),
  'petty': (_) => const RequestsScreen(kind: 'petty_cash'),
  'meals': (_) => const FoodTab(),
  'compliance': (_) => const MapTab(),
  'myvehicle': (_) => const VehicleScreen(),
};

IconData moduleIcon(String lucide) => switch (lucide) {
      'house' => Icons.home_outlined,
      'receipt' => Icons.receipt_long_outlined,
      'scan-line' => Icons.document_scanner_outlined,
      'scan-text' => Icons.text_snippet_outlined,
      'file-text' => Icons.description_outlined,
      'file-check' => Icons.fact_check_outlined,
      'file-bar-chart' => Icons.summarize_outlined,
      'chart-line' => Icons.show_chart,
      'wallet' => Icons.account_balance_wallet_outlined,
      'utensils' => Icons.restaurant_outlined,
      'chef-hat' => Icons.soup_kitchen_outlined,
      'calendar' => Icons.calendar_month_outlined,
      'laptop' => Icons.laptop_outlined,
      'monitor-smartphone' => Icons.devices_outlined,
      'car-front' || 'car' => Icons.directions_car_outlined,
      'map-pin' => Icons.place_outlined,
      'settings' => Icons.settings_outlined,
      'layout-dashboard' => Icons.dashboard_outlined,
      'triangle-alert' => Icons.warning_amber_outlined,
      'banknote' => Icons.payments_outlined,
      'users' => Icons.group_outlined,
      'building-2' => Icons.apartment_outlined,
      'shield-check' => Icons.verified_user_outlined,
      'scale' => Icons.gavel_outlined,
      'blocks' => Icons.widgets_outlined,
      'puzzle' => Icons.extension_outlined,
      'history' => Icons.history,
      'wrench' => Icons.build_outlined,
      _ => Icons.apps_outlined,
    };

/// Desk work that stays on Vantora on the web (set-up, configuration, exports): not useful on a
/// phone, so the app doesn't show it (nor anything of the Company Admin portal, see modulesFrom). "Receipt scanner" is covered by the app's own Receipts.
const webOnly = {
  'employee/ocr',
  'employee/fleet', 'employee/monitor', // fleet management; drivers keep My Vehicle
  'kitchen/ksheets', 'kitchen/ksettings',
  'finance/reports', 'finance/stats',
};

/// Everything this person may use, by portal (from /api/me → nav). Home and Profile aren't
/// modules: Home is the first tab and Profile opens from the avatar.
List<Module> modulesFrom(Map<String, dynamic>? me) {
  final nav = (me?['nav'] as List?) ?? const [];
  final out = <Module>[];
  for (final p in nav) {
    final portal = p as Map;
    if (portal['key'] == 'admin') continue;
    for (final it in (portal['items'] as List? ?? const [])) {
      final m = it as Map;
      final key = m['key'] as String;
      if (key == 'home' || key == 'profile') continue;
      if (webOnly.contains('${portal['key']}/$key')) continue;
      out.add(Module(
        key: key, label: m['label'] as String, icon: m['icon'] as String, path: m['path'] as String,
        portal: portal['key'] as String, portalName: portal['name'] as String, group: m['group'] as String? ?? '',
        pages: [for (final c in (m['children'] as List? ?? const [])) ((c as Map)['label'] as String, c['path'] as String)],
      ));
    }
  }
  return out;
}

void openModule(BuildContext context, Module m) => Navigator.push(context, MaterialPageRoute(builder: (_) => asPage(m.open())));
