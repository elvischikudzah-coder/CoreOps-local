// The app shell: a floating glass tab bar with Home, the modules used most, Activity and Menu in
// the middle. Menu opens a panel that rises from the bar, with everything the person can start and every module they can
// open. Profile and settings open from the panel's top or the avatar at the top of Home.
import 'dart:async';
import 'dart:io';
import 'dart:ui';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:image_picker/image_picker.dart';

import 'package:vantora/core/offline/storage.dart';
import 'package:vantora/core/offline/company_wifi.dart';
import 'package:vantora/features/auth/view/choose_department.dart';
import 'package:vantora/features/home/view/open_link.dart';
import 'package:vantora/core/notify/phone_alerts.dart';
import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/sync/view/sync_banner.dart';
import 'package:vantora/features/food/view/food_screen.dart';
import 'package:vantora/features/home/bloc/home_cubit.dart';
import 'package:vantora/features/modules/bloc/modules_cubit.dart';
import 'package:vantora/features/modules/data/modules.dart';
import 'package:vantora/features/map/view/map_screen.dart';
import 'package:vantora/features/profile/view/profile_screen.dart';
import 'package:vantora/features/receipts/bloc/receipts_cubit.dart';
import 'package:vantora/features/receipts/view/receipts_screen.dart';
import 'package:vantora/features/receipts/view/scan_page.dart';
import 'package:vantora/features/requests/view/requests_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  /// 'home', 'activity' or a module id.
  String tab = 'home';
  /// Tabs opened so far (built lazily, then kept alive).
  final Set<String> opened = {'home'};

  @override
  void initState() {
    super.initState();
    context.read<HomeCubit>().load();
    // Signed in on this device: bring in receipts sent from other phones and the web.
    context.read<ReceiptsCubit>().sync();
    // Main pages fetched once, so they open offline even if not visited yet.
    Api.warm();
    // On a company Wi-Fi network: Vantora may request lunch etc. (set by the Company Admin).
    CompanyWifi.i.start(onDone: (m) { if (mounted) toast(context, m, tone: ToastTone.success, title: 'Company Wi-Fi'); });
    // A notification tapped in the phone's shade opens its page (also when it started the app).
    PhoneAlerts.tapped.addListener(_openTapped);
    WidgetsBinding.instance.addPostFrameCallback((_) => _openTapped());
  }

  void _openTapped() {
    final link = PhoneAlerts.tapped.value;
    if (link == null || !mounted) return;
    PhoneAlerts.tapped.value = null;
    openLink(context, link);
  }

  @override
  void dispose() {
    PhoneAlerts.tapped.removeListener(_openTapped);
    super.dispose();
  }

  void go(String id) {
    setState(() { tab = id; opened.add(id); });
    if (id == 'activity') context.read<HomeCubit>().loadNotifications();
  }

  /// The menu grows out of the floating bar: it rises from the Menu button and sits just above the bar.
  void _openMenu(List<Module> tabs) => showGeneralDialog<void>(
        context: context,
        barrierDismissible: true,
        barrierLabel: 'Close the menu',
        barrierColor: Colors.black.withValues(alpha: .45),
        transitionDuration: const Duration(milliseconds: 260),
        pageBuilder: (_, _, _) => _MenuPanel(shell: context, tab: tab, modules: tabs, onTab: go),
        transitionBuilder: (_, anim, _, child) {
          final a = CurvedAnimation(parent: anim, curve: Curves.easeOutCubic, reverseCurve: Curves.easeInCubic);
          return FadeTransition(
            opacity: a,
            child: SlideTransition(
              position: Tween(begin: const Offset(0, .12), end: Offset.zero).animate(a),
              child: ScaleTransition(scale: Tween(begin: .8, end: 1.0).animate(a), alignment: const Alignment(0, .9), child: child),
            ),
          );
        },
      );

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<ModulesCubit, ModulesState>(builder: (context, ms) {
      // Employee number, job title and department are required before anything else.
      if (((Session.i.me?['needs_details'] as List?) ?? const []).isNotEmpty) return const CompleteDetailsScreen();
      final tabs = ms.tabs;
      final ids = ['home', ...tabs.map((m) => m.id), 'activity'];
      if (!ids.contains(tab)) tab = 'home';
      Widget page(String id) {
        if (!opened.contains(id)) return const SizedBox.shrink();
        if (id == 'home') return HomeTab(onTab: go);
        if (id == 'activity') return const ActivityTab();
        return tabs.firstWhere((m) => m.id == id).open();
      }
      return Scaffold(
          backgroundColor: Colors.transparent,
          extendBody: true,
          body: Column(children: [
              // Offline / waiting to send (hidden when everything is sent). Home shows it inside its
              // navy header instead, so the header runs up under the status bar.
              if (tab != 'home') const SafeArea(bottom: false, child: SyncBanner()),
              // Only the open tab is shown (the others are hidden at once, keeping their place, so
              // pages never show over each other); it fades in. Hidden tabs take no touches or ticks.
              Expanded(child: Stack(fit: StackFit.expand, children: [
                for (final id in ids)
                  Offstage(
                    key: ValueKey(id),
                    offstage: id != tab,
                    child: TickerMode(
                      enabled: id == tab,
                      child: AnimatedOpacity(
                        opacity: id == tab ? 1 : 0,
                        duration: Duration(milliseconds: id == tab ? 220 : 0),
                        curve: Curves.easeOut,
                        child: id == tab || opened.contains(id) ? page(id) : const SizedBox.shrink(),
                      ),
                    ),
                  ),
              ])),
            ]),
          bottomNavigationBar: SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Space.page - 4, 8, Space.page - 4, 10),
              child: BlocSelector<HomeCubit, HomeState, int>(
                selector: (s) => s.unread,
                builder: (context, unread) => _TabBar(tab: tab, modules: tabs, unread: unread, onTap: go, onMenu: () => _openMenu(tabs)),
              ),
            ),
          ),
        );
    });
  }
}

