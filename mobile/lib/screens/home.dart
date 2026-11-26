// The app shell (floating glass tab bar with a "+" in the middle) and the Home tab.
import 'dart:ui';

import 'package:flutter/material.dart';

import '../api.dart';
import '../glass.dart';
import '../modules.dart';
import '../receipts.dart';
import '../theme.dart';
import 'expenses.dart';
import 'food.dart';
import 'more.dart';
import 'receipts_list.dart';
import 'requests.dart';
import 'scan.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int tab = 0;
  final _unread = ValueNotifier<int>(0);

  @override
  void initState() {
    super.initState();
    Modules.i.load();
    _refreshUnread();
  }

  Future<void> _refreshUnread() async {
    try { _unread.value = (await Api.get('/api/notifications'))['unread'] as int; } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final pages = [
      HomeTab(unread: _unread, onRefreshUnread: _refreshUnread, onTab: (i) => setState(() => tab = i)),
      const AppsTab(),
      ActivityTab(onRead: _refreshUnread),
      const MoreTab(),
    ];
    return Scaffold(
      backgroundColor: Colors.transparent,
      extendBody: true,
      body: IndexedStack(index: tab, children: pages),
      bottomNavigationBar: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
          child: ValueListenableBuilder<int>(
            valueListenable: _unread,
            builder: (_, unread, _) => _TabBar(
              index: tab,
              unread: unread,
              onTap: (i) { setState(() => tab = i); if (i == 2) _refreshUnread(); },
              onPlus: () => showCreateSheet(context),
            ),
          ),
        ),
      ),
    );
  }
}

class _TabBar extends StatelessWidget {
  final int index, unread;
  final void Function(int) onTap;
  final VoidCallback onPlus;
  const _TabBar({required this.index, required this.unread, required this.onTap, required this.onPlus});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    Widget item(int i, IconData icon, IconData active, String label, {bool dot = false}) {
      final on = index == i;
      return Expanded(
        child: InkWell(
          onTap: () => onTap(i),
          borderRadius: BorderRadius.circular(999),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Badge(isLabelVisible: dot, smallSize: 8, backgroundColor: c.error, child: Icon(on ? active : icon, size: 23, color: on ? c.primary : c.ink2)),
              const SizedBox(height: 3),
              Text(label, style: TextStyle(fontSize: 11.5, color: on ? c.primary : c.ink2, fontWeight: on ? FontWeight.w600 : FontWeight.w400)),
            ]),
          ),
        ),
      );
    }

    return ClipRRect(
      borderRadius: BorderRadius.circular(999),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
        child: Container(
          height: 72,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(color: Colors.white.withValues(alpha: .72), borderRadius: BorderRadius.circular(999), border: Border.all(color: const Color(0xE6FFFFFF))),
          child: Row(children: [
            item(0, Icons.home_outlined, Icons.home_rounded, 'Home'),
            item(1, Icons.grid_view_outlined, Icons.grid_view_rounded, 'Modules'),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 6), child: RoundButton(icon: Icons.add, filled: true, size: 54, tooltip: 'Create', onTap: onPlus)),
            item(2, Icons.notifications_none_rounded, Icons.notifications_rounded, 'Activity', dot: unread > 0),
            item(3, Icons.person_outline_rounded, Icons.person_rounded, 'Profile'),
          ]),
        ),
      ),
    );
  }
}

/// "+": the quick ways to start something, only for what the person can do.
void showCreateSheet(BuildContext context) {
  final s = Session.i;
  final c = C.of(context);
  final items = <(IconData, String, String, Widget Function())>[
    if (s.can('emp.receipts', 'create')) (Icons.document_scanner_outlined, 'Scan receipt', 'Photograph receipts; they upload by themselves', () => const ScanPage()),
    if (s.can('emp.expenses', 'create')) (Icons.receipt_long_outlined, 'New expense', 'Claim back money you spent', () => const NewExpenseScreen()),
    if (s.can('emp.petty_cash', 'create')) (Icons.account_balance_wallet_outlined, 'Request petty cash', 'Choose an approver; Finance gives final approval', () => const NewRequestScreen(kind: 'petty_cash')),
    if (s.can('emp.requests', 'create')) (Icons.description_outlined, 'New request', 'Purchase, travel and other requests', () => const NewRequestScreen(kind: 'general')),
    if (s.can('emp.meals', 'create')) (Icons.restaurant_outlined, 'Order lunch', 'For you, a colleague or a guest — today', () => const FoodTab()),
  ];
  showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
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
              onTap: () { Navigator.pop(ctx); Navigator.push(context, MaterialPageRoute(builder: (_) => it.$4())); },
            ),
        ]),
      ),
    ),
  );
}

class HomeTab extends StatefulWidget {
  final ValueNotifier<int> unread;
  final Future<void> Function() onRefreshUnread;
  final void Function(int) onTab;
  const HomeTab({super.key, required this.unread, required this.onRefreshUnread, required this.onTab});
  @override
  State<HomeTab> createState() => _HomeTabState();
}

