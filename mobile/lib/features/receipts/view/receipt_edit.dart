// Editing and deleting a receipt on the phone.
// * Edit: shop, date, amount, currency, category and a note. A receipt already sent updates its
//   draft claim on Vantora (queued while offline); one still on the phone goes with the fixes.
// * Delete: from this phone and from Vantora — unless it's on a claim that was already submitted
//   (then Vantora says so and nothing is deleted).
import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/receipts/data/receipt_store.dart';

/// Asks, then deletes. Returns true when the receipt was deleted.
Future<bool> confirmDeleteReceipt(BuildContext context, Scan s) async {
  final sent = s.serverId != null;
  final ok = await showModalBottomSheet<bool>(
    context: context,
    backgroundColor: Colors.transparent,
    builder: (ctx) {
      final c = C.of(ctx);
      return Glass(
        radius: 28, opacity: .94,
        child: SafeArea(top: false, child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(width: 40, height: 40, decoration: BoxDecoration(color: c.error.withValues(alpha: .12), borderRadius: BorderRadius.circular(12)),
                child: Icon(Icons.delete_outline, color: c.error)),
            const SizedBox(width: 12),
            Expanded(child: Text('Delete this receipt?', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: c.inkStrong))),
          ]),
          const SizedBox(height: 10),
          Text(sent
              ? 'It’s removed from this phone and from Vantora, with its draft claim. A receipt on a claim that was already submitted can’t be deleted.'
              : 'It hasn’t been sent yet, so it’s only on this phone.',
              style: TextStyle(color: c.ink2, fontSize: 13.5, height: 1.35)),
          const SizedBox(height: 18),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep'))),
            const SizedBox(width: 12),
            Expanded(child: FilledButton(style: FilledButton.styleFrom(backgroundColor: c.error), onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete'))),
          ]),
        ])),
      );
    },
  );
  if (ok != true || !context.mounted) return false;
  try {
    await Receipts.i.deleteEverywhere(s);
    if (context.mounted) toast(context, 'Receipt deleted.', tone: ToastTone.success);
    return true;
  } on ApiError catch (e) {
    if (context.mounted) toast(context, e.message, tone: ToastTone.error);
    return false;
  }
}

/// Long-press menu on a receipt: edit or delete.
Future<void> receiptActions(BuildContext context, Scan s) async {
  if (s.approved) { toast(context, '${s.approvedText}. It can’t be edited or deleted.'); return; }
  final choice = await showModalBottomSheet<String>(
    context: context,
    backgroundColor: Colors.transparent,
    builder: (ctx) => Glass(
      radius: 28, opacity: .94,
      child: SafeArea(top: false, child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Icons.edit_outlined), title: const Text('Edit details'), onTap: () => Navigator.pop(ctx, 'edit')),
        ListTile(
          leading: Icon(Icons.delete_outline, color: C.of(ctx).error),
          title: Text('Delete', style: TextStyle(color: C.of(ctx).error)),
          enabled: s.status != 'Uploading',
          subtitle: s.status == 'Uploading' ? const Text('Sending now — try again in a moment') : null,
          onTap: () => Navigator.pop(ctx, 'delete'),
        ),
      ])),
    ),
  );
  if (!context.mounted) return;
  if (choice == 'edit') {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => ReceiptEditScreen(s: s)));
  } else if (choice == 'delete') {
    await confirmDeleteReceipt(context, s);
  }
}

class ReceiptEditScreen extends StatefulWidget {
  final Scan s;
  const ReceiptEditScreen({super.key, required this.s});
  @override
  State<ReceiptEditScreen> createState() => _ReceiptEditScreenState();
}

class _ReceiptEditScreenState extends State<ReceiptEditScreen> {
  late final shop = TextEditingController(text: widget.s.shop ?? '');
  late final total = TextEditingController(text: widget.s.total ?? '');
  final note = TextEditingController();
  late DateTime date = DateTime.tryParse(widget.s.date ?? '') ?? widget.s.takenAt;
  late String currency = widget.s.currency ?? 'USD';
  String? category;
  List<String> categories = const ['Meals', 'Travel', 'Fuel', 'Accommodation', 'Office supplies', 'Other'];
  List<String> currencies = const ['USD', 'ZWG', 'ZAR'];
  bool busy = false;

