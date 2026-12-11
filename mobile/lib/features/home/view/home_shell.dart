// The app shell: a floating glass tab bar with Home, every module the person can use (scrolls
// sideways when there are many) and Activity, with "+" in the middle. "+" opens a panel of
// everything the person can start (it turns into "×" while open). Profile and settings open
// from the avatar at the top of Home.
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
import 'package:vantora/features/expenses/view/expenses_screen.dart';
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
  /// The "+" panel (things to start) is open; the "+" shows as "×".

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

  /// The sheet that rises from the tab bar: null (closed), 'more' (all modules) or 'create' (the + list).
  String? sheet;
  bool get creating => sheet == 'create';
  void go(String id) => setState(() { tab = id; opened.add(id); sheet = null; });

  /// The tab bar, in place at the bottom, and the same one inside the sheet when it's up (attached).
  Widget _bar(BuildContext context, List<Module> tabs, {bool attached = false}) => SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.page - 4, 0, Space.page - 4, 10),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (!attached) const _Grabber() else const SizedBox(height: 18),
            BlocSelector<HomeCubit, HomeState, int>(
              selector: (s) => s.unread,
              builder: (context, unread) => _TabBar(tab: tab, modules: tabs, unread: unread, creating: creating, attached: attached,
                onTap: (id) {
                  go(id);
                  if (id == 'activity') context.read<HomeCubit>().loadNotifications();
                },
                onPlus: () => setState(() => sheet = sheet == 'create' ? null : 'create')),
            ),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<ModulesCubit, ModulesState>(builder: (context, ms) {
      // First sign-in: choose a department before anything else.
      if (Session.i.me?['needs_department'] == true) return const ChooseDepartmentScreen();
      final tabs = ms.tabs;
      final ids = ['home', ...tabs.map((m) => m.id), 'activity'];
      if (!ids.contains(tab)) tab = 'home';
      Widget page(String id) {
        if (!opened.contains(id)) return const SizedBox.shrink();
        if (id == 'home') return HomeTab(onTab: go);
        if (id == 'activity') return const ActivityTab();
        return tabs.firstWhere((m) => m.id == id).open();
      }
      return PopScope(
        canPop: sheet == null,
        onPopInvokedWithResult: (didPop, _) { if (!didPop && sheet != null) setState(() => sheet = null); },
        child: Scaffold(
          backgroundColor: Colors.transparent,
          extendBody: true,
          body: Stack(children: [
            Column(children: [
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
            // The pull-up sheet: dims the page; the tab bar (with its "+") stays attached at its foot.
            Positioned.fill(child: IgnorePointer(
              ignoring: sheet == null,
              child: AnimatedOpacity(
                opacity: sheet == null ? 0 : 1,
                duration: const Duration(milliseconds: 220),
                child: GestureDetector(onTap: () => setState(() => sheet = null), child: Container(color: const Color(0x66000000))),
              ),
            )),
            Positioned(
              left: 0, right: 0, bottom: 0,
              child: IgnorePointer(
                ignoring: sheet == null,
                child: AnimatedSlide(
                  offset: sheet == null ? const Offset(0, .15) : Offset.zero,
                  duration: const Duration(milliseconds: 260),
                  curve: Curves.easeOutCubic,
                  child: AnimatedOpacity(
                    opacity: sheet == null ? 0 : 1,
                    duration: const Duration(milliseconds: 180),
                    child: _Dock(
                      body: sheet == 'create'
                          ? CreateList(onPicked: (run) { setState(() => sheet = null); run(context); })
                          : _AllModules(tab: tab, modules: tabs, unread: context.select<HomeCubit, int>((b) => b.state.unread), onTap: (id) {
                              go(id);
                              if (id == 'activity') context.read<HomeCubit>().loadNotifications();
                            }),
                      title: sheet == 'create' ? 'Start something' : 'All modules',
                      subtitle: sheet == 'create' ? 'Receipts, claims, requests and lunch: pick one.' : 'Everything you can open. Swipe down to close.',
                      onClose: () => setState(() => sheet = null),
                    ),
                  ),
                ),
              ),
            ),
          ]),
          // The tab bar; swipe it up (or tap More) for every module.
          bottomNavigationBar: GestureDetector(
            onVerticalDragEnd: (d) { if ((d.primaryVelocity ?? 0) < -150) setState(() => sheet = 'more'); },
            child: _bar(context, tabs, attached: sheet != null),
          ),
        ),
      );
    });
  }
}