/// Floating tab bar: Home and your first module, Menu in the middle, then Map and Activity.
class _TabBar extends StatelessWidget {
  final String tab;
  final List<Module> modules;
  final int unread;
  final void Function(String) onTap;
  final VoidCallback onMenu;
  const _TabBar({required this.tab, required this.modules, required this.unread, required this.onTap, required this.onMenu});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    Widget item(IconData icon, String label, {required VoidCallback onTap, bool on = false, bool dot = false}) => Expanded(
      child: Center(child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          width: 60,
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(color: on ? c.primary.withValues(alpha: .1) : Colors.transparent, borderRadius: BorderRadius.circular(999)),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Badge(isLabelVisible: dot, smallSize: 8, backgroundColor: c.error, child: Icon(icon, size: 22, color: on ? c.primary : c.ink2)),
            const SizedBox(height: 3),
            Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: on ? c.primary : c.ink2, fontWeight: on ? FontWeight.w600 : FontWeight.w400)),
          ]),
        ),
      )),
    );

    final mapModule = modules.where((m) => m.key == 'compliance').firstOrNull;
    final others = modules.where((m) => m.key != 'compliance').toList();
    final entries = <(String, IconData, String, bool)>[
      ('home', Icons.home_rounded, 'Home', false),
      if (others.isNotEmpty) (others.first.id, others.first.iconData, others.first.short, false),
      if (mapModule != null) (mapModule.id, Icons.map_rounded, 'Map', false)
      else if (others.length > 1) (others[1].id, others[1].iconData, others[1].short, false),
      ('activity', Icons.notifications_rounded, 'Activity', unread > 0),
    ];
    final items = <Widget>[for (final e in entries) item(e.$2, e.$3, onTap: () => onTap(e.$1), on: tab == e.$1, dot: e.$4)];
    items.insert((items.length / 2).ceil(), item(Icons.menu_rounded, 'Menu', onTap: onMenu));

    return ClipRRect(
      borderRadius: BorderRadius.circular(999),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
        child: Container(
          height: 72,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: BoxDecoration(color: c.glass.withValues(alpha: .82), borderRadius: BorderRadius.circular(999), border: Border.all(color: c.edge)),
          child: Row(children: items),
        ),
      ),
    );
  }
}

