// Receipt gallery: every receipt on the account (this phone's, and those sent from other phones
// or the web), grouped by year, then month, then day.
// Each was read on the phone (offline), enhanced (OpenCV) and sent to Finance by itself.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/home/view/home_shell.dart' show importReceipts;
import 'package:vantora/features/receipts/bloc/receipts_cubit.dart';
import 'package:vantora/features/receipts/data/receipt_store.dart';
import 'package:vantora/features/receipts/view/receipt_edit.dart';
import 'package:vantora/features/receipts/view/scan_page.dart';

const _months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const _days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

class ReceiptsTab extends StatelessWidget {
  const ReceiptsTab({super.key});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<ReceiptsCubit, ReceiptsState>(builder: (context, st) {
      final cubit = context.read<ReceiptsCubit>();
      final scans = st.scans;
      final synced = scans.where((s) => s.status == 'Synced').length;
      final gallery = st.gallery;
      return GlassPage(
        title: 'Receipts',
        trailing: RoundButton(icon: Icons.sync, tooltip: 'Send now', onTap: cubit.sync),
        onRefresh: cubit.sync,
        children: [
          Glass(child: Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Your receipts · every device', style: TextStyle(color: c.ink2, fontSize: 13)),
              const SizedBox(height: 4),
              Text('${scans.length} receipt${scans.length == 1 ? '' : 's'}', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w400, color: c.inkStrong)),
            ])),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Pill('$synced sent', color: c.success, icon: Icons.cloud_done_outlined),
              if (st.pending > 0) Padding(padding: const EdgeInsets.only(top: 6), child: Pill('${st.pending} waiting', color: c.warning, icon: Icons.cloud_off_outlined)),
            ]),
          ])),
          const SizedBox(height: Space.gap),
          QuickGrid(actions: [
            QuickAction(icon: Icons.document_scanner_outlined, label: 'Scan', onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanPage()))),
            QuickAction(icon: Icons.photo_library_outlined, label: 'Gallery', onTap: () => importReceipts(context, files: false)),
            QuickAction(icon: Icons.folder_open_outlined, label: 'Files', onTap: () => importReceipts(context, files: true)),
            QuickAction(icon: Icons.people_outline_rounded, label: 'For a colleague', onTap: () => _forColleague(context)),
          ]),
          if (scans.any((s) => s.forName != null)) Padding(
            padding: const EdgeInsets.only(top: Space.gap),
            child: Glass(child: GlassRow(
              leading: const IconBubble(Icons.people_outline_rounded),
              title: 'Colleagues’ receipts',
              subtitle: '${scans.where((s) => s.forName != null && s.approved).length} approved · ${scans.where((s) => s.forName != null).length} added for colleagues',
              trailing: Icon(Icons.chevron_right_rounded, color: c.ink3),
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ColleagueReceipts())),
            )),
          ),
          if (st.importing) const Padding(padding: EdgeInsets.only(top: Space.gap), child: Glass(child: Loading(height: 90))),
          if (scans.isEmpty)
            const Padding(padding: EdgeInsets.only(top: Space.section), child: EmptyNote('No receipts yet. Scan one, or pick many from your gallery or files — they’re read on your phone, even offline.', icon: Icons.receipt_long_outlined))
          else
            for (final y in gallery.entries) ...[
              SectionTitle('${y.key}', action: '${y.value.values.fold<int>(0, (a, m) => a + m.values.fold<int>(0, (b, d) => b + d.length))} receipts'),
              for (final m in y.value.entries)
                Padding(
                  padding: const EdgeInsets.only(bottom: Space.gap),
                  child: Glass(
                    padding: const EdgeInsets.fromLTRB(Space.card, 12, Space.card, 12),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(_months[m.key - 1], style: TextStyle(fontSize: 16, fontWeight: FontWeight.w500, color: c.inkStrong)),
                      for (final d in m.value.entries) ...[
                        Padding(
                          padding: const EdgeInsets.only(top: 12, bottom: 8),
                          child: Text('${_days[d.key.weekday - 1]} ${d.key.day} ${_months[d.key.month - 1].substring(0, 3)} · ${d.value.length}',
                              style: TextStyle(fontSize: 12.5, color: c.ink2, fontWeight: FontWeight.w500)),
                        ),
                        LayoutBuilder(builder: (context, box) {
                          const cols = 3;
                          final w = (box.maxWidth - (cols - 1) * 8) / cols;
                          return Wrap(spacing: 8, runSpacing: 8, children: [for (final s in d.value) SizedBox(width: w, child: _Thumb(s: s))]);
                        }),
                      ],
                    ]),
                  ),
                ),
            ],
        ],
      );
    });
  }
}

