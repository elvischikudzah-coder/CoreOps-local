// The app shell: a floating glass tab bar with Home, every module the person can use (scrolls
// sideways when there are many), Activity, and a "+" to create something. Profile and settings
// open from the avatar at the top of Home.
import 'dart:async';
import 'dart:io';
import 'dart:ui';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:image_picker/image_picker.dart';

import 'package:coreops/core/offline/storage.dart';
import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/sync/view/sync_banner.dart';
import 'package:coreops/features/expenses/view/expenses_screen.dart';
import 'package:coreops/features/food/view/food_screen.dart';
import 'package:coreops/features/home/bloc/home_cubit.dart';
import 'package:coreops/features/modules/bloc/modules_cubit.dart';
import 'package:coreops/features/modules/data/modules.dart';
import 'package:coreops/features/profile/view/profile_screen.dart';
import 'package:coreops/features/receipts/bloc/receipts_cubit.dart';
import 'package:coreops/features/receipts/view/receipts_screen.dart';
import 'package:coreops/features/receipts/view/scan_page.dart';
import 'package:coreops/features/requests/view/requests_screen.dart';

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
  }

  void go(String id) => setState(() { tab = id; opened.add(id); });

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<ModulesCubit, ModulesState>(builder: (context, ms) {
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
          // Offline / waiting to send (hidden when everything is sent).
          const SafeArea(bottom: false, child: SyncBanner()),
          Expanded(child: IndexedStack(index: ids.indexOf(tab), children: [for (final id in ids) KeyedSubtree(key: ValueKey(id), child: page(id))])),
        ]),
        bottomNavigationBar: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(Space.page - 4, 0, Space.page - 4, 10),
            child: BlocSelector<HomeCubit, HomeState, int>(
              selector: (s) => s.unread,
              builder: (context, unread) => _TabBar(tab: tab, modules: tabs, unread: unread, onTap: (id) {
                go(id);
                if (id == 'activity') context.read<HomeCubit>().loadNotifications();
              }, onPlus: () => showCreateSheet(context)),
            ),
          ),
        ),
      );
    });
  }
}

class _TabBar extends StatelessWidget {
  final String tab;
  final List<Module> modules;
  final int unread;
  final void Function(String) onTap;
  final VoidCallback onPlus;
  const _TabBar({required this.tab, required this.modules, required this.unread, required this.onTap, required this.onPlus});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    Widget item(String id, IconData icon, String label, {bool dot = false}) {
      final on = tab == id;
      return InkWell(
        onTap: () => onTap(id),
        borderRadius: BorderRadius.circular(999),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          width: 64,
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

    return ClipRRect(
      borderRadius: BorderRadius.circular(999),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
        child: Container(
          height: 72,
          padding: const EdgeInsets.only(left: 6, right: 8),
          decoration: BoxDecoration(color: Colors.white.withValues(alpha: .74), borderRadius: BorderRadius.circular(999), border: Border.all(color: const Color(0xE6FFFFFF))),
          child: Row(children: [
            Expanded(
              child: ListView(scrollDirection: Axis.horizontal, padding: EdgeInsets.zero, children: [
                Center(child: item('home', Icons.home_rounded, 'Home')),
                for (final m in modules) Center(child: item(m.id, m.iconData, m.short)),
                Center(child: item('activity', Icons.notifications_rounded, 'Activity', dot: unread > 0)),
              ]),
            ),
            const SizedBox(width: 6),
            RoundButton(icon: Icons.add, filled: true, size: 52, tooltip: 'Create', onTap: onPlus),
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
  Navigator.push(context, MaterialPageRoute(builder: (_) => const ReceiptsTab()));
}

/// What the person can start, for "+" and Home's quick actions.
List<(IconData, String, String, void Function(BuildContext))> createActions() {
  final s = Session.i;
  void push(BuildContext c, Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => w));
  return [
    if (s.can('emp.receipts', 'create')) (Icons.document_scanner_outlined, 'Scan receipt', 'Photograph receipts; read on the phone, sent by themselves', (c) => push(c, const ScanPage())),
    if (s.can('emp.receipts', 'create')) (Icons.photo_library_outlined, 'From gallery', 'Pick many receipt photos at once', (c) => importReceipts(c, files: false)),
    if (s.can('emp.receipts', 'create')) (Icons.folder_open_outlined, 'From files', 'Photos or PDFs saved on the phone', (c) => importReceipts(c, files: true)),
    if (s.can('emp.expenses', 'create')) (Icons.receipt_long_outlined, 'New expense', 'Claim back money you spent', (c) => push(c, const NewExpenseScreen())),
    if (s.can('emp.petty_cash', 'create')) (Icons.account_balance_wallet_outlined, 'Petty cash', 'Choose an approver; Finance gives final approval', (c) => push(c, const NewRequestScreen(kind: 'petty_cash'))),
    if (s.can('emp.requests', 'create')) (Icons.description_outlined, 'New request', 'Purchase, travel and other requests', (c) => push(c, const NewRequestScreen(kind: 'general'))),
    if (s.can('emp.meals', 'create')) (Icons.restaurant_outlined, 'Order lunch', 'For you, a colleague or a guest — today', (c) => push(c, const FoodTab())),
  ];
}

void showCreateSheet(BuildContext context) {
  final c = C.of(context);
  final items = createActions();
  showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Create', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w300, color: c.inkStrong)),
          const SizedBox(height: 12),
          if (items.isEmpty) Text('Nothing to create with your access.', style: TextStyle(color: c.ink2)),
          for (final it in items)
            GlassRow(
              leading: IconBubble(it.$1),
              title: it.$2,
              subtitle: it.$3,
              trailing: Icon(Icons.chevron_right, color: c.ink3),
              onTap: () { Navigator.pop(ctx); it.$4(context); },
            ),
        ]),
      ),
    ),
  );
}