  @override
  void initState() {
    super.initState();
    _options();
  }

  Future<void> _options() async {
    try {
      final o = await Api.get('/api/options');
      categories = List<String>.from(o['categories'] as List);
      currencies = List<String>.from(o['currencies'] as List);
      if (!currencies.contains(currency)) currencies = [...currencies, currency];
    } catch (_) {}
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    for (final t in [shop, total, note]) { t.dispose(); }
    super.dispose();
  }

  Future<void> _save() async {
    final amount = double.tryParse(total.text.replaceAll(',', '').trim());
    if (shop.text.trim().isEmpty || amount == null || amount <= 0 || (widget.s.serverId != null && category == null)) {
      toast(context, widget.s.serverId != null ? 'Enter the shop, an amount and choose a category.' : 'Enter the shop and an amount.', tone: ToastTone.error);
      return;
    }
    setState(() => busy = true);
    try {
      await Receipts.i.edit(widget.s,
          shop: shop.text.trim(), date: date.toIso8601String().substring(0, 10), total: amount.toStringAsFixed(2),
          currency: currency, category: category ?? 'Other', description: note.text.trim());
      if (!mounted) return;
      toast(context, widget.s.serverId != null ? 'Receipt updated. Its draft claim has the new details.' : 'Receipt updated.', tone: ToastTone.success);
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final sent = widget.s.serverId != null;
    return GlassPage(
      title: 'Edit receipt',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: [
        Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Amount', style: TextStyle(color: c.ink2, fontSize: 13)),
          Row(children: [
            Expanded(child: TextField(
              controller: total, keyboardType: const TextInputType.numberWithOptions(decimal: true),
              style: TextStyle(fontSize: 32, color: c.inkStrong),
              decoration: const InputDecoration(hintText: '0.00', filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none, contentPadding: EdgeInsets.zero),
            )),
            DropdownButton<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, value: currency, underline: const SizedBox(), borderRadius: BorderRadius.circular(16),
                items: [for (final cur in currencies) DropdownMenuItem(value: cur, child: Text(cur))], onChanged: (v) => setState(() => currency = v ?? currency)),
          ]),
        ])),
        const SizedBox(height: 14),
        Glass(child: Column(children: [
          TextField(controller: shop, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Shop', prefixIcon: Icon(Icons.storefront_outlined))),
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () async {
              final d = await showDatePicker(context: context, initialDate: date, firstDate: DateTime(2020), lastDate: DateTime.now());
              if (d != null) setState(() => date = d);
            },
            child: InputDecorator(decoration: const InputDecoration(labelText: 'Date on the receipt', prefixIcon: Icon(Icons.event_outlined)),
                child: Text(niceDate(date.toIso8601String().substring(0, 10)))),
          ),
          if (sent) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, initialValue: category, isExpanded: true, borderRadius: BorderRadius.circular(16),
                decoration: const InputDecoration(labelText: 'Category', prefixIcon: Icon(Icons.category_outlined)),
                items: [for (final x in categories) DropdownMenuItem(value: x, child: Text(x))], onChanged: (v) => setState(() => category = v)),
            const SizedBox(height: 12),
            TextField(controller: note, maxLines: 2, decoration: const InputDecoration(labelText: 'What was it for? (optional)', prefixIcon: Icon(Icons.edit_note))),
          ],
        ])),
        const SizedBox(height: 10),
        Text(sent ? 'Updates the draft claim for this receipt in Vantora.' : 'Not sent yet — it goes with these details.',
            textAlign: TextAlign.center, style: TextStyle(color: c.ink3, fontSize: 12)),
        const SizedBox(height: 20),
        FilledButton(onPressed: busy ? null : _save, child: Text(busy ? 'Saving…' : 'Save changes')),
        const SizedBox(height: 10),
        TextButton.icon(
          onPressed: busy || widget.s.status == 'Uploading' ? null : () async { if (await confirmDeleteReceipt(context, widget.s) && context.mounted) Navigator.pop(context, true); },
          icon: Icon(Icons.delete_outline, color: c.error), label: Text('Delete receipt', style: TextStyle(color: c.error)),
        ),
      ],
    );
  }
}