/// Adding receipts for a colleague: choose the person, then scan or pick. Only those receipts are
/// theirs; afterwards it's back to my own.
Future<void> _forColleague(BuildContext context) async {
  List people;
  try {
    people = ((await Api.get('/api/receipts/colleagues'))['items'] as List?) ?? const [];
  } on ApiError catch (e) {
    if (context.mounted) toast(context, e.message, tone: ToastTone.error);
    return;
  }
  if (!context.mounted) return;
  if (people.isEmpty) { toast(context, 'There are no colleagues to add receipts for yet.'); return; }
  final who = await showModalBottomSheet<Map>(
    context: context, isScrollControlled: true, backgroundColor: Colors.transparent,
    builder: (ctx) => _PickColleague(people: people.cast<Map>()),
  );
  if (who == null || !context.mounted) return;
  final how = await showModalBottomSheet<String>(
    context: context, backgroundColor: Colors.transparent,
    builder: (ctx) {
      final c = C.of(ctx);
      return Glass(radius: 28, opacity: .96, child: SafeArea(top: false, child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Receipts for ${who['name']}', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: c.inkStrong)),
        const SizedBox(height: 4),
        Text('They count as their petty cash, and they’re told you added them.', style: TextStyle(fontSize: 13, color: c.ink2)),
        const SizedBox(height: 10),
        for (final (icon, label, id) in const [(Icons.document_scanner_outlined, 'Scan', 'scan'), (Icons.photo_library_outlined, 'From gallery', 'gallery'), (Icons.folder_open_outlined, 'From files', 'files')])
          ListTile(contentPadding: EdgeInsets.zero, leading: Icon(icon, color: c.inkStrong), title: Text(label, style: TextStyle(color: c.inkStrong)), onTap: () => Navigator.pop(ctx, id)),
      ])));
    },
  );
  if (how == null || !context.mounted) return;
  Receipts.i.addingFor = ('${who['id']}', '${who['name']}');
  try {
    if (how == 'scan') {
      await Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanPage()));
    } else {
      await importReceipts(context, files: how == 'files');
    }
  } finally {
    Receipts.i.addingFor = null;
  }
}

/// Receipts I added for colleagues, by colleague: approved ones first by default. They are each
/// colleague's own receipts (in their app too); here I follow what was approved, and by whom.
class ColleagueReceipts extends StatefulWidget {
  const ColleagueReceipts({super.key});
  @override
  State<ColleagueReceipts> createState() => _ColleagueReceiptsState();
}

class _ColleagueReceiptsState extends State<ColleagueReceipts> {
  bool approvedOnly = true;
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<ReceiptsCubit, ReceiptsState>(builder: (context, st) {
      final all = st.scans.where((s) => s.forName != null).toList();
      final shown = approvedOnly ? all.where((s) => s.approved).toList() : all;
      final people = <String, List<Scan>>{};
      for (final s in shown) { (people[s.forName!] ??= []).add(s); }
      final names = people.keys.toList()..sort();
      return GlassPage(
        title: 'Colleagues’ receipts',
        onRefresh: context.read<ReceiptsCubit>().sync,
        children: [
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: true, label: Text('Approved (${all.where((s) => s.approved).length})')),
              ButtonSegment(value: false, label: Text('All (${all.length})')),
            ],
            selected: {approvedOnly},
            onSelectionChanged: (v) => setState(() => approvedOnly = v.first),
          ),
          if (names.isEmpty)
            Padding(padding: const EdgeInsets.only(top: Space.section), child: EmptyNote(approvedOnly ? 'None of the receipts you added for colleagues is approved yet.' : 'You haven’t added receipts for colleagues yet.', icon: Icons.people_outline_rounded))
          else
            for (final n in names) ...[
              SectionTitle(n, action: '${people[n]!.length} receipt${people[n]!.length == 1 ? '' : 's'}'),
              Glass(
                padding: const EdgeInsets.all(12),
                child: LayoutBuilder(builder: (context, box) {
                  const cols = 3;
                  final w = (box.maxWidth - (cols - 1) * 8) / cols;
                  return Wrap(spacing: 8, runSpacing: 8, children: [for (final s in people[n]!) SizedBox(width: w, child: _Thumb(s: s))]);
                }),
              ),
              const SizedBox(height: Space.gap),
            ],
          Padding(padding: const EdgeInsets.only(top: Space.gap), child: Text('These are your colleagues’ receipts: they see them in their own app too.', style: TextStyle(fontSize: 12.5, color: c.ink2))),
        ],
      );
    });
  }
}

