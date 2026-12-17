// Expenses: your claims (filter by status), one claim with its receipt and approval steps, and a
// new claim (optionally linked to a receipt you uploaded).
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/expenses/bloc/expenses_cubit.dart';

const _filters = [('all', 'All'), ('pending', 'Pending'), ('approved', 'Approved'), ('rejected', 'Rejected'), ('draft', 'Drafts')];

class ExpensesScreen extends StatelessWidget {
  const ExpensesScreen({super.key});
  @override
  Widget build(BuildContext context) => BlocProvider(create: (_) => ExpensesCubit()..load(), child: const _ExpensesView());
}

class _ExpensesView extends StatelessWidget {
  const _ExpensesView();

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<ExpensesCubit, ExpensesState>(builder: (context, st) {
    final cubit = context.read<ExpensesCubit>();
    final status = st.filter, items = st.items, loading = st.loading, error = st.error, total = st.total;
    Future<void> load() => cubit.load();
    return GlassPage(
      title: 'Receipt claims',
      trailing: Session.i.can('emp.expenses', 'create')
          ? RoundButton(icon: Icons.add, tooltip: 'New expense', onTap: () async {
              await Navigator.push(context, MaterialPageRoute(builder: (_) => const NewExpenseScreen()));
              load();
            })
          : null,
      onRefresh: load,
      children: [
        SizedBox(
          height: 40,
          child: ListView(scrollDirection: Axis.horizontal, children: [
            for (final f in _filters)
              Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(f.$2), selected: status == f.$1, onSelected: (_) => cubit.setFilter(f.$1))),
          ]),
        ),
        const SizedBox(height: 14),
        Glass(child: Row(children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${_filters.firstWhere((f) => f.$1 == status).$2} claims', style: TextStyle(color: c.ink2, fontSize: 13)),
            const SizedBox(height: 6),
            Amount(total, size: 30),
          ])),
          Pill('${items.length} claim${items.length == 1 ? '' : 's'}'),
        ])),
        const SectionTitle('Claims'),
        if (loading) const Glass(child: Loading(height: 100))
        else if (error != null) EmptyNote(error, icon: Icons.cloud_off_outlined)
        else if (items.isEmpty) const EmptyNote('No claims here yet.', icon: Icons.receipt_long_outlined)
        else Glass(
          padding: kListCard,
          child: Column(children: [
            for (final e in items)
              GlassRow(
                leading: const IconBubble(Icons.receipt_long_outlined),
                title: '${e['merchant']}',
                subtitle: '${e['reference']} · ${e['category']} · ${niceDate(e['expense_date'] as String?)}',
                trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                  Text(money(e['amount'] as num?, e['currency'] as String?), style: TextStyle(fontSize: 15, color: c.inkStrong, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 4),
                  statusPill(context, e['status'] as String?),
                ]),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => ExpenseDetail(id: e['id'] as String))).then((_) => load()),
              ),
          ]),
        ),
      ],
    );
    });
  }
}

class ExpenseDetail extends StatefulWidget {
  final String id;
  const ExpenseDetail({super.key, required this.id});
  @override
  State<ExpenseDetail> createState() => _ExpenseDetailState();
}

