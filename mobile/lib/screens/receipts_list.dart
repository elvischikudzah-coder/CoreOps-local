// Receipts scanned on this phone: read on the phone, synced to CoreOps by themselves.
import 'dart:io';

import 'package:flutter/material.dart';

import '../glass.dart';
import '../receipts.dart';
import '../theme.dart';
import 'scan.dart';

class ReceiptsTab extends StatelessWidget {
  const ReceiptsTab({super.key});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return AnimatedBuilder(
      animation: Receipts.i,
      builder: (context, _) {
        final scans = Receipts.i.scans;
        final synced = scans.where((s) => s.status == 'Synced').length;
        return GlassPage(
          title: 'Receipts',
          trailing: RoundButton(icon: Icons.sync, tooltip: 'Sync now', onTap: () => Receipts.i.sync()),
          onRefresh: () => Receipts.i.sync(),
          bottom: SafeArea(child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
            child: FilledButton.icon(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanPage())),
                icon: const Icon(Icons.document_scanner_outlined), label: const Text('Scan receipt')),
          )),
          children: [
            Glass(child: Row(children: [
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('On this phone', style: TextStyle(color: c.ink2, fontSize: 13)),
                const SizedBox(height: 4),
                Text('${scans.length} receipt${scans.length == 1 ? '' : 's'}', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w400, color: c.inkStrong)),
              ])),
              Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Pill('$synced synced', color: c.success, icon: Icons.cloud_done_outlined),
                if (Receipts.i.pending > 0) Padding(padding: const EdgeInsets.only(top: 6), child: Pill('${Receipts.i.pending} waiting', color: c.warning, icon: Icons.cloud_off_outlined)),
              ]),
            ])),
            const SectionTitle('Recent scans'),
            if (scans.isEmpty)
              const EmptyNote('No receipts scanned on this phone yet. Scans are read on your phone and sync to CoreOps — even if you’re offline now.', icon: Icons.receipt_long_outlined)
            else
              Glass(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                child: Column(children: [
                  for (final s in scans)
                    Dismissible(
                      key: ValueKey(s.id),
                      direction: s.status == 'Synced' ? DismissDirection.endToStart : DismissDirection.none,
                      onDismissed: (_) => Receipts.i.remove(s),
                      background: Container(alignment: Alignment.centerRight, padding: const EdgeInsets.only(right: 20), child: Icon(Icons.delete_outline, color: c.error)),
                      child: GlassRow(
                        leading: ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.file(File(s.path), width: 44, height: 56, fit: BoxFit.cover, cacheWidth: 140)),
                        title: s.shop ?? (s.status == 'Reading' ? 'Reading…' : 'Receipt'),
                        subtitle: [if (s.date != null) s.date!, _ago(s.takenAt), if (s.error != null) s.error!].join(' · '),
                        trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                          if (s.total != null) Text('${s.total}', style: TextStyle(fontSize: 15, color: c.inkStrong, fontWeight: FontWeight.w500)),
                          const SizedBox(height: 4),
                          statusPill(context, s.status == 'Synced' ? 'Synced' : s.status),
                        ]),
                      ),
                    ),
                ]),
              ),
          ],
        );
      },
    );
  }

  static String _ago(DateTime t) {
    final d = DateTime.now().difference(t);
    if (d.inMinutes < 1) return 'just now';
    if (d.inHours < 1) return '${d.inMinutes} min ago';
    if (d.inDays < 1) return '${d.inHours} h ago';
    return '${t.day}/${t.month}/${t.year}';
  }
}
