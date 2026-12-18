// Receipts: every receipt of mine (and those I added for colleagues), newest first, by month.
// Add one with the camera, from the gallery or from files; the server reads it in the background
// and the list follows the reading until it's done. Open one to check and confirm it.
import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/offline/offline_store.dart';
import 'package:vantora/features/notifications/bell.dart';
import 'package:vantora/features/receipts/receipt_detail.dart';
import 'package:vantora/features/receipts/receipt_model.dart';
import 'package:vantora/ui/theme.dart';

enum _Show { all, check, waiting, approved }

class ReceiptsScreen extends StatefulWidget {
  const ReceiptsScreen({super.key});
  @override
  State<ReceiptsScreen> createState() => _ReceiptsScreenState();
}

class _ReceiptsScreenState extends State<ReceiptsScreen> with WidgetsBindingObserver {
  List<Receipt>? items;
  String? error;
  bool adding = false;
  _Show show = _Show.all;
  Timer? _follow;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    Outbox.i.addListener(_changed);
    Outbox.i.load().then((_) => _sendWaiting());
    load();
    Bell.i.start();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    Outbox.i.removeListener(_changed);
    _follow?.cancel();
    Bell.i.stop();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) { _sendWaiting(); load(); Bell.i.start(); }
    if (s == AppLifecycleState.paused) Bell.i.stop();
  }

  void _changed() { if (mounted) setState(() {}); }

  Future<void> _sendWaiting() async {
    if (Outbox.i.waiting == 0) return;
    final sent = await Outbox.i.flush();
    if (sent > 0) load();
  }

  Future<void> load() async {
    try {
      final r = await Api.get('/api/receipts');
      final list = [for (final x in (r['items'] as List? ?? const [])) Receipt(Map<String, dynamic>.from(x as Map))];
      if (!mounted) return;
      setState(() { items = list; error = null; });
      if (Outbox.i.waiting > 0 && !Outbox.i.sending) _sendWaiting();
      // While the server is reading receipts, follow its progress.
      _follow?.cancel();
      if (list.any((x) => x.reading)) _follow = Timer(const Duration(seconds: 4), load);
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = 'Vantora sent something this app can’t read. Pull down to try again.');
    }
  }

  // ------------------------------------------------------------------ adding

  Future<void> _add() async {
    final how = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
        for (final (icon, label, key) in const [
          (Icons.photo_camera_outlined, 'Take a photo', 'camera'),
          (Icons.photo_library_outlined, 'From the gallery', 'gallery'),
          (Icons.folder_open_outlined, 'From files (photos or PDF)', 'files'),
        ])
          ListTile(leading: Icon(icon), title: Text(label), onTap: () => Navigator.pop(ctx, key)),
        const SizedBox(height: 8),
      ])),
    );
    if (how == null) return;
    final files = <File>[];
    try {
      final picker = ImagePicker();
      if (how == 'camera') {
        final x = await picker.pickImage(source: ImageSource.camera, imageQuality: 85, maxWidth: 2400);
        if (x != null) files.add(File(x.path));
      } else if (how == 'gallery') {
        files.addAll((await picker.pickMultiImage(imageQuality: 85, maxWidth: 2400)).map((x) => File(x.path)));
      } else {
        final r = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['jpg', 'jpeg', 'png', 'pdf']);
        files.addAll(r.where((f) => f.path != null).map((f) => File(f.path!)));
      }
    } catch (_) {
      if (mounted) toast(context, 'Vantora can’t open the camera or your files. Allow it in the phone’s settings.', error: true);
      return;
    }
    if (files.isEmpty) return;
    await _send(files);
  }

  Future<void> _send(List<File> files) async {
    setState(() => adding = true);
    var sent = 0, queued = 0;
    String? problem;
    for (final f in files) {
      if (await f.length() > 10 * 1024 * 1024) { problem = 'A file is over 10 MB and was skipped.'; continue; }
      try {
        final r = await Api.uploadOrQueue('/api/receipts', files: {'file': f});
        if (r is Map && r['queued'] == true) { queued++; } else { sent++; }
      } on ApiError catch (e) {
        problem = e.message;
      }
    }
    if (!mounted) return;
    setState(() => adding = false);
    final n = sent + queued;
    if (n > 0) {
      toast(context, queued > 0
          ? '$n receipt${n == 1 ? '' : 's'} saved on this phone. ${queued == 1 ? 'It goes' : 'They go'} when you’re back online.'
          : '$n receipt${n == 1 ? '' : 's'} added. Vantora is reading ${n == 1 ? 'it' : 'them'} now.');
    }
    if (problem != null) toast(context, problem, error: true);
    load();
  }

  // ------------------------------------------------------------------ screen

  bool _shown(Receipt r) => switch (show) {
        _Show.all => true,
        _Show.check => r.needsMe,
        _Show.waiting => r.waiting,
        _Show.approved => r.approved,
      };

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final list = (items ?? const <Receipt>[]).where(_shown).toList();
    final toCheck = (items ?? const <Receipt>[]).where((r) => r.needsMe && !r.reading).length;
    // Grouped by the month on the receipt, newest first.
    list.sort((a, b) => b.day.compareTo(a.day));
    final groups = <String, List<Receipt>>{};
    for (final r in list) {
      (groups['${months[r.day.month - 1]} ${r.day.year}'] ??= []).add(r);
    }
    final failed = Outbox.i.items.where((x) => x.error != null).toList();
    return Scaffold(
      appBar: AppBar(
        title: const Text('Receipts'),
        actions: [BellButton(onReceipts: load), IconButton(tooltip: 'Account', onPressed: _account, icon: CircleAvatar(radius: 16, child: Text(_initials(Session.i.name), style: const TextStyle(fontSize: 13))))],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: adding ? null : _add,
        icon: adding ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.4)) : const Icon(Icons.add_a_photo_outlined),
        label: Text(adding ? 'Sending…' : 'Add receipt'),
      ),
      body: RefreshIndicator(
        onRefresh: () async { await _sendWaiting(); await load(); },
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 100),
          children: [
            if (Outbox.i.waiting > 0) Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Card(child: ListTile(
                leading: Icon(Icons.cloud_upload_outlined, color: Tone.warning(context)),
                title: Text('${Outbox.i.waiting} waiting to send'),
                subtitle: const Text('They go by themselves when you’re online.'),
                trailing: TextButton(onPressed: _sendWaiting, child: const Text('Send now')),
              )),
            ),
            for (final f in failed) Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Card(
                color: t.colorScheme.errorContainer.withValues(alpha: .5),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Icon(Icons.error_outline_rounded, color: t.colorScheme.error),
                      const SizedBox(width: 10),
                      Expanded(child: Text('${f.label} wasn’t sent', style: const TextStyle(fontWeight: FontWeight.w600))),
                    ]),
                    const SizedBox(height: 4),
                    Text('Vantora said: ${f.error}'),
                    Row(mainAxisAlignment: MainAxisAlignment.end, children: [
                      TextButton(onPressed: () => _discard(f), child: const Text('Discard')),
                      TextButton(onPressed: () async { if (await Outbox.i.retry(f) > 0) load(); }, child: const Text('Try again')),
                    ]),
                  ]),
                ),
              ),
            ),
            if (Api.offline) Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Card(
                color: Tone.warning(context).withValues(alpha: .15),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Icon(Icons.cloud_off_outlined, color: Tone.warning(context)),
                      const SizedBox(width: 10),
                      const Expanded(child: Text('Can’t reach Vantora', style: TextStyle(fontWeight: FontWeight.w600))),
                    ]),
                    const SizedBox(height: 4),
                    Text('Showing the copy saved on this phone. Vantora isn’t answering at ${Session.i.server}. If its address changed, update it here.'),
                    Row(mainAxisAlignment: MainAxisAlignment.end, children: [
                      TextButton(onPressed: load, child: const Text('Try again')),
                      TextButton(onPressed: _changeServer, child: const Text('Change address')),
                    ]),
                  ]),
                ),
              ),
            ),
            _Tabs(
              value: show,
              onChanged: (s) => setState(() => show = s),
              tabs: [(_Show.all, 'All', 0), (_Show.check, 'To check', toCheck), (_Show.waiting, 'Waiting', 0), (_Show.approved, 'Approved', 0)],
            ),
            const SizedBox(height: 12),
            if (items == null && error == null)
              const Padding(padding: EdgeInsets.only(top: 80), child: Center(child: CircularProgressIndicator()))
            else if (items == null)
              _Empty(icon: Icons.cloud_off_outlined, text: error!, action: ('Try again', load))
            else if (list.isEmpty)
              _Empty(icon: Icons.receipt_long_outlined, text: show == _Show.all ? 'No receipts yet. Tap Add receipt to photograph one.' : 'Nothing here.')
            else
              for (final g in groups.entries) ...[
                Padding(padding: const EdgeInsets.fromLTRB(4, 8, 4, 8), child: Text(g.key, style: t.textTheme.titleSmall?.copyWith(color: t.colorScheme.onSurfaceVariant, fontWeight: FontWeight.w600))),
                Card(child: Column(children: [
                  for (final (i, r) in g.value.indexed) ...[
                    if (i > 0) Divider(height: 1, indent: 84, color: t.colorScheme.outlineVariant.withValues(alpha: .5)),
                    _Row(r: r, onTap: () => _open(r)),
                  ],
                ])),
                const SizedBox(height: 8),
              ],
          ],
        ),
      ),
    );
  }

  Future<void> _open(Receipt r) async {
    final changed = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => ReceiptDetail(r: r)));
    if (changed == true) load();
  }

  /// Points the app at a new Vantora address, staying signed in.
  Future<void> _changeServer() async {
    final field = TextEditingController(text: Session.i.server ?? '');
    String? problem;
    var busy = false;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, set) => AlertDialog(
        title: const Text('Vantora address'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('Use the address shown on the Vantora sign-in code screen, for example https://192.168.1.80:8080.'),
          const SizedBox(height: 12),
          TextField(controller: field, keyboardType: TextInputType.url, autocorrect: false, decoration: InputDecoration(labelText: 'Address', errorText: problem, errorMaxLines: 3)),
        ]),
        actions: [
          TextButton(onPressed: busy ? null : () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: busy ? null : () async {
              set(() { busy = true; problem = null; });
              try {
                await Session.i.changeServer(field.text);
                if (ctx.mounted) Navigator.pop(ctx, true);
              } on ApiError catch (e) {
                set(() { busy = false; problem = e.offline ? 'Vantora isn’t answering at that address. Check it and that this phone is on the same Wi-Fi.' : e.status == 401 ? 'That Vantora doesn’t know this sign-in. Sign out and sign in there instead.' : e.message; });
              }
            },
            child: Text(busy ? 'Checking…' : 'Save'),
          ),
        ],
      )),
    );
    if (ok == true && mounted) { toast(context, 'Connected to ${Session.i.server}.'); load(); }
  }

  Future<void> _discard(OutboxItem f) async {
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Discard it?'),
      content: Text('${f.label} from ${niceDate(f.created.toIso8601String())} is deleted from this phone and never sent.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep')),
        TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Discard')),
      ],
    ));
    if (ok == true) await Outbox.i.discard(f);
  }

  /// Signing out deletes what's saved on this phone and not sent yet, so ask first.
  Future<void> _signOut() async {
    final n = Outbox.i.items.length;
    if (n > 0) {
      final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
        title: const Text('Sign out?'),
        content: Text('$n ${n == 1 ? 'change hasn’t' : 'changes haven’t'} been sent to Vantora yet. Signing out deletes ${n == 1 ? 'it' : 'them'} from this phone.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: Text('Sign out anyway', style: TextStyle(color: Theme.of(ctx).colorScheme.error))),
        ],
      ));
      if (ok != true) return;
    }
    await Session.i.signOut();
  }

  void _account() => showModalBottomSheet(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: CircleAvatar(child: Text(_initials(Session.i.name))), title: Text(Session.i.name), subtitle: Text(Session.i.company ?? '')),
          ListTile(
            leading: const Icon(Icons.dns_outlined),
            title: const Text('Vantora address'),
            subtitle: Text(Session.i.server ?? ''),
            trailing: const Icon(Icons.edit_outlined, size: 20),
            onTap: () { Navigator.pop(ctx); _changeServer(); },
          ),
          ListTile(
            leading: Icon(Icons.logout_rounded, color: Theme.of(ctx).colorScheme.error),
            title: Text('Sign out', style: TextStyle(color: Theme.of(ctx).colorScheme.error)),
            onTap: () { Navigator.pop(ctx); _signOut(); },
          ),
          const SizedBox(height: 8),
        ])),
      );
}

