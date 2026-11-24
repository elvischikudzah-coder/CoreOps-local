import 'package:flutter/material.dart';

import '../api.dart';
import '../logo.dart';
import '../receipts.dart';
import '../theme.dart';
import 'food.dart';
import 'map.dart';
import 'more.dart';
import 'receipts_list.dart';
import 'scan.dart';

/// Bottom navigation: tabs appear only for what the person can use (server permissions).
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    final s = Session.i;
    final tabs = <(String, IconData, Widget)>[
      ('Home', Icons.home_outlined, HomeTab(onGo: (i) => setState(() => tab = i))),
      if (s.can('emp.receipts', 'create')) ('Receipts', Icons.receipt_long_outlined, const ReceiptsTab()),
      if (s.can('emp.meals')) ('Food', Icons.restaurant_outlined, const FoodTab()),
      if (s.can('ops.map')) ('Map', Icons.map_outlined, const MapTab()),
      ('More', Icons.more_horiz, const MoreTab()),
    ];
    if (tab >= tabs.length) tab = 0;
    return Scaffold(
      body: IndexedStack(index: tab, children: [for (final t in tabs) t.$3]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: [for (final t in tabs) NavigationDestination(icon: Icon(t.$2), label: t.$1)],
      ),
    );
  }
}

class HomeTab extends StatefulWidget {
  final void Function(int) onGo;
  const HomeTab({super.key, required this.onGo});
  @override
  State<HomeTab> createState() => _HomeTabState();
}

class _HomeTabState extends State<HomeTab> {
  Map<String, dynamic>? profile;
  List vehicles = [];
  int unread = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final p = await Api.get('/api/me/profile');
      final n = await Api.get('/api/notifications');
      List v = [];
      if (Session.i.can('emp.vehicle')) v = (await Api.get('/api/my-vehicle'))['items'] as List;
      if (mounted) setState(() { profile = p['profile'] as Map<String, dynamic>?; unread = n['unread'] as int; vehicles = v; });
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    final first = s.name.split(' ').first;
    final hour = DateTime.now().hour;
    return Scaffold(
      backgroundColor: c.frame,
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () async { await s.refreshMe(); await _load(); await Receipts.i.sync(); },
          child: ListView(padding: const EdgeInsets.fromLTRB(20, 12, 20, 24), children: [
            Row(children: [
              const CoreOpsMark(size: 36),
              const SizedBox(width: 10),
              Expanded(child: Text(s.company ?? 'CoreOps', style: TextStyle(color: c.ink2, fontSize: 13))),
              IconButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const NotificationsPage())).then((_) => _load()),
                  icon: Badge(isLabelVisible: unread > 0, label: Text('$unread'), child: const Icon(Icons.notifications_none))),
            ]),
            const SizedBox(height: 16),
            Text('${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, $first', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: c.inkStrong)),
            const SizedBox(height: 18),
            FuelCard(name: s.name, number: profile?['employee_number'] as String?, company: s.company ?? '', vehicle: vehicles.isEmpty ? null : vehicles.first['registration'] as String?),
            const SizedBox(height: 22),
            AnimatedBuilder(
              animation: Receipts.i,
              builder: (_, __) => Receipts.i.pending == 0 ? const SizedBox.shrink() : Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: _Tile(icon: Icons.cloud_upload_outlined, title: '${Receipts.i.pending} receipt${Receipts.i.pending == 1 ? '' : 's'} waiting to sync',
                    text: 'They upload by themselves when you have internet.', onTap: () => widget.onGo(1)),
              ),
            ),
            Text('Quick actions', style: TextStyle(fontWeight: FontWeight.w600, color: c.inkStrong)),
            const SizedBox(height: 10),
            GridView.count(crossAxisCount: 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), crossAxisSpacing: 12, mainAxisSpacing: 12, childAspectRatio: 1.5, children: [
              if (s.can('emp.receipts', 'create'))
                _Action(icon: Icons.document_scanner_outlined, label: 'Scan receipt', onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanPage()))),
              if (s.can('emp.meals', 'create')) _Action(icon: Icons.restaurant_outlined, label: 'Order food', onTap: () => widget.onGo(_index('Food'))),
              if (s.can('ops.map')) _Action(icon: Icons.near_me_outlined, label: 'Nearest location', onTap: () => widget.onGo(_index('Map'))),
              _Action(icon: Icons.phone_android_outlined, label: 'This device', onTap: () => widget.onGo(_index('More'))),
            ]),
          ]),
        ),
      ),
    );
  }

  int _index(String label) {
    final s = Session.i;
    final order = ['Home', if (s.can('emp.receipts', 'create')) 'Receipts', if (s.can('emp.meals')) 'Food', if (s.can('ops.map')) 'Map', 'More'];
    return order.indexOf(label).clamp(0, order.length - 1);
  }
}

/// Black fuel card in the REDAN style (company fuel card): name, employee number, vehicle.
class FuelCard extends StatelessWidget {
  final String name, company;
  final String? number, vehicle;
  const FuelCard({super.key, required this.name, required this.company, this.number, this.vehicle});