class _ExpenseDetailState extends State<ExpenseDetail> {
  Map? data;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try { data = await Api.get('/api/expenses/${widget.id}') as Map; } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _act(String path, String done) async {
    setState(() => busy = true);
    try {
      await Api.post(path, {});
      if (mounted) { toast(context, done); Navigator.pop(context); }
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final e = data?['expense'] as Map?;
    final receipt = data?['receipt'] as Map?;
    final events = (data?['events'] as List?) ?? const [];
    final status = e?['status'] as String?;
    return GlassPage(
      title: e == null ? 'Receipt' : '${e['reference']}',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: e == null
          ? [const Padding(padding: EdgeInsets.only(top: 80), child: Center(child: CircularProgressIndicator(strokeWidth: 2)))]
          : [
              Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [Expanded(child: Text('${e['merchant']}', style: TextStyle(color: c.ink2, fontSize: 14))), statusPill(context, status)]),
                const SizedBox(height: 10),
                Amount(((e['amount'] as num?) ?? 0).toDouble(), currency: e['currency'] as String? ?? 'USD', size: 34),
                if (e['exception_reason'] != null) Padding(padding: const EdgeInsets.only(top: 10), child: Pill('Check: ${e['exception_reason']}', color: c.warning, icon: Icons.warning_amber_rounded)),
              ])),
              const SizedBox(height: 14),
              Glass(child: Column(children: [
                for (final row in [
                  ('Date', niceDate(e['expense_date'] as String?)), ('Category', e['category']), ('Description', e['description']),
                  ('Submitted', niceDate(e['created_at'] as String?)), (status == 'Rejected' ? 'Rejected by' : 'Approved by',
                      e['processing'] != 'Auto' ? e['decided_by'] : e['decided_by'] != null ? '${e['decided_by']} (Finance)' : 'Automatic, not yet confirmed by Finance'), ('Note', e['decision_note']),
                ])
                  if (row.$2 != null && '${row.$2}'.isNotEmpty)
                    Padding(padding: const EdgeInsets.symmetric(vertical: 7), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      SizedBox(width: 110, child: Text(row.$1, style: TextStyle(color: c.ink2, fontSize: 13))),
                      Expanded(child: Text('${row.$2}', textAlign: TextAlign.right, style: TextStyle(color: c.inkStrong, fontSize: 14))),
                    ])),
              ])),
              const SectionTitle('Receipt'),
              if (receipt == null)
                const EmptyNote('No receipt attached.', icon: Icons.image_not_supported_outlined)
              else
                Glass(padding: const EdgeInsets.all(10), child: receipt['mime'] == 'application/pdf'
                    ? GlassRow(leading: const IconBubble(Icons.picture_as_pdf_outlined), title: '${receipt['original_name']}', subtitle: 'PDF receipt')
                    : ClipRRect(borderRadius: BorderRadius.circular(16), child: Image.network('${Session.i.server}/api/receipts/${receipt['id']}/file',
                        headers: {'Authorization': 'Bearer ${Session.i.token}'}, fit: BoxFit.contain,
                        errorBuilder: (_, _, _) => Padding(padding: const EdgeInsets.all(20), child: Text('The receipt image couldn’t be loaded.', style: TextStyle(color: c.ink2)))))),
              if (events.isNotEmpty) ...[
                const SectionTitle('Approval steps'),
                Glass(child: Column(children: [
                  for (final (i, ev) in events.indexed)
                    Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Column(children: [
                        Container(width: 12, height: 12, margin: const EdgeInsets.only(top: 4), decoration: BoxDecoration(shape: BoxShape.circle, color: c.primary)),
                        if (i < events.length - 1) Container(width: 2, height: 34, color: c.primaryTint),
                      ]),
                      const SizedBox(width: 12),
                      Expanded(child: Padding(padding: const EdgeInsets.only(bottom: 10), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('${ev['event']}', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w500)),
                        Text('${ev['actor_name'] ?? ''} · ${niceDate(ev['created_at'] as String?)}${ev['comment'] != null ? '\n${ev['comment']}' : ''}', style: TextStyle(color: c.ink2, fontSize: 12.5)),
                      ]))),
                    ]),
                ])),
              ],
              const SizedBox(height: 20),
              if (status == 'Draft') FilledButton(onPressed: busy ? null : () => _act('/api/expenses/${widget.id}/submit', 'Submitted for approval.'), child: const Text('Submit for approval')),
              if (status == 'Draft' || status == 'Pending approval' || status == 'Submitted') ...[
                const SizedBox(height: 10),
                OutlinedButton(onPressed: busy ? null : () => _act('/api/expenses/${widget.id}/withdraw', 'Receipt withdrawn.'), child: const Text('Withdraw')),
              ],
            ],
    );
  }
}

class NewExpenseScreen extends StatefulWidget {
  const NewExpenseScreen({super.key});
  @override
  State<NewExpenseScreen> createState() => _NewExpenseScreenState();
}

