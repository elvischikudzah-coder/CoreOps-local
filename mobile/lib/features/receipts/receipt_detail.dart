// One receipt: the photo (clean copy or original), what Vantora read, and the details to check.
// While it can be changed: a form ("Save for later", or "Confirm and send" to Finance). Once sent
// or approved: a read-only page with the amount, the details, who decided and the claim's history.
import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/features/receipts/receipt_model.dart';
import 'package:vantora/ui/theme.dart';

class ReceiptDetail extends StatefulWidget {
  final Receipt r;
  const ReceiptDetail({super.key, required this.r});
  @override
  State<ReceiptDetail> createState() => _ReceiptDetailState();
}

class _ReceiptDetailState extends State<ReceiptDetail> {
  late final Receipt r = widget.r;
  late final shop = TextEditingController(text: r.j['merchant'] ?? r.j['read_shop'] ?? '');
  late final amount = TextEditingController(text: r.total?.toStringAsFixed(2) ?? '');
  late String date = _startDate();
  late String currency = r.currency;
  late String? category = (r.j['category'] ?? r.j['read_category']) as String?;
  List<String> categories = const [];
  List<String> currencies = const ['USD', 'ZWG', 'ZAR'];
  bool original = false, busy = false;
  final errors = <String, String>{};
  /// The claim behind the receipt (GET /api/expenses/{id}): its details and history.
  Map<String, dynamic>? claim;
  List<Map<String, dynamic>> events = const [];

  /// Editable while it's not approved and its claim isn't with Finance (a withdrawn or rejected
  /// claim reopens when it's corrected).
  bool get editable => !r.approved && !r.reading && (r.claimStatus == null || const ['Draft', 'Cancelled', 'Rejected'].contains(r.claimStatus));
  bool get reopened => const ['Cancelled', 'Rejected'].contains(r.claimStatus);

  String _startDate() {
    final today = DateTime.now().toIso8601String().substring(0, 10);
    final d = (r.j['expense_date'] ?? r.j['read_date']) as String?;
    return d != null && d.compareTo(today) <= 0 ? d : today;
  }

  @override
  void initState() {
    super.initState();
    Api.get('/api/options').then((o) {
      if (!mounted) return;
      setState(() {
        categories = [for (final c in (o['categories'] as List? ?? const [])) '$c'];
        currencies = [for (final c in (o['currencies'] as List? ?? currencies)) '$c'];
        if (category != null && !categories.contains(category)) category = null;
      });
    }).catchError((_) {});
    _loadClaim();
  }

  Future<void> _loadClaim() async {
    final id = r.j['expense_id'];
    if (id == null) return;
    try {
      final c = await Api.get('/api/expenses/$id');
      if (!mounted || c is! Map) return;
      setState(() {
        claim = Map<String, dynamic>.from(c['expense'] as Map? ?? const {});
        events = [for (final e in (c['events'] as List? ?? const [])) Map<String, dynamic>.from(e as Map)];
      });
    } catch (_) {}
  }

  bool get canWithdraw => r.forName == null && const ['Submitted', 'Pending approval'].contains(claim?['status'] ?? r.claimStatus);