String _initials(String name) {
  final p = name.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).toList();
  if (p.isEmpty) return '?';
  return (p.first[0] + (p.length > 1 ? p.last[0] : '')).toUpperCase();
}

class _Row extends StatelessWidget {
  final Receipt r;
  final VoidCallback onTap;
  const _Row({required this.r, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final sub = [niceDate(r.date), if (r.forName != null) 'On behalf of ${r.forName}', if (r.addedBy != null) 'Uploaded by ${r.addedBy} for you'].where((s) => s.isNotEmpty).join(' · ');
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Container(
              width: 56, height: 70, color: t.colorScheme.surfaceContainerHighest,
              child: r.isPdf ? Icon(Icons.picture_as_pdf_outlined, color: t.colorScheme.onSurfaceVariant) : serverImage(r.thumbPath, cacheWidth: 160),
            ),
          ),
          const SizedBox(width: 16),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(r.reading ? 'Reading…' : r.shop, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w600))),
              const SizedBox(width: 8),
              Text(r.amountText, style: t.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w600)),
            ]),
            if (sub.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant))),
            const SizedBox(height: 6),
            Wrap(spacing: 6, runSpacing: 4, children: [
              r.chip(context),
              if (r.duplicate) StatusChip('Possible duplicate', color: Tone.warning(context), icon: Icons.copy_all_rounded),
              if (r.checkValues) StatusChip('Check values', color: Tone.error(context), icon: Icons.warning_amber_rounded),
            ]),
          ])),
        ]),
      ),
    );
  }
}