class _HomeTabState extends State<HomeTab> {
  Map<String, dynamic>? home;
  bool hide = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final h = await Api.get('/api/home');
      if (mounted) setState(() => home = h as Map<String, dynamic>);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    final cards = (home?['cards'] as Map?) ?? const {};
    final recent = (home?['recent'] as List?) ?? const [];
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: () async { await s.refreshMe(); await _load(); await widget.onRefreshUnread(); await Receipts.i.sync(); },
          child: AnimatedBuilder(
            animation: Listenable.merge([Modules.i, Session.i]),
            builder: (context, _) {
              final quick = Modules.i.quick();
              return ListView(padding: const EdgeInsets.fromLTRB(20, 12, 20, 120), children: [
                // ------------------------------------------------ welcome
                Row(children: [
                  Initials(s.name, size: 50),
                  const SizedBox(width: 12),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('Welcome back 👋', style: TextStyle(fontSize: 13, color: c.ink2)),
                    const SizedBox(height: 2),
                    Text(s.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 19, fontWeight: FontWeight.w500, color: c.inkStrong)),
                  ])),
                  ValueListenableBuilder<int>(valueListenable: widget.unread, builder: (_, n, _) =>
                      RoundButton(icon: Icons.notifications_none_rounded, dot: n > 0, tooltip: 'Notifications', onTap: () => widget.onTab(2))),
                ]),
                const SizedBox(height: 22),
                // ------------------------------------------------ balance card
                if (s.can('emp.expenses'))
                  Glass(
                    padding: const EdgeInsets.fromLTRB(18, 16, 16, 16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        const IconBubble(Icons.account_balance_wallet_outlined, size: 36),
                        const SizedBox(width: 10),
                        Expanded(child: Text('Approved this month', style: TextStyle(color: c.ink2, fontSize: 13.5))),
                        RoundButton(icon: Icons.north_east, filled: true, size: 38, tooltip: 'Expenses',
                            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen()))),
                      ]),
                      const SizedBox(height: 26),
                      Row(children: [
                        Amount((cards['approved_month'] as num? ?? 0).toDouble(), hidden: hide),
                        const SizedBox(width: 10),
                        GestureDetector(onTap: () => setState(() => hide = !hide), child: Icon(hide ? Icons.visibility_outlined : Icons.visibility_off_outlined, color: c.ink2, size: 22)),
                      ]),
                      const SizedBox(height: 14),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        Pill('Awaiting reimbursement · ${hide ? '••••' : money(cards['awaiting'] as num?)}', icon: Icons.info_outline),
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
                AnimatedBuilder(
                  animation: Receipts.i,
                  builder: (_, _) => Receipts.i.pending == 0 ? const SizedBox.shrink() : Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: Glass(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                      onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ReceiptsTab())),
                      child: GlassRow(leading: const IconBubble(Icons.cloud_upload_outlined, size: 38), title: '${Receipts.i.pending} receipt${Receipts.i.pending == 1 ? '' : 's'} waiting to sync',
                          subtitle: 'They upload by themselves when you’re online.'),
                    ),
                  ),
                ),
                // ------------------------------------------------ quick actions (modules)
                SectionTitle('Quick actions', action: 'All modules', onAction: () => widget.onTab(1)),
                if (quick.isEmpty)
                  Text('No modules yet. Ask your Company Admin for access.', style: TextStyle(color: c.ink2))
                else
                  SizedBox(
                    height: 100,
                    child: ListView(scrollDirection: Axis.horizontal, children: [
                      for (final m in quick) Padding(padding: const EdgeInsets.only(right: 4), child: QuickAction(icon: m.iconData, label: m.label, onTap: () => openModule(context, m))),
                    ]),
                  ),
                // ------------------------------------------------ recent activity
                SectionTitle('Recent activity', action: s.can('emp.expenses') ? 'See all' : null,
                    onAction: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen()))),
                if (home == null)
                  const Glass(child: SizedBox(height: 120, child: Center(child: CircularProgressIndicator(strokeWidth: 2))))
                else if (recent.isEmpty)
                  const EmptyNote('Your expenses and requests will show here.', icon: Icons.history)
                else
                  Glass(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    child: Column(children: [
                      for (final r in recent.take(6))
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
              ]);
            },
          ),
        ),
      ),
    );
  }
}

/// Activity: the person's notifications.
class ActivityTab extends StatefulWidget {
  final Future<void> Function() onRead;
  const ActivityTab({super.key, required this.onRead});
  @override
  State<ActivityTab> createState() => _ActivityTabState();
}

class _ActivityTabState extends State<ActivityTab> {
  List items = [];
  bool loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try { items = (await Api.get('/api/notifications'))['items'] as List; } catch (_) {}
    if (mounted) setState(() => loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final unread = items.where((n) => n['read_at'] == null).length;
    return GlassPage(
      title: 'Activity',
      trailing: RoundButton(icon: Icons.done_all, tooltip: 'Mark all read', onTap: unread == 0 ? null : () async {
        await Api.post('/api/notifications/read-all', {});
        await _load();
        await widget.onRead();
      }),
      onRefresh: () async { await _load(); await widget.onRead(); },
      children: [
        if (loading) const Padding(padding: EdgeInsets.only(top: 60), child: Center(child: CircularProgressIndicator(strokeWidth: 2)))
        else if (items.isEmpty) const EmptyNote('You’re all caught up.', icon: Icons.notifications_none_rounded)
        else ...[
          if (unread > 0) Padding(padding: const EdgeInsets.fromLTRB(4, 0, 4, 10), child: Text('$unread new', style: TextStyle(color: c.ink2, fontSize: 13))),
          Glass(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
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
                  onTap: () async { await Api.post('/api/notifications/${n['id']}/read', {}); await _load(); await widget.onRead(); },
                ),
            ]),
          ),
        ],
      ],
    );
  }
}