  Future<void> _withdraw() async {
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Withdraw this claim?'),
      content: const Text('Finance won’t see it any more. The receipt stays here, and you can correct it and send it again.'),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep it')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Withdraw'))],
    ));
    if (ok != true) return;
    setState(() => busy = true);
    try {
      final res = await Api.post('/api/expenses/${r.j['expense_id']}/withdraw', const {});
      if (!mounted) return;
      toast(context, res is Map && res['queued'] == true ? '${res['message']}' : 'Claim withdrawn.');
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _save(bool send) async {
    errors.clear();
    final total = double.tryParse(amount.text.replaceAll(',', '.').trim());
    if (shop.text.trim().isEmpty) errors['shop'] = 'Enter the shop name.';
    if (category == null) errors['category'] = 'Choose a category.';
    if (total == null || total <= 0) errors['amount'] = 'Enter an amount above zero.';
    setState(() {});
    if (errors.isNotEmpty) return;
    setState(() => busy = true);
    try {
      final res = await Api.post('/api/receipts/${r.id}/review', {
        'merchant': shop.text.trim(), 'expense_date': date, 'category': category, 'amount': total, 'currency': currency, 'submit': send,
      });
      if (!mounted) return;
      toast(context, (res is Map ? res['message'] : null) as String? ?? (send ? 'Sent to Finance.' : 'Saved.'));
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _delete() async {
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Delete this receipt?'),
      content: const Text('The photo and its details are removed.'),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete'))],
    ));
    if (ok != true) return;
    try {
      await Api.delete('/api/receipts/${r.id}');
      if (mounted) { toast(context, 'Receipt deleted.'); Navigator.pop(context, true); }
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, error: true);
    }
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, firstDate: DateTime(now.year - 2), lastDate: now, initialDate: DateTime.tryParse(date) ?? now);
    if (d != null) setState(() => date = d.toIso8601String().substring(0, 10));
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(r.reading ? 'Reading…' : r.shop, maxLines: 1, overflow: TextOverflow.ellipsis),
        actions: [if (editable && !reopened) IconButton(tooltip: 'Delete', onPressed: _delete, icon: const Icon(Icons.delete_outline))],
      ),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 32), children: [
        // ---- the picture
        Card(
          clipBehavior: Clip.antiAlias,
          child: Column(children: [
            GestureDetector(
              onTap: r.isPdf ? null : () => Navigator.push(context, MaterialPageRoute(builder: (_) => _FullPhoto(path: r.filePath(original: original)))),
              child: Container(
                height: 320, width: double.infinity, color: t.colorScheme.surfaceContainerHighest,
                child: r.isPdf
                    ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.picture_as_pdf_outlined, size: 44, color: t.colorScheme.onSurfaceVariant), const SizedBox(height: 8), Text('${r.j['original_name']}')])
                    : serverImage(r.filePath(original: original), fit: BoxFit.contain),
              ),
            ),
            if (!r.isPdf && r.j['has_enhanced'] == true) Padding(
              padding: const EdgeInsets.all(8),
              child: SegmentedButton<bool>(
                segments: const [ButtonSegment(value: false, label: Text('Clean copy')), ButtonSegment(value: true, label: Text('Original'))],
                selected: {original},
                onSelectionChanged: (s) => setState(() => original = s.first),
              ),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        // ---- where it stands
        Wrap(spacing: 6, runSpacing: 6, children: [
          r.chip(context),
          if (r.duplicate) StatusChip('Possible duplicate', color: Tone.warning(context), icon: Icons.copy_all_rounded),
          if (r.checkValues) StatusChip('Check values', color: Tone.error(context), icon: Icons.warning_amber_rounded),
        ]),
        if (r.onBehalf != null) _Box(color: Tone.info(context), title: r.onBehalf!, lines: [r.forName != null ? 'It counts as ${r.forName}’s petty cash.' : 'It counts as your petty cash. Tell Finance if it isn’t yours.']),
        if (r.duplicate) _Box(color: Tone.warning(context), title: 'Possible duplicate', lines: const ['It looks like a receipt that was already uploaded. Finance will check it.']),
        if (r.reading) Padding(padding: const EdgeInsets.only(top: 12), child: LinearProgressIndicator(value: r.percent / 100)),
        if (r.toCheck && r.reasons.isNotEmpty) _Box(color: Tone.warning(context), title: 'Please check', lines: r.reasons),
        if (r.changes.isNotEmpty) _Box(color: r.checkValues ? Tone.error(context) : Tone.info(context), title: r.checkValues ? 'These values don’t match the receipt' : 'Values were corrected', lines: r.changes),
        if (r.claimStatus == 'Rejected') _Box(color: Tone.error(context), title: 'Rejected${claim?['decided_by'] != null ? ' by ${claim!['decided_by']}' : ''}', lines: [claim?['decision_note']?.toString() ?? 'Finance didn’t give a reason.', 'Correct the details below and send it again.']),
        if (r.claimStatus == 'Cancelled') _Box(color: Tone.info(context), title: 'You withdrew this claim', lines: const ['Finance doesn’t see it. Correct the details below and send it again.']),
        const SizedBox(height: 16),
        // ---- sent or approved: shown, not edited
        if (!r.reading && !editable) ...[
          _Summary(r: r, claim: claim),
          if (events.isNotEmpty) ...[
            const SizedBox(height: 20),
            Text('History', style: t.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            _History(events: events),
          ],
          if (canWithdraw) ...[
            const SizedBox(height: 20),
            OutlinedButton.icon(onPressed: busy ? null : _withdraw, icon: const Icon(Icons.undo_rounded), label: const Text('Withdraw claim')),
          ],
        ],
        // ---- the details to check
        if (!r.reading && editable) ...[
          TextField(controller: shop, enabled: editable, textCapitalization: TextCapitalization.words,
              decoration: InputDecoration(labelText: 'Shop', errorText: errors['shop'])),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: InkWell(
              onTap: editable ? _pickDate : null,
              borderRadius: BorderRadius.circular(14),
              child: InputDecorator(decoration: const InputDecoration(labelText: 'Date on receipt', suffixIcon: Icon(Icons.calendar_today_outlined, size: 18)), isEmpty: false,
                  child: Text(niceDate(date))),
            )),
            const SizedBox(width: 12),
            SizedBox(width: 110, child: DropdownButtonFormField<String>(
              initialValue: currencies.contains(currency) ? currency : currencies.first,
              decoration: const InputDecoration(labelText: 'Currency'),
              items: [for (final c in currencies) DropdownMenuItem(value: c, child: Text(c == 'ZWG' ? 'ZiG' : c))],
              onChanged: editable ? (v) => setState(() => currency = v!) : null,
            )),
          ]),
          const SizedBox(height: 12),
          TextField(controller: amount, enabled: editable, keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: InputDecoration(labelText: 'Total', errorText: errors['amount'])),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: category,
            isExpanded: true,
            decoration: InputDecoration(labelText: 'Category', errorText: errors['category']),
            items: [for (final c in categories) DropdownMenuItem(value: c, child: Text(c))],
            onChanged: editable ? (v) => setState(() => category = v) : null,
          ),
          if (editable) ...[
            const SizedBox(height: 24),
            FilledButton(onPressed: busy ? null : () => _save(true), child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4)) : const Text('Confirm and send')),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: busy ? null : () => _save(false), child: const Text('Save for later')),
          ],
          if (events.isNotEmpty) ...[
            const SizedBox(height: 24),
            Text('History', style: t.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            _History(events: events),
          ],
        ],
      ]),
    );
  }
}