/// The menu: who is signed in (opens the profile), what they can start, and everything they can open.
class _MenuPanel extends StatelessWidget {
  final String tab;
  final List<Module> modules;
  final void Function(String) onTab;
  /// The main screen: pages open from it, as the menu is gone by then.
  final BuildContext shell;
  const _MenuPanel({required this.shell, required this.tab, required this.modules, required this.onTab});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    final nav = Navigator.of(context);
    final unread = context.select<HomeCubit, int>((b) => b.state.unread);
    // Finance and Kitchen both have a "Dashboard": the same name twice also says whose it is.
    String name(Module m) => modules.where((o) => o.label == m.label).length > 1 ? '${m.portalName.replaceAll(' Portal', '')} ${m.label.toLowerCase()}' : m.label;
    Widget heading(String t) => Padding(
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 6),
      child: Text(t, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.ink2)),
    );
    Widget tile(IconData icon, String label, VoidCallback onTap, {bool on = false, bool dot = false}) => InkWell(
      borderRadius: BorderRadius.circular(18),
      onTap: () { nav.pop(); onTap(); },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 6),
        child: Column(children: [
          Badge(isLabelVisible: dot, smallSize: 9, backgroundColor: c.error, child: Container(
            width: 48, height: 48,
            decoration: BoxDecoration(color: on ? c.primary : c.muted, borderRadius: BorderRadius.circular(16)),
            child: Icon(icon, size: 22, color: on ? c.onPrimary : c.inkStrong),
          )),
          const SizedBox(height: 6),
          Text(label, maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11.5, height: 1.2, color: c.inkStrong, fontWeight: on ? FontWeight.w600 : FontWeight.w400)),
        ]),
      ),
    );
    Widget grid(List<Widget> tiles) => Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: LayoutBuilder(builder: (context, box) => Wrap(
        runSpacing: 4,
        children: [for (final t in tiles) SizedBox(width: (box.maxWidth / 4).floorToDouble(), child: t)],
      )),
    );
    final start = createActions();
    final media = MediaQuery.of(context);
    return SafeArea(
      child: Padding(
        // The floating bar (72 high, 10 from the bottom) stays in view underneath.
        padding: const EdgeInsets.fromLTRB(Space.page - 4, 12, Space.page - 4, 92),
        child: Align(
          alignment: Alignment.bottomCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: media.size.height * .68, maxWidth: 520),
            child: Material(
              color: c.sheet,
              clipBehavior: Clip.antiAlias,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(30), side: BorderSide(color: c.edge)),
              child: ListView(shrinkWrap: true, padding: const EdgeInsets.only(bottom: 16), children: [
                ListTile(
                  contentPadding: const EdgeInsets.fromLTRB(20, 8, 14, 4),
                  leading: Initials(s.name, size: 42),
                  title: Text(s.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: c.inkStrong)),
                  subtitle: Text('Profile and settings', style: TextStyle(fontSize: 12.5, color: c.ink2)),
                  trailing: Icon(Icons.chevron_right_rounded, color: c.ink3),
                  onTap: () { nav.pop(); nav.push(MaterialPageRoute(builder: (_) => const MoreTab())); },
                ),
                Divider(height: 1, color: c.line),
                if (start.isNotEmpty) heading('Start something'),
                if (start.isNotEmpty) grid([for (final a in start) tile(a.$1, a.$2, () => a.$3(shell))]),
                heading('Go to'),
                grid([
                  tile(Icons.home_outlined, 'Home', () => onTab('home'), on: tab == 'home'),
                  for (final m in modules) tile(m.iconData, name(m), () => onTab(m.id), on: tab == m.id),
                  tile(Icons.notifications_none_rounded, 'Activity', () => onTab('activity'), on: tab == 'activity', dot: unread > 0),
                ]),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Picks receipt photos / PDFs from the gallery or files (many at once) and adds them.
Future<void> importReceipts(BuildContext context, {required bool files}) async {
  final cubit = context.read<ReceiptsCubit>();
  List<File> picked = [];
  if (files) {
    final r = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf']);
    picked = [for (final f in r) if (f.path != null) File(f.path!)];
  } else {
    // Sized for reading, not printing: keeps each receipt small on the device.
    final r = await ImagePicker().pickMultiImage(imageQuality: 85, maxWidth: 2200, maxHeight: 3200);
    picked = [for (final x in r) File(x.path)];
  }
  if (picked.isEmpty || !context.mounted) return;
  final n = await cubit.import(picked);
  // The picker's own copies aren't needed once the receipts are kept.
  unawaited(DeviceStorage.clearTemp());
  if (!context.mounted) return;
  toast(context, n == 0 ? 'Those files aren’t photos or PDFs.' : '$n receipt${n == 1 ? '' : 's'} added — reading them now, then they go to Finance.');
  Navigator.push(context, MaterialPageRoute(builder: (_) => asPage(const ReceiptsTab())));
}

/// What the person can start, for the menu.
List<(IconData, String, void Function(BuildContext))> createActions() {
  final s = Session.i;
  void push(BuildContext c, Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => asPage(w)));
  return [
    if (s.can('emp.receipts', 'create')) (Icons.document_scanner_outlined, 'Scan receipt', (c) => push(c, const ScanPage())),
    if (s.can('emp.receipts', 'create')) (Icons.photo_library_outlined, 'Receipts from gallery', (c) => importReceipts(c, files: false)),
    if (s.can('emp.receipts', 'create')) (Icons.folder_open_outlined, 'Receipts from files', (c) => importReceipts(c, files: true)),
    if (s.can('emp.petty_cash', 'create')) (Icons.account_balance_wallet_outlined, 'Ask for petty cash', (c) => push(c, const NewRequestScreen(kind: 'petty_cash'))),
    if (s.can('emp.requests', 'create')) (Icons.description_outlined, 'New request', (c) => push(c, const NewRequestScreen(kind: 'general'))),
    if (s.can('ops.loc_add', 'create')) (Icons.add_location_alt_outlined, 'Add a location', (c) => push(c, const InspectionForm())),
    if (s.can('emp.meals', 'create')) (Icons.restaurant_outlined, 'Order lunch', (c) => push(c, const FoodTab())),
  ];
}

/// Home, in the dashboard design: the navy top with the company, bell and avatar; then a white
/// sheet rounded at the top with today's figures, spending by month and recent activity.
class HomeTab extends StatelessWidget {
  final void Function(String) onTab;
  const HomeTab({super.key, required this.onTab});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    return BlocBuilder<HomeCubit, HomeState>(builder: (context, st) {
      final home = context.read<HomeCubit>();
      final cards = st.cards;
      void openProfile() => Navigator.push(context, MaterialPageRoute(builder: (_) => const MoreTab()));
      return Container(
        decoration: const BoxDecoration(gradient: kHero),
        child: SafeArea(
          bottom: false,
          child: RefreshIndicator(
            onRefresh: () async { await s.refreshMe(); await home.load(); if (context.mounted) await context.read<ReceiptsCubit>().sync(); },
            child: ListView(padding: EdgeInsets.zero, children: [
              const SyncBanner(),
              // ------------------------------------------------ navy header
              Padding(
                padding: const EdgeInsets.fromLTRB(Space.page, 10, Space.page, 18),
                child: Row(children: [
                  DecoratedBox(
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(11), border: Border.all(color: Colors.white.withValues(alpha: .45))),
                    child: const VantoraMark(size: 34),
                  ),
                  const SizedBox(width: 10),
                  Expanded(child: Text(s.company ?? 'Vantora', maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w500))),
                  _HeaderButton(icon: Icons.notifications_none_rounded, dot: st.unread > 0, onTap: () => onTab('activity')),
                  const SizedBox(width: 10),
                  Semantics(button: true, label: 'Profile and settings', child: GestureDetector(onTap: openProfile, child: Initials(s.name, size: 40))),
                ]),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, 22),
                child: GestureDetector(
                  onTap: openProfile,
                  child: Text('Hello, ${s.name.split(' ').first}', style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w300, letterSpacing: -.4)),
                ),
              ),
              // ------------------------------------------------ white sheet, rounded at the top
              Container(
                constraints: BoxConstraints(minHeight: MediaQuery.sizeOf(context).height * .72),
                decoration: BoxDecoration(color: c.page, borderRadius: const BorderRadius.vertical(top: Radius.circular(30))),
                padding: const EdgeInsets.fromLTRB(Space.page, 22, Space.page, Space.bottom),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text('Dashboard', style: TextStyle(fontSize: 21, fontWeight: FontWeight.w600, color: c.inkStrong, letterSpacing: -.2)),
                  const SizedBox(height: 14),
                  if (s.can('emp.expenses')) ...[
                    Row(children: [
                      Expanded(child: _StatTile(label: 'Approved this month', value: st.hideAmounts ? '••••' : money(cards['approved_month'] as num?), icon: Icons.check_rounded, onTap: home.toggleAmounts)),
                      const SizedBox(width: 12),
                      Expanded(child: _StatTile(label: 'Waiting', value: '${cards['pending'] ?? 0} claim${cards['pending'] == 1 ? '' : 's'}', icon: Icons.schedule_rounded,
                          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => asPage(const ReceiptsTab()))))),
                    ]),
                    const SizedBox(height: 12),
                    _SpendCard(byMonth: (st.home?['by_month'] as List?) ?? const [], awaiting: cards['awaiting'] as num?, hidden: st.hideAmounts),
                  ] else
                    _StatTile(label: 'Your company', value: s.company ?? 'Vantora', icon: Icons.apartment_outlined),
                  // ------------------------------------------------ waiting receipts
                  BlocBuilder<ReceiptsCubit, ReceiptsState>(builder: (context, rs) => rs.pending == 0 ? const SizedBox.shrink() : Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: _Panel(
                      onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => asPage(const ReceiptsTab()))),
                      child: Row(children: [
                        Icon(Icons.cloud_upload_outlined, color: c.warning),
                        const SizedBox(width: 12),
                        Expanded(child: Text('${rs.pending} receipt${rs.pending == 1 ? '' : 's'} waiting to send — they go by themselves when you’re online.', style: TextStyle(fontSize: 13, color: c.inkBody))),
                      ]),
                    ),
                  )),
                  // ------------------------------------------------ recent activity
                  const SizedBox(height: 22),
                  Row(children: [
                    Expanded(child: Text('Recent activity', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: c.inkStrong))),
                    if (s.can('emp.expenses'))
                      _SeeMore(onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => asPage(const ReceiptsTab())))),
                  ]),
                  const SizedBox(height: 10),
                  if (st.home == null)
                    const _Panel(child: Loading())
                  else if (st.recent.isEmpty)
                    _Panel(child: Padding(padding: const EdgeInsets.symmetric(vertical: 14), child: Text('Your receipts and requests will show here.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2))))
                  else
                    _Panel(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                      child: Column(children: [
                        for (final (i, r) in st.recent.take(6).indexed) ...[
                          if (i > 0) Divider(height: 1, color: c.ink3.withValues(alpha: .15)),
                          GlassRow(
                            leading: IconBubble((r['type'] == 'Receipt') ? Icons.receipt_long_outlined : r['type'] == 'Petty cash' ? Icons.account_balance_wallet_outlined : Icons.description_outlined, size: 40),
                            title: '${r['description'] ?? r['reference']}',
                            subtitle: '${r['type']} · ${niceDate(r['date'] as String?)}',
                            trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                              Text(r['amount'] == null ? '—' : (st.hideAmounts ? '••••' : money(r['amount'] as num, r['currency'] as String?)),
                                  style: TextStyle(fontSize: 14.5, color: c.inkStrong, fontWeight: FontWeight.w600)),
                              const SizedBox(height: 4),
                              statusPill(context, r['status'] as String?),
                            ]),
                            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) =>
                                r['type'] == 'Receipt' ? asPage(const ReceiptsTab()) : RequestsScreen(kind: r['type'] == 'Petty cash' ? 'petty_cash' : 'general'))),
                          ),
                        ],
                      ]),
                    ),
                ]),
              ),
            ]),
          ),
        ),
      );
    });
  }
}