/// Floating tab bar: tabs on both sides, "+" in the middle (turns into "×" while the panel is open).
class _TabBar extends StatelessWidget {
  final String tab;
  final List<Module> modules;
  final int unread;
  final bool creating;
  final void Function(String) onTap;
  final VoidCallback onPlus;
  /// Drawn inside the pull-up sheet (no pill of its own).
  final bool attached;
  const _TabBar({required this.tab, required this.modules, required this.unread, required this.creating, required this.onTap, required this.onPlus, this.attached = false});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    Widget item(String id, IconData icon, String label, {bool dot = false}) {
      final on = tab == id && !creating;
      return InkWell(
        onTap: () => onTap(id),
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
      );
    }

    // Home and your first module | + | Map and Activity. Everything else: swipe the bar up.
    final mapModule = modules.where((m) => m.key == 'compliance').firstOrNull;
    final others = modules.where((m) => m.key != 'compliance').toList();
    final entries = <(String, IconData, String, bool)>[
      ('home', Icons.home_rounded, 'Home', false),
      if (others.isNotEmpty) (others.first.id, others.first.iconData, others.first.short, false),
      if (mapModule != null) (mapModule.id, Icons.map_rounded, 'Map', false)
      else if (others.length > 1) (others[1].id, others[1].iconData, others[1].short, false),
      ('activity', Icons.notifications_rounded, 'Activity', unread > 0),
    ];
    final all = <Widget>[for (final e in entries) item(e.$1, e.$2, e.$3, dot: e.$4)];
    final half = (all.length / 2).ceil();
    Widget side(List<Widget> items) => Expanded(
      child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: items),
    );

    return ClipRRect(
      borderRadius: BorderRadius.circular(999),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
        child: Container(
          height: 72,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: attached
              ? BoxDecoration(color: c.bg, borderRadius: BorderRadius.circular(999), border: Border.all(color: c.line))
              : BoxDecoration(color: C.of(context).glass.withValues(alpha: .82), borderRadius: BorderRadius.circular(999), border: Border.all(color: C.of(context).edge)),
          child: Row(children: [
            side(all.sublist(0, half)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: Tooltip(
                message: creating ? 'Close' : 'Create',
                child: Material(
                  color: c.primary, shape: const CircleBorder(), elevation: 6, shadowColor: c.primary.withValues(alpha: .5),
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: onPlus,
                    child: SizedBox(width: 56, height: 56, child: AnimatedRotation(
                      turns: creating ? .125 : 0, // "+" turned 45° is "×"
                      duration: const Duration(milliseconds: 240),
                      curve: Curves.easeOutBack,
                      child: const Icon(Icons.add_rounded, color: Colors.white, size: 30),
                    )),
                  ),
                ),
              ),
            ),
            side(all.sublist(half)),
          ]),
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

/// What the person can start, for the "+" panel.
List<(IconData, String, String, void Function(BuildContext), String)> createActions() {
  final s = Session.i;
  void push(BuildContext c, Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => asPage(w)));
  return [
    if (s.can('emp.receipts', 'create')) (Icons.document_scanner_outlined, 'Scan receipt', 'Photograph receipts; read on the phone, sent by themselves', (c) => push(c, const ScanPage()), 'Receipts and expenses'),
    if (s.can('emp.receipts', 'create')) (Icons.photo_library_outlined, 'From gallery', 'Pick many receipt photos at once', (c) => importReceipts(c, files: false), 'Receipts and expenses'),
    if (s.can('emp.receipts', 'create')) (Icons.folder_open_outlined, 'From files', 'Photos or PDFs saved on the phone', (c) => importReceipts(c, files: true), 'Receipts and expenses'),
    if (s.can('emp.expenses', 'create')) (Icons.receipt_long_outlined, 'New expense', 'Claim back money you spent', (c) => push(c, const NewExpenseScreen()), 'Receipts and expenses'),
    if (s.can('emp.petty_cash', 'create')) (Icons.account_balance_wallet_outlined, 'Petty cash', 'Choose an approver; Finance gives final approval', (c) => push(c, const NewRequestScreen(kind: 'petty_cash')), 'Requests and petty cash'),
    if (s.can('emp.requests', 'create')) (Icons.description_outlined, 'New request', 'Purchase, travel and other requests', (c) => push(c, const NewRequestScreen(kind: 'general')), 'Requests and petty cash'),
    if (s.can('ops.loc_add', 'create')) (Icons.add_location_alt_outlined, 'Add a location', 'Stand at a booth or branch: its place is taken by GPS', (c) => push(c, const InspectionForm()), 'Booths and branches'),
    if (s.can('emp.meals', 'create')) (Icons.restaurant_outlined, 'Order lunch', 'For you, a colleague or a guest — today', (c) => push(c, const FoodTab()), 'Food'),
  ];
}