String _when(String? iso) {
  final d = DateTime.tryParse(iso ?? '')?.toLocal();
  if (d == null) return '';
  return '${niceDate(iso)}, ${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}

/// The receipt at a glance: the amount, then the details in rows.
class _Summary extends StatelessWidget {
  final Receipt r;
  final Map<String, dynamic>? claim;
  const _Summary({required this.r, this.claim});

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final c = claim;
    final decidedBy = c?['decided_by'] as String?;
    final rows = <(String, String)>[
      ('Shop', r.shop),
      ('Date on receipt', niceDate(r.date)),
      if ((r.j['category'] ?? r.j['read_category']) != null) ('Category', '${r.j['category'] ?? r.j['read_category']}'),
      if (r.j['expense'] != null) ('Claim', '${r.j['expense']}'),
      if (r.forName != null) ('Whose petty cash', r.forName!),
      if (r.addedBy != null) ('Added by', r.addedBy!),
      ('Uploaded', _when('${r.j['created_at']}')),
      if (c?['created_at'] != null && r.claimStatus != 'Draft') ('Sent to Finance', _when('${c!['created_at']}')),
      if (r.approved) ('Approved', decidedBy == null ? 'Automatically (no Finance check yet)' : '$decidedBy${c?['decided_at'] != null ? ' · ${_when('${c!['decided_at']}')}' : ''}'),
      if (r.approved && c?['decision_note'] != null) ('Finance note', '${c!['decision_note']}'),
    ];
    return Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Amount', style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          const SizedBox(height: 2),
          Text(r.total == null ? '—' : '${r.currency == 'ZWG' ? 'ZiG' : r.currency} ${r.total!.toStringAsFixed(2)}',
              style: t.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          const Divider(height: 16),
          for (final (k, v) in rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(width: 130, child: Text(k, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant))),
                Expanded(child: Text(v.isEmpty ? '—' : v, style: t.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w500))),
              ]),
            ),
        ]),
      ),
    );
  }
}

/// What happened to the claim, oldest first, as a line of dots.
class _History extends StatelessWidget {
  final List<Map<String, dynamic>> events;
  const _History({required this.events});

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(children: [
      for (var i = 0; i < events.length; i++)
        IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            SizedBox(
              width: 24,
              child: Column(children: [
                Container(width: 10, height: 10, margin: const EdgeInsets.only(top: 5), decoration: BoxDecoration(shape: BoxShape.circle, color: i == events.length - 1 ? t.colorScheme.primary : t.colorScheme.outline)),
                if (i < events.length - 1) Expanded(child: Container(width: 2, color: t.colorScheme.outlineVariant)),
              ]),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${events[i]['event']}', style: const TextStyle(fontWeight: FontWeight.w600)),
                  Text('${events[i]['actor_name'] ?? ''} · ${_when('${events[i]['created_at']}')}', style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                  if (events[i]['comment'] != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text('${events[i]['comment']}')),
                ]),
              ),
            ),
          ]),
        ),
    ]);
  }
}

class _Box extends StatelessWidget {
  final Color color;
  final String title;
  final List<String> lines;
  const _Box({required this.color, required this.title, required this.lines});
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: color.withValues(alpha: .10), borderRadius: BorderRadius.circular(14), border: Border.all(color: color.withValues(alpha: .35))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: TextStyle(fontWeight: FontWeight.w600, color: color)),
          for (final l in lines) Padding(padding: const EdgeInsets.only(top: 4), child: Text('• $l')),
        ]),
      );
}

class _FullPhoto extends StatelessWidget {
  final String path;
  const _FullPhoto({required this.path});
  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white),
        body: InteractiveViewer(maxScale: 6, child: Center(child: serverImage(path, fit: BoxFit.contain))),
      );
}