class _Empty extends StatelessWidget {
  final IconData icon;
  final String text;
  final (String, VoidCallback)? action;
  const _Empty({required this.icon, required this.text, this.action});
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 72),
      child: Column(children: [
        Icon(icon, size: 48, color: t.colorScheme.outline),
        const SizedBox(height: 12),
        Text(text, textAlign: TextAlign.center, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
        if (action != null) Padding(padding: const EdgeInsets.only(top: 12), child: TextButton(onPressed: action!.$2, child: Text(action!.$1))),
      ]),
    );
  }
}

/// The filters: four equal tabs across the full width, so none is cut off at the edge.
class _Tabs extends StatelessWidget {
  final _Show value;
  final ValueChanged<_Show> onChanged;
  final List<(_Show, String, int)> tabs;
  const _Tabs({required this.value, required this.onChanged, required this.tabs});

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      height: 44,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(color: cs.surfaceContainerHighest.withValues(alpha: .6), borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        for (final (s, label, count) in tabs)
          Expanded(
            child: Semantics(
              selected: s == value,
              button: true,
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => onChanged(s),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: s == value ? cs.surface : Colors.transparent,
                    borderRadius: BorderRadius.circular(10),
                    boxShadow: s == value ? [BoxShadow(color: Colors.black.withValues(alpha: .12), blurRadius: 4, offset: const Offset(0, 1))] : null,
                  ),
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Text(label, maxLines: 1, style: TextStyle(fontSize: 13.5, fontWeight: s == value ? FontWeight.w600 : FontWeight.w500, color: s == value ? cs.onSurface : cs.onSurfaceVariant)),
                      if (count > 0) ...[
                        const SizedBox(width: 5),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                          decoration: BoxDecoration(color: Tone.warning(context), borderRadius: BorderRadius.circular(99)),
                          child: Text('$count', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Colors.white)),
                        ),
                      ],
                    ]),
                  ),
                ),
              ),
            ),
          ),
      ]),
    );
  }
}
