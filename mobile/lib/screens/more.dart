// Profile, this device (company device management) and sign out.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../receipts.dart';
import '../theme.dart';

const _mdm = MethodChannel('coreops/mdm');

class MoreTab extends StatefulWidget {
  const MoreTab({super.key});
  @override
  State<MoreTab> createState() => _MoreTabState();
}

class _MoreTabState extends State<MoreTab> {
  Map? device;

  @override
  void initState() {
    super.initState();
    _status();
  }

  Future<void> _status() async {
    try { final s = await _mdm.invokeMethod('status'); if (mounted) setState(() => device = s as Map); } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = Session.i;
    final u = s.me?['user'] as Map? ?? {};
    final d = device;
    return Scaffold(
      appBar: AppBar(title: const Text('More')),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 32), children: [
        _box(c, Row(children: [
          CircleAvatar(radius: 26, backgroundColor: c.primaryTint, child: Text(s.name.isEmpty ? '?' : s.name[0], style: TextStyle(fontSize: 22, color: c.primary, fontWeight: FontWeight.w700))),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.name, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: c.inkStrong)),
            Text('${u['email'] ?? ''}', style: TextStyle(color: c.ink2)),
            Text(s.company ?? '', style: TextStyle(color: c.ink3, fontSize: 12)),
          ])),
        ])),
        const SizedBox(height: 16),
        _title(c, 'This device'),
        _box(c, Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (d == null) Text('Checking…', style: TextStyle(color: c.ink2))
          else if (d['deviceOwner'] == true) ...[
            Row(children: [Icon(Icons.verified_user_outlined, color: c.success), const SizedBox(width: 8),
              Expanded(child: Text('Company phone, managed by ${d['company'] ?? 'your company'}', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w600)))]),
            const SizedBox(height: 8),
            Text(d['enrolled'] == true ? 'Enrolled · last check-in ${_ago(d['lastCheckin'] as int)} · checks in every ${d['checkinMinutes']} min' : 'Not enrolled yet. Ask IT for an enrollment code.',
                style: TextStyle(color: c.ink2, fontSize: 13)),
            if (d['tracking'] == true) Padding(padding: const EdgeInsets.only(top: 10), child: Container(padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: c.error.withValues(alpha: .12), borderRadius: BorderRadius.circular(12)),
                child: Text('Lost mode is on. This phone was reported lost and IT is locating it. ${d['lostMessage']}', style: TextStyle(color: c.error)))),
            if (d['lastError'] != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${d['lastError']}', style: TextStyle(color: c.warning, fontSize: 12))),
            const SizedBox(height: 8),
            Row(children: [
              TextButton.icon(onPressed: () async { await _mdm.invokeMethod('checkin'); _status(); }, icon: const Icon(Icons.sync, size: 18), label: const Text('Check in now')),
              if (d['enrolled'] != true) TextButton.icon(onPressed: () => _enroll(context), icon: const Icon(Icons.qr_code, size: 18), label: const Text('Enroll')),
            ]),
          ] else
            Text('Personal or unmanaged phone. CoreOps does not manage this device.', style: TextStyle(color: c.ink2)),
        ])),
        const SizedBox(height: 10),
        _box(c, Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('What CoreOps collects on company phones', style: TextStyle(fontWeight: FontWeight.w600, color: c.inkStrong)),
          const SizedBox(height: 8),
          Text('• Always: model, serial number, IMEI, Android and app version, battery, network type, last check-in.\n'
              '• Location: only if the phone is reported lost and IT starts tracking it — you will see a "Lost mode" notice the whole time.\n'
              '• Never: your messages, photos, calls, browsing or other apps.\n'
              '• The map uses your position only while it is open, on the phone.', style: TextStyle(color: c.ink2, height: 1.5, fontSize: 13)),
        ])),
        const SizedBox(height: 16),
        _title(c, 'App'),
        _box(c, Column(children: [
          AnimatedBuilder(animation: Receipts.i, builder: (_, __) => ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.cloud_sync_outlined),
              title: const Text('Receipts waiting to sync'), trailing: Text('${Receipts.i.pending}'), onTap: () => Receipts.i.sync())),
          ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.dns_outlined), title: const Text('Server'), subtitle: Text(s.server ?? '')),
          ListTile(contentPadding: EdgeInsets.zero, leading: Icon(Icons.logout, color: c.error), title: Text('Sign out', style: TextStyle(color: c.error)),
              onTap: () async {
                final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
                  title: const Text('Sign out?'),
                  content: Text(Receipts.i.pending > 0 ? '${Receipts.i.pending} receipt(s) haven\'t synced yet. They stay on this phone and upload after you sign in again.' : 'You can sign in again with a new code.'),
                  actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sign out'))],
                ));
                if (ok == true) await s.signOut();
              }),
        ])),
      ]),
    );
  }

  Future<void> _enroll(BuildContext context) async {
    final server = TextEditingController(text: Session.i.server ?? ''), code = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Enroll this phone'),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        const Text('Enter the enrollment code from IT (IT Assets → Enroll a phone).'),
        const SizedBox(height: 12),
        TextField(controller: server, decoration: const InputDecoration(labelText: 'Server address')),
        const SizedBox(height: 8),
        TextField(controller: code, decoration: const InputDecoration(labelText: 'Enrollment code')),
      ]),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Enroll'))],
    ));
    if (ok != true) return;
    try {
      await _mdm.invokeMethod('enroll', {'server': server.text.trim(), 'code': code.text.trim()});
    } on PlatformException catch (e) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message ?? 'Enrollment failed.')));
    }
    _status();
  }

  static String _ago(int ms) {
    if (ms == 0) return 'never';
    final d = DateTime.now().difference(DateTime.fromMillisecondsSinceEpoch(ms));
    return d.inMinutes < 1 ? 'just now' : d.inHours < 1 ? '${d.inMinutes} min ago' : d.inDays < 1 ? '${d.inHours} h ago' : '${d.inDays} d ago';
  }

  Widget _title(C c, String t) => Padding(padding: const EdgeInsets.fromLTRB(4, 0, 4, 8), child: Text(t, style: TextStyle(color: c.ink2, fontWeight: FontWeight.w600, fontSize: 13)));
  // Material (not a coloured box) so list rows inside show their tap ripple.
  Widget _box(C c, Widget child) => Material(color: c.surface, borderRadius: BorderRadius.circular(20), child: Padding(padding: const EdgeInsets.all(16), child: child));
}