/// The "+" panel: everything the person can start, each with a short line on what it's for.
/// Rounded at the top, it rises above the tab bar; rows are separated by thin lines.
/// The "+" list: everything the person can start, each with a short line on what it's for.
class CreateList extends StatelessWidget {
  final void Function(void Function(BuildContext)) onPicked;
  const CreateList({super.key, required this.onPicked});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final items = createActions();
    if (items.isEmpty) return Padding(padding: const EdgeInsets.fromLTRB(22, 8, 22, 22), child: Text('Nothing to start with your access.', style: TextStyle(color: c.ink2)));
    // Grouped by category, in a fixed order.
    const order = ['Receipts and expenses', 'Requests and petty cash', 'Food', 'Booths and branches'];
    final groups = <String, List<(IconData, String, String, void Function(BuildContext), String)>>{};
    for (final it in items) { groups.putIfAbsent(it.$5, () => []).add(it); }
    final cats = [...order.where(groups.containsKey), ...groups.keys.where((k) => !order.contains(k))];
    Widget row((IconData, String, String, void Function(BuildContext), String) it) => InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: () => onPicked(it.$4),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
            child: Row(children: [
              Container(
                width: 44, height: 44,
                decoration: BoxDecoration(color: c.primary.withValues(alpha: .08), borderRadius: BorderRadius.circular(14), border: Border.all(color: c.primary.withValues(alpha: .12))),
                child: Icon(it.$1, color: c.primary, size: 22),
              ),
              const SizedBox(width: 14),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(it.$2, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.inkStrong)),
                const SizedBox(height: 2),
                Text(it.$3, maxLines: 2, style: TextStyle(fontSize: 12, color: c.ink2, height: 1.3)),
              ])),
              Icon(Icons.chevron_right_rounded, color: c.ink3),
            ]),
          ),
        );
    return ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
      children: [
        for (final cat in cats) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 12, 8, 4),
            child: Text(cat.toUpperCase(), style: TextStyle(fontSize: 11.5, letterSpacing: .8, fontWeight: FontWeight.w700, color: c.ink3)),
          ),
          Container(
            decoration: BoxDecoration(color: c.bg.withValues(alpha: .6), borderRadius: BorderRadius.circular(18)),
            child: Column(children: [
              for (final (i, it) in groups[cat]!.indexed) ...[
                if (i > 0) Divider(height: 1, indent: 66, color: c.ink3.withValues(alpha: .18)),
                row(it),
              ],
            ]),
          ),
        ],
      ],
    );
  }
}

/// The pull-up sheet: a handle and a title, the content, and the tab bar attached at the bottom.
class _Dock extends StatelessWidget {
  final Widget body;
  final String title, subtitle;
  final VoidCallback onClose;
  const _Dock({required this.body, required this.title, required this.subtitle, required this.onClose});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return GestureDetector(
      onVerticalDragEnd: (d) { if ((d.primaryVelocity ?? 0) > 150) onClose(); },
      child: Container(
        decoration: BoxDecoration(
          color: c.sheet,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(30)),
          boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 30, offset: Offset(0, -8))],
        ),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Center(child: _Grabber()),
          Padding(
            padding: const EdgeInsets.fromLTRB(22, 6, 22, 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w500, color: c.inkStrong, letterSpacing: -.2)),
              const SizedBox(height: 2),
              Text(subtitle, style: TextStyle(fontSize: 12.5, color: c.ink2)),
            ]),
          ),
          ConstrainedBox(constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .55), child: body),
          // Room for the tab bar, which sits on top of the sheet's foot.
          SizedBox(height: MediaQuery.paddingOf(context).bottom + 6),
        ]),
      ),
    );
  }
}

