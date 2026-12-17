// The bell: notifications live only here. Nothing pops up on screen and the phone shows no alerts;
// the bell's count changes and the list is there when the person opens it.
import 'dart:async';

import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/features/receipts/receipt_model.dart' show niceDate;
import 'package:vantora/ui/theme.dart';

/// The person's notifications (GET /api/notifications), shared by the bell and its list.
class Bell extends ChangeNotifier {
  Bell._();
  static final i = Bell._();

  List<Map<String, dynamic>> items = const [];
  int unread = 0;
  bool loaded = false;
  Timer? _timer;

  Future<void> refresh() async {
    if (!Session.i.signedIn) { items = const []; unread = 0; loaded = false; notifyListeners(); return; }
    try {
      final r = await Api.get('/api/notifications');
      if (r is! Map) return;
      items = [for (final n in (r['items'] as List? ?? const [])) Map<String, dynamic>.from(n as Map)];
      unread = (r['unread'] as num?)?.toInt() ?? 0;
      loaded = true;
      notifyListeners();
    } catch (_) {}
  }

  /// Quietly checks every minute while the app is open (no pop-ups, only the count).
  void start() {
    _timer ??= Timer.periodic(const Duration(minutes: 1), (_) => refresh());
    refresh();
  }

  /// Stops checking (app in the background, or signed out). Signed out: the list is cleared.
  void stop() {
    _timer?.cancel();
    _timer = null;
    if (!Session.i.signedIn) { items = const []; unread = 0; loaded = false; }
  }

  Future<void> markRead(Map<String, dynamic> n) async {
    if (n['read_at'] != null) return;
    n['read_at'] = DateTime.now().toUtc().toIso8601String();
    unread = (unread - 1).clamp(0, 1 << 30);
    notifyListeners();
    try { await Api.post('/api/notifications/${n['id']}/read', const {}); } catch (_) {}
  }

  Future<void> markAllRead() async {
    for (final n in items) { n['read_at'] ??= DateTime.now().toUtc().toIso8601String(); }
    unread = 0;
    notifyListeners();
    try { await Api.post('/api/notifications/read-all', const {}); } catch (_) {}
  }
}

/// The bell button with its unread count.
class BellButton extends StatelessWidget {
  /// Called when a notification about receipts is opened, so the list can reload.
  final VoidCallback? onReceipts;
  const BellButton({super.key, this.onReceipts});

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Bell.i,
        builder: (context, _) {
          final n = Bell.i.unread;
          return IconButton(
            tooltip: n > 0 ? 'Notifications, $n unread' : 'Notifications',
            onPressed: () async {
              final receipts = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const NotificationsScreen()));
              if (receipts == true) onReceipts?.call();
            },
            icon: Badge(
              isLabelVisible: n > 0,
              label: Text(n > 9 ? '9+' : '$n'),
              child: const Icon(Icons.notifications_none_rounded),
            ),
          );
        },
      );
}

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  @override
  void initState() {
    super.initState();
    Bell.i.refresh();
  }

  static IconData _icon(String kind) => switch (kind.split('.').first) {
        'expense' || 'receipt' => Icons.receipt_long_outlined,
        'vehicle' || 'garage' => Icons.directions_car_outlined,
        'device' => Icons.devices_other_outlined,
        'meal' => Icons.restaurant_outlined,
        'request' || 'petty' => Icons.request_page_outlined,
        _ => Icons.notifications_none_rounded,
      };

  static String _ago(String? iso) {
    final d = DateTime.tryParse(iso ?? '')?.toLocal();
    if (d == null) return '';
    final m = DateTime.now().difference(d).inMinutes;
    if (m < 1) return 'Just now';
    if (m < 60) return '$m min ago';
    if (m < 60 * 24) return '${m ~/ 60} h ago';
    if (m < 60 * 24 * 7) return '${m ~/ (60 * 24)} d ago';
    return niceDate(iso);
  }

  Future<void> _open(Map<String, dynamic> n) async {
    await Bell.i.markRead(n);
    final link = '${n['link'] ?? ''}';
    // Receipts and claims are in this app: go back to the receipts list.
    if (mounted && (link.startsWith('/ocr') || link.startsWith('/expenses'))) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return ListenableBuilder(
      listenable: Bell.i,
      builder: (context, _) {
        final items = Bell.i.items;
        return Scaffold(
          appBar: AppBar(
            title: const Text('Notifications'),
            actions: [if (Bell.i.unread > 0) TextButton.icon(onPressed: Bell.i.markAllRead, icon: const Icon(Icons.done_all_rounded, size: 18), label: const Text('Mark all read'))],
          ),
          body: RefreshIndicator(
            onRefresh: Bell.i.refresh,
            child: !Bell.i.loaded
                ? ListView(children: const [Padding(padding: EdgeInsets.only(top: 120), child: Center(child: CircularProgressIndicator()))])
                : items.isEmpty
                    ? ListView(children: [
                        const SizedBox(height: 120),
                        Icon(Icons.notifications_none_rounded, size: 48, color: t.colorScheme.outline),
                        const SizedBox(height: 12),
                        Center(child: Text('You’re all caught up.', style: TextStyle(color: t.colorScheme.onSurfaceVariant))),
                      ])
                    : ListView.separated(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        itemCount: items.length,
                        separatorBuilder: (_, _) => const Divider(height: 1, indent: 72),
                        itemBuilder: (context, i) {
                          final n = items[i];
                          final unread = n['read_at'] == null;
                          return ListTile(
                            onTap: () => _open(n),
                            tileColor: unread ? t.colorScheme.primary.withValues(alpha: .06) : null,
                            leading: CircleAvatar(backgroundColor: t.colorScheme.surfaceContainerHighest, child: Icon(_icon('${n['kind']}'), color: t.colorScheme.primary, size: 20)),
                            title: Text('${n['title']}', style: TextStyle(fontWeight: unread ? FontWeight.w600 : FontWeight.w400)),
                            subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              if ((n['body'] ?? '').toString().isNotEmpty) Text('${n['body']}', maxLines: 2, overflow: TextOverflow.ellipsis),
                              const SizedBox(height: 2),
                              Text(_ago('${n['created_at']}'), style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.outline)),
                            ]),
                            trailing: unread ? Container(width: 9, height: 9, decoration: BoxDecoration(shape: BoxShape.circle, color: Tone.info(context))) : null,
                          );
                        },
                      ),
          ),
        );
      },
    );
  }
}