class _PickColleague extends StatefulWidget {
  final List<Map> people;
  const _PickColleague({required this.people});
  @override
  State<_PickColleague> createState() => _PickColleagueState();
}

class _PickColleagueState extends State<_PickColleague> {
  String q = '';
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final list = widget.people.where((p) => '${p['name']} ${p['department'] ?? ''}'.toLowerCase().contains(q.toLowerCase())).toList();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Glass(radius: 28, opacity: .96, child: SafeArea(top: false, child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .6),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Whose receipts are they?', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: c.inkStrong)),
          const SizedBox(height: 12),
          TextField(decoration: const InputDecoration(hintText: 'Find a person', prefixIcon: Icon(Icons.search_rounded)), onChanged: (v) => setState(() => q = v)),
          const SizedBox(height: 8),
          Flexible(child: ListView(shrinkWrap: true, children: [
            for (final p in list) ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Initials('${p['name']}', size: 38),
              title: Text('${p['name']}', style: TextStyle(color: c.inkStrong)),
              subtitle: p['department'] == null ? null : Text('${p['department']}', style: TextStyle(color: c.ink2, fontSize: 12.5)),
              onTap: () => Navigator.pop(context, p),
            ),
          ])),
        ]),
      ))),
    );
  }
}

class _Thumb extends StatelessWidget {
  final Scan s;
  const _Thumb({required this.s});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return GestureDetector(
      onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => ReceiptView(s: s))),
      onLongPress: () => receiptActions(context, s),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        AspectRatio(
          aspectRatio: 3 / 4,
          child: Stack(fit: StackFit.expand, children: [
            ClipRRect(borderRadius: BorderRadius.circular(14), child: s.isPdf
                ? Container(color: c.muted, child: Icon(Icons.picture_as_pdf_outlined, size: 36, color: c.ink2))
                : Image(image: Receipts.i.imageOf(s, cacheWidth: 300), fit: BoxFit.cover, errorBuilder: (_, _, _) => Icon(Icons.image_not_supported_outlined, color: c.ink3))),
            Positioned(right: 6, top: 6, child: _dot(c)),
            if (s.checkValues) Positioned(left: 6, bottom: 6, child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
              decoration: BoxDecoration(color: c.error, borderRadius: BorderRadius.circular(999)),
              child: Text('Check values', style: TextStyle(fontSize: 10, fontWeight: FontWeight.w600, color: c.onStatus)),
            )),
          ]),
        ),
        const SizedBox(height: 6),
        Text(s.shop ?? (s.status == 'Reading' ? 'Reading…' : 'Receipt'), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.inkStrong, fontWeight: FontWeight.w500)),
        Text(s.total == null ? '—' : '${s.currency ?? ''} ${s.total}'.trim(), maxLines: 1, style: TextStyle(fontSize: 11.5, color: c.ink2)),
        if (s.forName != null) Text('For ${s.forName}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: c.ink2)),
        if (s.addedBy != null) Text('Added by ${s.addedBy}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: c.ink2)),
        if (s.approved) Text(s.approvedText, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: c.success)),
      ]),
    );
  }

  Widget _dot(C c) {
    final (color, icon) = s.approved ? (c.success, Icons.lock_rounded) : switch (s.status) {
      'Synced' => (c.success, Icons.cloud_done),
      'Failed' => (c.error, Icons.error_outline),
      'Uploading' => (c.primary, Icons.cloud_upload),
      _ => (c.warning, Icons.schedule),
    };
    return Container(padding: const EdgeInsets.all(4), decoration: BoxDecoration(color: c.sheet, shape: BoxShape.circle), child: Icon(icon, size: 13, color: color));
  }
}

/// One receipt: the photo and the clean (enhanced) copy, what the phone read, and its status.
class ReceiptView extends StatefulWidget {
  final Scan s;
  const ReceiptView({super.key, required this.s});
  @override
  State<ReceiptView> createState() => _ReceiptViewState();
}

