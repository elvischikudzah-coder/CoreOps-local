import 'dart:io';

import 'package:flutter/material.dart';

import '../receipts.dart';
import '../theme.dart';
import 'scan.dart';

class ReceiptsTab extends StatelessWidget {
  const ReceiptsTab({super.key});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Receipts'), actions: [
        IconButton(tooltip: 'Sync now', icon: const Icon(Icons.sync), onPressed: () => Receipts.i.sync()),
      ]),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: c.primary, foregroundColor: Colors.white,
        onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanPage())),
        icon: const Icon(Icons.document_scanner_outlined), label: const Text('Scan receipt'),
      ),
      body: AnimatedBuilder(
        animation: Receipts.i,
        builder: (_, __) {
          final scans = Receipts.i.scans;
          if (scans.isEmpty) {
            return Center(child: Padding(padding: const EdgeInsets.all(32), child: Column(mainAxisSize: MainAxisSize.min, children: [
              Icon(Icons.receipt_long_outlined, size: 48, color: c.ink3),
              const SizedBox(height: 12),
              Text('No receipts scanned on this phone yet', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text('Scans are read on your phone and sync to CoreOps — even if you are offline now.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
            ])));
          }
          return ListView.separated(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
            itemCount: scans.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (_, i) {
              final s = scans[i];
              final (Color col, IconData icon) = switch (s.status) {
                'Synced' => (c.success, Icons.cloud_done_outlined),
                'Uploading' => (c.primary, Icons.cloud_upload_outlined),
                'Reading' => (c.primary, Icons.document_scanner_outlined),
                'Failed' => (c.error, Icons.error_outline),
                _ => (c.warning, Icons.cloud_off_outlined),
              };
              return Dismissible(
                key: ValueKey(s.id),
                direction: s.status == 'Synced' ? DismissDirection.endToStart : DismissDirection.none,
                onDismissed: (_) => Receipts.i.remove(s),
                background: Container(alignment: Alignment.centerRight, padding: const EdgeInsets.only(right: 20), child: Icon(Icons.delete_outline, color: c.error)),
                child: Material(
                  color: c.surface,
                  borderRadius: BorderRadius.circular(18),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(children: [
                      ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.file(File(s.path), width: 56, height: 72, fit: BoxFit.cover, cacheWidth: 160)),
                      const SizedBox(width: 12),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(s.shop ?? (s.status == 'Reading' ? 'Reading…' : 'Receipt'), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w600, color: c.inkStrong)),
                        const SizedBox(height: 2),
                        Text([if (s.total != null) 'Total ${s.total}', s.date ?? _ago(s.takenAt)].join(' · '), style: TextStyle(color: c.ink2, fontSize: 13)),
                        const SizedBox(height: 4),
                        Row(children: [Icon(icon, size: 14, color: col), const SizedBox(width: 4), Text(s.status, style: TextStyle(color: col, fontSize: 12, fontWeight: FontWeight.w500))]),
                        if (s.error != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(s.error!, style: TextStyle(color: c.ink3, fontSize: 12))),
                      ])),
                    ]),
                  ),
                ),
              );
            },
          );
        },
      ),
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