class _Grabber extends StatelessWidget {
  const _Grabber();
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 8, bottom: 6), width: 38, height: 4,
        decoration: BoxDecoration(color: C.of(context).ink3.withValues(alpha: .45), borderRadius: BorderRadius.circular(99)),
      );
}

/// Every module as a tile (the "More" side of the sheet).
class _AllModules extends StatelessWidget {
  final String tab;
  final List<Module> modules;
  final int unread;
  final void Function(String) onTap;
  const _AllModules({required this.tab, required this.modules, required this.unread, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final entries = <(String, IconData, String, bool)>[
      ('home', Icons.home_rounded, 'Home', false),
      for (final m in modules) (m.id, m.iconData, m.label, false),
      ('activity', Icons.notifications_rounded, 'Activity', unread > 0),
    ];
    return GridView.count(
      crossAxisCount: 4, shrinkWrap: true, padding: const EdgeInsets.fromLTRB(14, 4, 14, 10),
      mainAxisSpacing: 6, crossAxisSpacing: 6, childAspectRatio: .82,
      children: [
        for (final e in entries)
          InkWell(
            borderRadius: BorderRadius.circular(18),
            onTap: () => onTap(e.$1),
            child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
              Container(
                width: 52, height: 52,
                decoration: BoxDecoration(color: tab == e.$1 ? c.primary : c.primary.withValues(alpha: .1), borderRadius: BorderRadius.circular(16)),
                child: Badge(isLabelVisible: e.$4, smallSize: 8, backgroundColor: c.error, child: Icon(e.$2, color: tab == e.$1 ? c.onPrimary : c.primary, size: 24)),
              ),
              const SizedBox(height: 6),
              Text(e.$3, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, height: 1.15, color: tab == e.$1 ? c.primary : c.inkBody, fontWeight: tab == e.$1 ? FontWeight.w600 : FontWeight.w400)),
            ]),
          ),
      ],
    );
  }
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
                          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen())))),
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
                      _SeeMore(onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen()))),
                  ]),
                  const SizedBox(height: 10),
                  if (st.home == null)
                    const _Panel(child: Loading())
                  else if (st.recent.isEmpty)
                    _Panel(child: Padding(padding: const EdgeInsets.symmetric(vertical: 14), child: Text('Your expenses and requests will show here.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2))))
                  else
                    _Panel(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                      child: Column(children: [
                        for (final (i, r) in st.recent.take(6).indexed) ...[
                          if (i > 0) Divider(height: 1, color: c.ink3.withValues(alpha: .15)),
                          GlassRow(
                            leading: IconBubble((r['type'] == 'Expense') ? Icons.receipt_long_outlined : r['type'] == 'Petty cash' ? Icons.account_balance_wallet_outlined : Icons.description_outlined, size: 40),
                            title: '${r['description'] ?? r['reference']}',
                            subtitle: '${r['type']} · ${niceDate(r['date'] as String?)}',
                            trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                              Text(r['amount'] == null ? '—' : (st.hideAmounts ? '••••' : money(r['amount'] as num, r['currency'] as String?)),
                                  style: TextStyle(fontSize: 14.5, color: c.inkStrong, fontWeight: FontWeight.w600)),
                              const SizedBox(height: 4),
                              statusPill(context, r['status'] as String?),
                            ]),
                            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) =>
                                r['type'] == 'Expense' ? const ExpensesScreen() : RequestsScreen(kind: r['type'] == 'Petty cash' ? 'petty_cash' : 'general'))),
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
            if ((awaiting ?? 0) > 0) Padding(padding: const EdgeInsets.only(top: 6), child: Pill('To be paid · ${hidden ? '••••' : money(awaiting)}', color: c.success)),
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