  @override
  Widget build(BuildContext context) {
    return AspectRatio(
      aspectRatio: 1.586, // ID-1 card
      child: Container(
        padding: const EdgeInsets.fromLTRB(22, 20, 22, 18),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF2A2A2E), Color(0xFF0B0B0D), Color(0xFF1A1A1D)]),
          boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 24, offset: Offset(0, 10))],
          border: Border.all(color: const Color(0x22FFFFFF)),
        ),
        child: Stack(children: [
          Positioned(right: -30, top: -40, child: Container(width: 160, height: 160, decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: .03)))),
          Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('FUEL CARD', style: TextStyle(color: Color(0xFF9A9AA6), fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w600)),
              const Spacer(),
              Text(company.toUpperCase(), style: const TextStyle(color: Color(0xFF9A9AA6), fontSize: 10, letterSpacing: 1.2)),
            ]),
            const Spacer(),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              Container(width: 40, height: 30, decoration: BoxDecoration(borderRadius: BorderRadius.circular(6),
                  gradient: const LinearGradient(colors: [Color(0xFFE8D9A8), Color(0xFFB89B5E), Color(0xFFE4D3A0)])),
                  child: CustomPaint(painter: _Chip())),
              const SizedBox(width: 10),
              const Icon(Icons.play_arrow_rounded, color: Colors.white70, size: 14),
              const Spacer(),
              const Text('REDAN', style: TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800, letterSpacing: 6)),
            ]),
            const Spacer(),
            Text(name.toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 15, letterSpacing: 1.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            Row(children: [
              Text(number == null ? 'EMPLOYEE' : 'EMP $number', style: const TextStyle(color: Color(0xFFB0B0BC), fontSize: 12, letterSpacing: 1.5, fontFamily: 'monospace')),
              const Spacer(),
              if (vehicle != null) Text(vehicle!, style: const TextStyle(color: Color(0xFFB0B0BC), fontSize: 12, letterSpacing: 1.5, fontFamily: 'monospace')),
            ]),
          ]),
        ]),
      ),
    );
  }
}

class _Chip extends CustomPainter {
  @override
  void paint(Canvas canvas, Size s) {
    final p = Paint()..color = const Color(0x55000000)..strokeWidth = 1..style = PaintingStyle.stroke;
    canvas.drawLine(Offset(s.width * .33, 0), Offset(s.width * .33, s.height), p);
    canvas.drawLine(Offset(s.width * .66, 0), Offset(s.width * .66, s.height), p);
    canvas.drawLine(Offset(0, s.height / 2), Offset(s.width, s.height / 2), p);
  }

  @override
  bool shouldRepaint(_) => false;
}

class _Action extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  const _Action({required this.icon, required this.label, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Material(
      color: c.surface,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Container(padding: const EdgeInsets.all(8), decoration: BoxDecoration(color: c.primaryTint, borderRadius: BorderRadius.circular(12)), child: Icon(icon, color: c.primary, size: 20)),
            Text(label, style: TextStyle(fontWeight: FontWeight.w600, color: c.inkStrong)),
          ]),
        ),
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  final IconData icon;
  final String title, text;
  final VoidCallback? onTap;
  const _Tile({required this.icon, required this.title, required this.text, this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Material(
      color: c.surface,
      borderRadius: BorderRadius.circular(18),
      child: ListTile(onTap: onTap, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          leading: Icon(icon, color: c.primary), title: Text(title, style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w600, fontSize: 14)),
          subtitle: Text(text, style: TextStyle(color: c.ink2, fontSize: 12))),
    );
  }
}

class NotificationsPage extends StatefulWidget {
  const NotificationsPage({super.key});
  @override
  State<NotificationsPage> createState() => _NotificationsPageState();
}

class _NotificationsPageState extends State<NotificationsPage> {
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
    return Scaffold(
      appBar: AppBar(title: const Text('Notifications'), actions: [
        TextButton(onPressed: () async { await Api.post('/api/notifications/read-all', {}); _load(); }, child: const Text('Mark all read')),
      ]),
      body: loading ? const Center(child: LogoLoader(size: 48)) : items.isEmpty ? Center(child: Text("You're all caught up.", style: TextStyle(color: c.ink2))) : ListView.separated(
        itemCount: items.length,
        separatorBuilder: (_, __) => Divider(height: 1, color: c.line),
        itemBuilder: (_, i) {
          final n = items[i] as Map;
          return ListTile(
            tileColor: n['read_at'] == null ? c.primaryTint.withValues(alpha: .4) : null,
            title: Text(n['title'] as String, style: TextStyle(fontWeight: n['read_at'] == null ? FontWeight.w600 : FontWeight.w400, color: c.inkStrong)),
            subtitle: Text(n['body'] as String? ?? '', style: TextStyle(color: c.ink2)),
            onTap: () async { await Api.post('/api/notifications/${n['id']}/read', {}); _load(); },
          );
        },
      ),
    );
  }
}
