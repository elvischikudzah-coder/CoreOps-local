// Profile, this device (company device management) and sign out.
import 'package:coreops/features/modules/view/workspace.dart';
import 'package:coreops/features/modules/bloc/modules_cubit.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter/material.dart';

import 'package:coreops/core/offline/offline_store.dart';
import 'package:coreops/core/offline/storage.dart';
import 'package:coreops/features/appearance/view/appearance_screen.dart';

import 'package:coreops/features/modules/view/customise_tabs.dart';
import 'package:flutter/services.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/features/receipts/data/receipt_store.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/auth/view/signin.dart';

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
    return AnimatedBuilder(
      animation: s,
      builder: (context, _) => GlassPage(
        title: 'Profile',
        children: [
          Glass(child: Column(children: [
            Initials(s.name, size: 72),
            const SizedBox(height: 12),
            Text(s.name, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w500, color: c.inkStrong)),
            const SizedBox(height: 2),
            Text('${u['email'] ?? ''}', style: TextStyle(color: c.ink2)),
            const SizedBox(height: 10),
            Pill(s.company ?? 'CoreOps', icon: Icons.apartment_outlined),
          ])),
          const SectionTitle('Security'),
          Glass(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4), child: Column(children: [
            FutureBuilder<bool>(
              future: canUseBiometrics(),
              builder: (_, snap) => SwitchListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                secondary: const IconBubble(Icons.fingerprint, size: 40),
                title: const Text('Unlock with fingerprint or face'),
                subtitle: Text(snap.data == false ? 'Not set up on this phone' : 'Asked when you open CoreOps', style: TextStyle(color: c.ink2, fontSize: 12)),
                value: s.biometric && snap.data == true,
                onChanged: snap.data == true ? (v) => s.setBiometric(v) : null,
              ),
            ),
            GlassRow(leading: const IconBubble(Icons.password, size: 40), title: 'Change password', trailing: Icon(Icons.chevron_right, color: c.ink3),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const _ChangePassword()))),
            if (context.read<ModulesCubit>().state.workspaces.length > 1)
              GlassRow(leading: const IconBubble(Icons.swap_horiz_rounded, size: 40), title: 'Switch workspace',
                  subtitle: 'Now: ${workspaceOf(context.read<ModulesCubit>().state.current).$1}', trailing: Icon(Icons.chevron_right, color: c.ink3),
                  onTap: () { context.read<ModulesCubit>().clearWorkspace(); Navigator.of(context).popUntil((r) => r.isFirst); }),
            GlassRow(leading: const IconBubble(Icons.view_carousel_outlined, size: 40), title: 'Tab bar', subtitle: 'Order and hide modules', trailing: Icon(Icons.chevron_right, color: c.ink3),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const CustomiseTabsScreen()))),
            GlassRow(leading: const IconBubble(Icons.palette_outlined, size: 40), title: 'Appearance', subtitle: 'Style, glass and transparency', trailing: Icon(Icons.chevron_right, color: c.ink3),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const AppearanceScreen()))),
          ])),
          const SectionTitle('This phone'),
          const _StorageCard(),
          const SizedBox(height: Space.gap),
          Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (d == null) Text('Checking…', style: TextStyle(color: c.ink2))
            else if (d['deviceOwner'] == true) ...[
              Row(children: [Icon(Icons.verified_user_outlined, color: c.success), const SizedBox(width: 8),
                Expanded(child: Text('Company phone, managed by ${d['company'] ?? 'your company'}', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w500)))]),
              const SizedBox(height: 8),
              Text(d['enrolled'] == true ? 'Enrolled · last check-in ${_ago(d['lastCheckin'] as int)} · every ${d['checkinMinutes']} min' : 'Not enrolled yet. Ask IT for an enrollment code.',
                  style: TextStyle(color: c.ink2, fontSize: 13)),
              if (d['tracking'] == true) Padding(padding: const EdgeInsets.only(top: 10), child: Pill('Lost mode is on: IT is locating this phone', color: c.error, icon: Icons.location_searching)),
              const SizedBox(height: 8),
              Wrap(spacing: 8, children: [
                TextButton.icon(onPressed: () async { await _mdm.invokeMethod('checkin'); _status(); }, icon: const Icon(Icons.sync, size: 18), label: const Text('Check in now')),
                if (d['enrolled'] != true) TextButton.icon(onPressed: () => _enroll(context), icon: const Icon(Icons.qr_code, size: 18), label: const Text('Enroll')),
              ]),
            ] else
              Text('Personal phone. CoreOps doesn’t manage it.', style: TextStyle(color: c.ink2)),
            ExpansionTile(
              tilePadding: EdgeInsets.zero, shape: const Border(), collapsedShape: const Border(),
              title: Text('What CoreOps collects on company phones', style: TextStyle(fontSize: 13.5, color: c.inkStrong)),
              children: [Text('• Always: model, serial number, IMEI, Android and app version, battery, network, last check-in.\n'
                  '• Location: only if the phone is reported lost and IT starts tracking it — you’ll see a "Lost mode" notice the whole time.\n'
                  '• Never: your messages, photos, calls, browsing or other apps.\n'
                  '• The map uses your position only while it is open, on the phone.', style: TextStyle(color: c.ink2, height: 1.5, fontSize: 12.5))],
            ),
          ])),
          const SectionTitle('App'),
          Glass(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4), child: Column(children: [
            AnimatedBuilder(animation: Receipts.i, builder: (_, _) => GlassRow(leading: const IconBubble(Icons.cloud_sync_outlined, size: 40), title: 'Receipts waiting to send',
                trailing: Text('${Receipts.i.pending}', style: TextStyle(color: c.inkStrong)), onTap: () => Receipts.i.sync())),
            GlassRow(leading: const IconBubble(Icons.dns_outlined, size: 40), title: 'Server', subtitle: s.server ?? ''),
            GlassRow(leading: IconBubble(Icons.logout, size: 40, color: c.error), title: 'Sign out', onTap: () async {
              final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
                title: const Text('Sign out?'),
                content: Text(Receipts.i.pending > 0 ? '${Receipts.i.pending} receipt(s) haven’t synced yet. They stay on this phone and upload after you sign in again.' : 'You can sign in again any time.'),
                actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sign out'))],
              ));
              if (ok == true) await s.signOut();
            }),
          ])),
        ],
      ),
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
      if (context.mounted) toast(context, e.message ?? 'Enrollment failed.', tone: ToastTone.error);
    }
    _status();
  }

  static String _ago(int ms) {
    if (ms == 0) return 'never';
    final d = DateTime.now().difference(DateTime.fromMillisecondsSinceEpoch(ms));
    return d.inMinutes < 1 ? 'just now' : d.inHours < 1 ? '${d.inMinutes} min ago' : d.inDays < 1 ? '${d.inHours} h ago' : '${d.inDays} d ago';
  }

}

