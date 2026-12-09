// Receipt gallery: every receipt on the account (this phone's, and those sent from other phones
// or the web), grouped by year, then month, then day.
// Each was read on the phone (offline), enhanced (OpenCV) and sent to Finance by itself.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/home/view/home_shell.dart' show importReceipts;
import 'package:coreops/features/receipts/bloc/receipts_cubit.dart';
import 'package:coreops/features/receipts/data/receipt_store.dart';
import 'package:coreops/features/receipts/view/receipt_edit.dart';
import 'package:coreops/features/receipts/view/scan_page.dart';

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
            QuickAction(icon: Icons.cloud_upload_outlined, label: 'Send now', onTap: cubit.sync),
          ]),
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
                ? Container(color: Colors.white, child: Icon(Icons.picture_as_pdf_outlined, size: 36, color: c.ink2))
                : Image(image: Receipts.i.imageOf(s, cacheWidth: 300), fit: BoxFit.cover, errorBuilder: (_, _, _) => Icon(Icons.image_not_supported_outlined, color: c.ink3))),
            Positioned(right: 6, top: 6, child: _dot(c)),
          ]),
        ),
        const SizedBox(height: 6),
        Text(s.shop ?? (s.status == 'Reading' ? 'Reading…' : 'Receipt'), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.inkStrong, fontWeight: FontWeight.w500)),
        Text(s.total == null ? '—' : '${s.currency ?? ''} ${s.total}'.trim(), maxLines: 1, style: TextStyle(fontSize: 11.5, color: c.ink2)),
      ]),
    );
  }

  Widget _dot(C c) {
    final (color, icon) = switch (s.status) {
      'Synced' => (c.success, Icons.cloud_done),
      'Failed' => (c.error, Icons.error_outline),
      'Uploading' => (c.primary, Icons.cloud_upload),
      _ => (c.warning, Icons.schedule),
    };
    return Container(padding: const EdgeInsets.all(4), decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle), child: Icon(icon, size: 13, color: color));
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
      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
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
          statusPill(context, s.status),
          const SizedBox(width: 8),
          Expanded(child: Text(s.status == 'Synced' ? 'Sent to Finance. Vantora reads it again and Finance checks it.' : s.error ?? 'Goes to Finance by itself when you’re online.',
              style: TextStyle(color: c.ink2, fontSize: 12.5))),
        ]),
      ],
    );
  }
}