/// White rounded card on the Home sheet.
class _Panel extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  const _Panel({required this.child, this.padding = const EdgeInsets.all(16), this.onTap});
  @override
  Widget build(BuildContext context) => Material(
        color: C.of(context).sheet,
        borderRadius: BorderRadius.circular(20),
        shadowColor: const Color(0x22000000),
        elevation: 1.5,
        child: InkWell(borderRadius: BorderRadius.circular(20), onTap: onTap, child: Padding(padding: padding, child: child)),
      );
}

/// Small figure with its icon in a navy circle (top right), as in the dashboard design.
class _StatTile extends StatelessWidget {
  final String label, value;
  final IconData icon;
  final VoidCallback? onTap;
  const _StatTile({required this.label, required this.value, required this.icon, this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return _Panel(
      onTap: onTap,
      padding: const EdgeInsets.fromLTRB(14, 12, 12, 14),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.ink2)),
          const SizedBox(height: 6),
          FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft,
              child: Text(value, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: c.inkStrong))),
        ])),
        Container(width: 26, height: 26, decoration: BoxDecoration(color: c.primary, shape: BoxShape.circle), child: Icon(icon, size: 15, color: Colors.white)),
      ]),
    );
  }
}

/// Spending by month as soft rounded bars, the latest month highlighted.
class _SpendCard extends StatelessWidget {
  final List byMonth;
  final num? awaiting;
  final bool hidden;
  const _SpendCard({required this.byMonth, required this.awaiting, required this.hidden});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    const names = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
    final values = [for (final m in byMonth) ((m['value'] as num?) ?? 0).toDouble()];
    final labels = [for (final m in byMonth) names[(int.tryParse('${m['name']}'.split('-').last) ?? 1) - 1]];
    final top = values.fold<double>(0, (a, v) => v > a ? v : a);
    final total = values.fold<double>(0, (a, v) => a + v);
    return _Panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('Spending', style: TextStyle(fontSize: 13, color: c.ink2))),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(color: c.primary.withValues(alpha: .07), borderRadius: BorderRadius.circular(99)),
            child: Text('Monthly', style: TextStyle(fontSize: 11.5, color: c.inkBody, fontWeight: FontWeight.w500)),
          ),
        ]),
        const SizedBox(height: 8),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(hidden ? '••••' : money(total), style: TextStyle(fontSize: 26, fontWeight: FontWeight.w600, color: c.inkStrong, letterSpacing: -.5)),
            Text(values.isEmpty ? 'No claims yet' : 'last ${values.length} month${values.length == 1 ? '' : 's'}', style: TextStyle(fontSize: 11.5, color: c.ink3)),
            if ((awaiting ?? 0) > 0) Padding(padding: const EdgeInsets.only(top: 6), child: Pill('Approved · ${hidden ? '••••' : money(awaiting)}', color: c.success)),
          ])),
          SizedBox(
            height: 96,
            child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              for (final (i, v) in values.indexed)
                Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 500),
                      curve: Curves.easeOutCubic,
                      width: 20,
                      height: top == 0 ? 8 : 10 + 62 * (v / top),
                      decoration: BoxDecoration(
                        color: i == values.length - 1 ? c.primary : c.primary.withValues(alpha: .22),
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    const SizedBox(height: 5),
                    Text(labels[i], style: TextStyle(fontSize: 10.5, color: c.ink2, fontWeight: FontWeight.w500)),
                  ]),
                ),
            ]),
          ),
        ]),
      ]),
    );
  }
}