class _NewExpenseScreenState extends State<NewExpenseScreen> {
  final merchant = TextEditingController(), amount = TextEditingController(), description = TextEditingController();
  DateTime date = DateTime.now();
  String? category, receiptId;
  String currency = 'USD';
  List<String> categories = [], currencies = ['USD'];
  List receipts = [];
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
      if (Session.i.can('emp.receipts')) {
        receipts = ((await Api.get('/api/receipts'))['items'] as List).where((r) => r['expense'] == null).toList();
      }
    } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _save(bool submit) async {
    final a = double.tryParse(amount.text.replaceAll(',', ''));
    if (merchant.text.trim().isEmpty || a == null || a <= 0 || category == null) {
      toast(context, 'Enter the merchant, the amount and a category.');
      return;
    }
    setState(() => busy = true);
    try {
      final r = await Api.post('/api/expenses', {
        'merchant': merchant.text.trim(), 'amount': a, 'currency': currency, 'category': category, 'description': description.text.trim(),
        'expense_date': date.toIso8601String().substring(0, 10), 'receipt_id': receiptId, 'submit': submit,
      });
      if (mounted) { toast(context, '${r['reference']}: ${r['message'] ?? (submit ? 'submitted' : 'saved as draft')}'); Navigator.pop(context); }
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return GlassPage(
      title: 'Enter a receipt by hand',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: [
        // "You send" style amount card.
        Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Amount', style: TextStyle(color: c.ink2, fontSize: 13)),
          Row(children: [
            Expanded(child: TextField(
              controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true),
              style: TextStyle(fontSize: 32, color: c.inkStrong, fontWeight: FontWeight.w400),
              decoration: const InputDecoration(hintText: '0.00', filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none, contentPadding: EdgeInsets.zero),
            )),
            DropdownButton<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, value: currency, underline: const SizedBox(), borderRadius: BorderRadius.circular(16),
                items: [for (final cur in currencies) DropdownMenuItem(value: cur, child: Text(cur))], onChanged: (v) => setState(() => currency = v ?? currency)),
          ]),
        ])),
        const SizedBox(height: 14),
        Glass(child: Column(children: [
          TextField(controller: merchant, decoration: const InputDecoration(labelText: 'Merchant', prefixIcon: Icon(Icons.storefront_outlined))),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, 
            initialValue: category, decoration: const InputDecoration(labelText: 'Category', prefixIcon: Icon(Icons.category_outlined)), borderRadius: BorderRadius.circular(16),
            items: [for (final cat in categories) DropdownMenuItem(value: cat, child: Text(cat))], onChanged: (v) => setState(() => category = v),
          ),
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () async {
              final d = await showDatePicker(context: context, initialDate: date, firstDate: DateTime.now().subtract(const Duration(days: 365)), lastDate: DateTime.now());
              if (d != null) setState(() => date = d);
            },
            child: InputDecorator(decoration: const InputDecoration(labelText: 'Date', prefixIcon: Icon(Icons.event_outlined)),
                child: Text(niceDate(date.toIso8601String().substring(0, 10)))),
          ),
          const SizedBox(height: 12),
          TextField(controller: description, maxLines: 2, decoration: const InputDecoration(labelText: 'What was it for? (optional)', prefixIcon: Icon(Icons.edit_note))),
        ])),
        if (receipts.isNotEmpty) ...[
          const SectionTitle('Attach a receipt'),
          SizedBox(
            height: 92,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final r in receipts.take(12))
                Padding(
                  padding: const EdgeInsets.only(right: 10),
                  child: SizedBox(width: 120, child: Glass(
                    padding: const EdgeInsets.all(10),
                    opacity: receiptId == r['id'] ? .95 : .55,
                    onTap: () => setState(() => receiptId = receiptId == r['id'] ? null : r['id'] as String),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Icon(receiptId == r['id'] ? Icons.check_circle : Icons.receipt_outlined, color: receiptId == r['id'] ? c.primary : c.ink2, size: 20),
                      const Spacer(),
                      Text('${r['original_name']}', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: c.inkBody)),
                    ]),
                  )),
                ),
            ]),
          ),
        ],
        const SizedBox(height: 22),
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: busy ? null : () => _save(false), child: const Text('Save draft'))),
          const SizedBox(width: 12),
          Expanded(child: FilledButton(onPressed: busy ? null : () => _save(true), child: const Text('Submit'))),
        ]),
      ],
    );
  }
}