class _ReceiptViewState extends State<ReceiptView> {
  bool enhanced = true;

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = widget.s;
    final hasEnhanced = (s.enhancedPath != null && File(s.enhancedPath!).existsSync()) || (!File(s.path).existsSync() && s.serverId != null);
    return GlassPage(
      title: s.shop ?? 'Receipt',
      trailing: s.approved ? null : Row(mainAxisSize: MainAxisSize.min, children: [
        RoundButton(icon: Icons.edit_outlined, tooltip: 'Edit', size: 42, onTap: () async {
          await Navigator.push(context, MaterialPageRoute(builder: (_) => ReceiptEditScreen(s: s)));
          if (mounted) setState(() {});
        }),
        const SizedBox(width: 8),
        RoundButton(icon: Icons.delete_outline, tooltip: 'Delete', size: 42, onTap: s.status == 'Uploading' ? null : () async {
          if (await confirmDeleteReceipt(context, s) && context.mounted) Navigator.pop(context);
        }),
      ]),
      children: [
        if (hasEnhanced)
          Padding(
            padding: const EdgeInsets.only(bottom: Space.gap),
            child: SegmentedButton<bool>(
              segments: const [ButtonSegment(value: true, label: Text('Enhanced')), ButtonSegment(value: false, label: Text('Original'))],
              selected: {enhanced},
              onSelectionChanged: (v) => setState(() => enhanced = v.first),
            ),
          ),
        Glass(
          padding: const EdgeInsets.all(8),
          child: s.isPdf
              ? Padding(padding: const EdgeInsets.all(30), child: Column(children: [Icon(Icons.picture_as_pdf_outlined, size: 48, color: c.ink2), const SizedBox(height: 8), Text('PDF — read by Vantora after sending', style: TextStyle(color: c.ink2))]))
              : InteractiveViewer(maxScale: 5, child: ClipRRect(borderRadius: BorderRadius.circular(16), child: Image(image: Receipts.i.imageOf(s, enhanced: enhanced && hasEnhanced)))),
        ),
        if (s.ops.isNotEmpty && enhanced) Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Wrap(spacing: 6, runSpacing: 6, children: [for (final o in s.ops) Pill(o, icon: Icons.auto_fix_high_outlined)]),
        ),
        if (s.changes.isNotEmpty) Padding(padding: const EdgeInsets.only(top: Space.gap), child: Glass(child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(s.checkValues ? Icons.error_outline : Icons.info_outline, size: 20, color: s.checkValues ? c.error : c.ink2),
          const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.checkValues ? 'Check these values: they don’t match the receipt' : 'Values were corrected', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: c.inkStrong)),
            for (final t in s.changes) Padding(padding: const EdgeInsets.only(top: 4), child: Text(t, style: TextStyle(fontSize: 13, height: 1.35, color: c.inkBody))),
          ])),
        ]))),
        if (s.forName != null) Padding(padding: const EdgeInsets.only(top: Space.gap), child: Text('This is ${s.forName}’s receipt. You added it for them.', style: TextStyle(fontSize: 13, color: c.ink2))),
        if (s.addedBy != null) Padding(padding: const EdgeInsets.only(top: Space.gap), child: Text('${s.addedBy} added this receipt for you. It counts as your petty cash; tell Finance if it isn’t yours.', style: TextStyle(fontSize: 13, color: c.ink2))),
        const SectionTitle('Read on the phone'),
        Glass(
          padding: kListCard,
          child: Column(children: [
            for (final (label, value) in [('Shop', s.shop), ('Date', s.date), ('Time', s.time), ('Receipt no.', s.number), ('Currency', s.currency), ('Total', s.total)])
              GlassRow(leading: const SizedBox.shrink(), title: value ?? '—', subtitle: label),
          ]),
        ),
        const SizedBox(height: Space.gap),
        Row(children: [
          if (s.approved) Pill('Approved', color: c.success, icon: Icons.lock_rounded) else statusPill(context, s.status),
          const SizedBox(width: 8),
          Expanded(child: Text(s.approved ? '${s.approvedText}. It’s final and can’t be edited.' : s.status == 'Synced' ? 'Sent to Finance. Vantora reads it again and Finance checks it.' : s.error ?? 'Goes to Finance by itself when you’re online.',
              style: TextStyle(color: c.ink2, fontSize: 12.5))),
        ]),
      ],
    );
  }
}