class _SeeMore extends StatelessWidget {
  final VoidCallback onTap;
  const _SeeMore({required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Material(
      color: C.of(context).sheet,
      borderRadius: BorderRadius.circular(99),
      child: InkWell(
        borderRadius: BorderRadius.circular(99),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 6, 8, 6),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Text('See more', style: TextStyle(fontSize: 12.5, color: c.inkBody, fontWeight: FontWeight.w500)),
            Icon(Icons.chevron_right_rounded, size: 18, color: c.ink2),
          ]),
        ),
      ),
    );
  }
}

/// Round translucent button on the navy header.
class _HeaderButton extends StatelessWidget {
  final IconData icon;
  final bool dot;
  final VoidCallback onTap;
  const _HeaderButton({required this.icon, required this.onTap, this.dot = false});
  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white.withValues(alpha: .16),
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: SizedBox(width: 40, height: 40, child: Badge(
            isLabelVisible: dot, smallSize: 9, backgroundColor: const Color(0xFFFF6B6B), alignment: const AlignmentDirectional(.45, -.45),
            child: Icon(icon, color: Colors.white, size: 21),
          )),
        ),
      );
}

/// Activity: the person's notifications.
class ActivityTab extends StatelessWidget {
  const ActivityTab({super.key});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<HomeCubit, HomeState>(builder: (context, st) {
      final home = context.read<HomeCubit>();
      final items = st.notifications;
      return GlassPage(
        title: 'Activity',
        trailing: RoundButton(icon: Icons.done_all, tooltip: 'Mark all read', onTap: st.unread == 0 ? null : home.readAll),
        onRefresh: home.loadNotifications,
        children: [
          if (st.notificationsLoading) const Padding(padding: EdgeInsets.only(top: 60), child: LoadingView())
          else if (items.isEmpty) const EmptyNote('You’re all caught up.', icon: Icons.notifications_none_rounded)
          else ...[
            if (st.unread > 0) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text('${st.unread} new', style: TextStyle(color: c.ink2, fontSize: 13))),
            Glass(
              padding: kListCard,
              child: Column(children: [
                for (final n in items)
                  GlassRow(
                    leading: Stack(children: [
                      const IconBubble(Icons.notifications_none_rounded, size: 42),
                      if (n['read_at'] == null) Positioned(right: 1, top: 1, child: Container(width: 10, height: 10, decoration: BoxDecoration(color: c.error, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 1.5)))),
                    ]),
                    title: '${n['title']}',
                    subtitle: '${n['body'] ?? ''}',
                    trailing: Text(niceDate(n['created_at'] as String?).split(',').first, style: TextStyle(fontSize: 11.5, color: c.ink3)),
                    onTap: () { home.read('${n['id']}'); openLink(context, n['link'] as String?, title: '${n['title']}'); },
                  ),
              ]),
            ),
          ],
        ],
      );
    });
  }
}
