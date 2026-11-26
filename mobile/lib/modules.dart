// Modules: what each person can use, straight from the server (/api/me → nav). When a Company
// Admin turns a module on or off, or changes someone's groups, the app follows on the next
// refresh — nothing is hard-coded per person. Each person can also pin modules to Home and hide
// ones they don't use (kept on this phone).
//
// A module with a native screen opens it; every other module opens the same page of the web
// app inside CoreOps (same sign-in), so the whole of CoreOps is available on the phone.
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'glass.dart';
import 'screens/expenses.dart';
import 'screens/food.dart';
import 'screens/map.dart';
import 'screens/receipts_list.dart';
import 'screens/requests.dart';
import 'theme.dart';
import 'web_module.dart';

class Module {
  final String key, label, icon, path, portal, portalName, group;
  final List<(String, String)> pages; // sub-pages (label, path)
  const Module({required this.key, required this.label, required this.icon, required this.path, required this.portal, required this.portalName, required this.group, this.pages = const []});
  IconData get iconData => moduleIcon(icon);
  bool get native => _native.containsKey(key);
  Widget open() => _native[key]?.call(this) ?? WebModule(title: label, path: path);
}

/// Modules with a native screen in the app.
final Map<String, Widget Function(Module)> _native = {
  'expenses': (_) => const ExpensesScreen(),
  'receipts': (_) => const ReceiptsTab(),
  'requests': (_) => const RequestsScreen(kind: 'general'),
  'petty': (_) => const RequestsScreen(kind: 'petty_cash'),
  'meals': (_) => const FoodTab(),
  'compliance': (_) => const MapTab(),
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

/// Desk work that stays on CoreOps on the web (set-up, configuration, exports): not useful on a
/// phone, so the app doesn't show it. "Receipt scanner" is covered by the app's own Receipts.
const webOnly = {
  'employee/ocr',
  'admin/access', 'admin/modules', 'admin/policies', 'admin/audit', 'admin/settings',
  'kitchen/ksheets', 'kitchen/ksettings',
  'finance/reports', 'finance/stats',
};

class Modules extends ChangeNotifier {
  Modules._();
  static final Modules i = Modules._();

  List<String> pinned = [], hidden = [];

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    pinned = p.getStringList('pinned_modules') ?? [];
    hidden = p.getStringList('hidden_modules') ?? [];
    notifyListeners();
  }

  Future<void> _save() async {
    final p = await SharedPreferences.getInstance();
    await p.setStringList('pinned_modules', pinned);
    await p.setStringList('hidden_modules', hidden);
    notifyListeners();
  }

  Future<void> togglePin(String id) async { pinned.contains(id) ? pinned.remove(id) : pinned.add(id); await _save(); }
  Future<void> toggleHidden(String id) async { hidden.contains(id) ? hidden.remove(id) : hidden.add(id); pinned.remove(id); await _save(); }

  /// Everything this person may use, by portal (from the server).
  List<Module> all() {
    final nav = (Session.i.me?['nav'] as List?) ?? const [];
    final out = <Module>[];
    for (final p in nav) {
      final portal = p as Map;
      for (final it in (portal['items'] as List? ?? const [])) {
        final m = it as Map;
        final key = m['key'] as String;
        if (key == 'home' || key == 'profile') continue; // Home and Profile are tabs of their own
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

  String id(Module m) => '${m.portal}/${m.key}';
  List<Module> visible() => all().where((m) => !hidden.contains(id(m))).toList();

  /// Home's quick actions: pinned modules first, then the person's main ones.
  List<Module> quick() {
    final v = visible();
    final pins = [for (final pid in pinned) ...v.where((m) => id(m) == pid)];
    final rest = v.where((m) => !pins.contains(m) && m.portal == 'employee');
    return [...pins, ...rest, ...v.where((m) => !pins.contains(m) && m.portal != 'employee')].take(8).toList();
  }
}

/// The "Apps" tab: every module, grouped by area; long-press or Edit to pin / hide.
class AppsTab extends StatefulWidget {
  const AppsTab({super.key});
  @override
  State<AppsTab> createState() => _AppsTabState();
}

class _AppsTabState extends State<AppsTab> {
  bool editing = false;
  String q = '';

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return AnimatedBuilder(
      animation: Listenable.merge([Modules.i, Session.i]),
      builder: (context, _) {
        final all = Modules.i.all().where((m) => q.isEmpty || m.label.toLowerCase().contains(q.toLowerCase())).toList();
        final portals = <String, List<Module>>{};
        for (final m in all) {
          portals.putIfAbsent(m.portalName, () => []).add(m);
        }
        return GlassPage(
          title: 'Modules',
          trailing: RoundButton(icon: editing ? Icons.check : Icons.tune, tooltip: editing ? 'Done' : 'Edit', onTap: () => setState(() => editing = !editing)),
          onRefresh: () => Session.i.refreshMe(),
          children: [
            TextField(onChanged: (v) => setState(() => q = v), decoration: const InputDecoration(hintText: 'Search modules', prefixIcon: Icon(Icons.search))),
            if (editing) Padding(padding: const EdgeInsets.only(top: 12), child: Text('Pin modules to Home, or hide ones you don’t use. What you can use is set by your Company Admin.',
                style: TextStyle(color: c.ink2, fontSize: 12.5))),
            if (all.isEmpty) const Padding(padding: EdgeInsets.only(top: 20), child: EmptyNote('No modules match.')),
            for (final e in portals.entries) ...[
              SectionTitle(e.key),
              Glass(
                padding: const EdgeInsets.fromLTRB(10, 14, 10, 8),
                child: Wrap(spacing: 4, runSpacing: 12, children: [
                  for (final m in e.value) _ModuleTile(m: m, editing: editing),
                ]),
              ),
            ],
          ],
        );
      },
    );
  }
}

class _ModuleTile extends StatelessWidget {
  final Module m;
  final bool editing;
  const _ModuleTile({required this.m, required this.editing});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final id = Modules.i.id(m);
    final hidden = Modules.i.hidden.contains(id), pinned = Modules.i.pinned.contains(id);
    return SizedBox(
      width: 80,
      child: Opacity(
        opacity: hidden ? .4 : 1,
        child: Column(children: [
          Stack(clipBehavior: Clip.none, children: [
            RoundButton(icon: m.iconData, size: 58, onTap: editing ? () => _menu(context) : () => openModule(context, m)),
            if (editing || pinned) Positioned(right: -4, top: -4, child: Container(
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(color: pinned ? c.primary : Colors.white, shape: BoxShape.circle, border: Border.all(color: Colors.white)),
              child: Icon(editing ? (hidden ? Icons.visibility_off : pinned ? Icons.push_pin : Icons.more_horiz) : Icons.push_pin, size: 12, color: pinned ? Colors.white : c.ink2),
            )),
          ]),
          const SizedBox(height: 7),
          Text(m.label, textAlign: TextAlign.center, maxLines: 2, style: TextStyle(fontSize: 12, color: c.inkBody, height: 1.2)),
        ]),
      ),
    );
  }

  void _menu(BuildContext context) {
    final id = Modules.i.id(m);
    showModalBottomSheet(context: context, builder: (ctx) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
      ListTile(leading: Icon(m.iconData), title: Text(m.label), subtitle: Text(m.portalName)),
      ListTile(leading: const Icon(Icons.push_pin_outlined), title: Text(Modules.i.pinned.contains(id) ? 'Unpin from Home' : 'Pin to Home'),
          onTap: () { Modules.i.togglePin(id); Navigator.pop(ctx); }),
      ListTile(leading: const Icon(Icons.visibility_off_outlined), title: Text(Modules.i.hidden.contains(id) ? 'Show again' : 'Hide from my Home'),
          onTap: () { Modules.i.toggleHidden(id); Navigator.pop(ctx); }),
      const SizedBox(height: 8),
    ])));
  }
}

void openModule(BuildContext context, Module m) => Navigator.push(context, MaterialPageRoute(builder: (_) => m.open()));