class HomeTab extends StatelessWidget {
  final void Function(String) onTab;
  const HomeTab({super.key, required this.onTab});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: BlocBuilder<HomeCubit, HomeState>(builder: (context, st) {
          final home = context.read<HomeCubit>();
          final cards = st.cards;
          final quick = createActions();
          return RefreshIndicator(
            onRefresh: () async { await s.refreshMe(); await home.load(); await context.read<ReceiptsCubit>().sync(); },
            child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 12, Space.page, Space.bottom), children: [
              // ------------------------------------------------ welcome (avatar → profile & settings)
              Row(children: [
                Semantics(
                  button: true,
                  label: 'Profile and settings',
                  child: GestureDetector(
                    onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const MoreTab())),
                    child: Initials(s.name, size: 50),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(child: GestureDetector(
                  onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const MoreTab())),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('Welcome back 👋', style: TextStyle(fontSize: 13, color: c.ink2)),
                    const SizedBox(height: 2),
                    Text(s.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 19, fontWeight: FontWeight.w500, color: c.inkStrong)),
                  ]),
                )),
                RoundButton(icon: Icons.notifications_none_rounded, dot: st.unread > 0, tooltip: 'Notifications', onTap: () => onTab('activity')),
              ]),
              const SizedBox(height: Space.section),
              // ------------------------------------------------ balance card
              if (s.can('emp.expenses'))
                Glass(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      const IconBubble(Icons.account_balance_wallet_outlined, size: 36),
                      const SizedBox(width: 10),
                      Expanded(child: Text('Approved this month', style: TextStyle(color: c.ink2, fontSize: 13.5))),
                      RoundButton(icon: Icons.north_east, filled: true, size: 38, tooltip: 'Expenses',
                          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen()))),
                    ]),
                    const SizedBox(height: 22),
                    Row(children: [
                      Amount((cards['approved_month'] as num? ?? 0).toDouble(), hidden: st.hideAmounts),
                      const SizedBox(width: 10),
                      GestureDetector(onTap: home.toggleAmounts, child: Icon(st.hideAmounts ? Icons.visibility_outlined : Icons.visibility_off_outlined, color: c.ink2, size: 22)),
                    ]),
                    const SizedBox(height: 14),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      Pill('Awaiting reimbursement · ${st.hideAmounts ? '••••' : money(cards['awaiting'] as num?)}', icon: Icons.info_outline),
                      if ((cards['pending'] as num? ?? 0) > 0) Pill('${cards['pending']} pending', color: c.warning),
                    ]),
                  ]),
                )
              else
                Glass(child: Row(children: [
                  const IconBubble(Icons.apartment_outlined),
                  const SizedBox(width: 12),
                  Expanded(child: Text(s.company ?? 'CoreOps', style: TextStyle(fontSize: 16, color: c.inkStrong, fontWeight: FontWeight.w500))),
                ])),
              // ------------------------------------------------ waiting receipts
              BlocBuilder<ReceiptsCubit, ReceiptsState>(builder: (context, rs) => rs.pending == 0 ? const SizedBox.shrink() : Padding(
                padding: const EdgeInsets.only(top: Space.gap),
                child: Glass(
                  padding: kListCard,
                  onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ReceiptsTab())),
                  child: GlassRow(leading: const IconBubble(Icons.cloud_upload_outlined, size: 38), title: '${rs.pending} receipt${rs.pending == 1 ? '' : 's'} waiting to send',
                      subtitle: 'They go to Finance by themselves when you’re online.'),
                ),
              )),
              // ------------------------------------------------ quick actions (things to do, not modules)
              if (quick.isNotEmpty) ...[
                const SectionTitle('Quick actions'),
                QuickGrid(actions: [for (final a in quick) QuickAction(icon: a.$1, label: a.$2, onTap: () => a.$4(context))]),
              ],
              // ------------------------------------------------ recent activity
              SectionTitle('Recent activity', action: s.can('emp.expenses') ? 'See all' : null,
                  onAction: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen()))),
              if (st.home == null)
                const Glass(child: Loading())
              else if (st.recent.isEmpty)
                const EmptyNote('Your expenses and requests will show here.', icon: Icons.history)
              else
                Glass(
                  padding: kListCard,
                  child: Column(children: [
                    for (final r in st.recent.take(6))
                      GlassRow(
                        leading: IconBubble((r['type'] == 'Expense') ? Icons.receipt_long_outlined : r['type'] == 'Petty cash' ? Icons.account_balance_wallet_outlined : Icons.description_outlined),
                        title: '${r['description'] ?? r['reference']}',
                        subtitle: '${r['type']} · ${niceDate(r['date'] as String?)}',
                        trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                          Text(r['amount'] == null ? '—' : money(r['amount'] as num, r['currency'] as String?), style: TextStyle(fontSize: 15, color: c.inkStrong, fontWeight: FontWeight.w500)),
                          const SizedBox(height: 4),
                          statusPill(context, r['status'] as String?),
                        ]),
                        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) =>
                            r['type'] == 'Expense' ? const ExpensesScreen() : RequestsScreen(kind: r['type'] == 'Petty cash' ? 'petty_cash' : 'general'))),
                      ),
                  ]),
                ),
            ]),
          );
        }),
      ),
    );
  }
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
                    onTap: () => home.read('${n['id']}'),
                  ),
              ]),
            ),
          ],
        ],
      );
    });
  }
}