class _ChangePassword extends StatefulWidget {
  const _ChangePassword();
  @override
  State<_ChangePassword> createState() => _ChangePasswordState();
}

class _ChangePasswordState extends State<_ChangePassword> {
  final current = TextEditingController(), next = TextEditingController();
  bool busy = false;

  Future<void> _save() async {
    if (next.text.length < 10 || !next.text.contains(RegExp(r'[A-Za-z]')) || !next.text.contains(RegExp(r'\d'))) {
      toast(context, 'Use at least 10 characters with letters and numbers.');
      return;
    }
    setState(() => busy = true);
    try {
      await Session.i.changePassword(current.text, next.text);
      if (mounted) { toast(context, 'Password changed. Your other sign-ins were ended.'); Navigator.pop(context); }
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => GlassPage(title: 'Password', padding: const EdgeInsets.fromLTRB(20, 0, 20, 40), children: [
        Glass(child: Column(children: [
          TextField(controller: current, obscureText: true, decoration: const InputDecoration(labelText: 'Current password', prefixIcon: Icon(Icons.lock_clock_outlined))),
          const SizedBox(height: 12),
          TextField(controller: next, obscureText: true, decoration: const InputDecoration(labelText: 'New password', prefixIcon: Icon(Icons.lock_outline))),
        ])),
        const SizedBox(height: 20),
        FilledButton(onPressed: busy ? null : _save, child: const Text('Change password')),
      ]);
}


/// Space CoreOps uses on this device, and "Free up space" (sent receipts, cache, temporary files).
class _StorageCard extends StatefulWidget {
  const _StorageCard();
  @override
  State<_StorageCard> createState() => _StorageCardState();
}

class _StorageCardState extends State<_StorageCard> {
  (int, int, int)? use;
  bool busy = false;
  @override
  void initState() { super.initState(); _load(); }
  Future<void> _load() async { final u = await DeviceStorage.usage(); if (mounted) setState(() => use = u); }
  Future<void> _free() async {
    setState(() => busy = true);
    await Receipts.i.tidy(everythingSent: true);
    await ReadCache.clear();
    await DeviceStorage.clearTemp();
    await _load();
    if (mounted) { setState(() => busy = false); toast(context, 'Space freed. Receipts not sent yet were kept.'); }
  }
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final u = use;
    return Glass(child: Row(children: [
      const IconBubble(Icons.sd_storage_outlined, size: 40),
      const SizedBox(width: 12),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(u == null ? 'Storage on this phone' : 'CoreOps uses ${DeviceStorage.human(u.$1 + u.$2 + u.$3)}', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w500)),
        Text(u == null ? 'Checking…' : 'Receipts ${DeviceStorage.human(u.$1)} · offline pages ${DeviceStorage.human(u.$2)} · temporary ${DeviceStorage.human(u.$3)}', style: TextStyle(color: c.ink2, fontSize: 12)),
        Text('Sent receipts leave the phone after 14 days; they stay in CoreOps.', style: TextStyle(color: c.ink3, fontSize: 11.5)),
      ])),
      TextButton(onPressed: busy ? null : _free, child: Text(busy ? 'Freeing…' : 'Free up space')),
    ]));
  }
}
