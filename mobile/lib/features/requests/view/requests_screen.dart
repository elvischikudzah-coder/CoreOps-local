// Requests and petty cash: my requests, approvals waiting for me (petty cash), one request with
// its steps, and a new request (petty cash: choose an approver; Finance gives final approval).
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/requests/bloc/requests_cubit.dart';

class RequestsScreen extends StatelessWidget {
  final String kind; // general | petty_cash
  const RequestsScreen({super.key, required this.kind});
  @override
  Widget build(BuildContext context) => BlocProvider(create: (_) => RequestsCubit(kind)..load(), child: _RequestsView(kind: kind));
}

class _RequestsView extends StatelessWidget {
  final String kind;
  const _RequestsView({required this.kind});
  bool get petty => kind == 'petty_cash';

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<RequestsCubit, RequestsState>(builder: (context, st) {
    final cubit = context.read<RequestsCubit>();
    final mine = st.mine, toApprove = st.toApprove, loading = st.loading, approvals = st.approvals, error = st.error;
    Future<void> load() => cubit.load();
    final waiting = toApprove.where((r) => r['status'] == 'Awaiting approver').toList();
    final list = approvals ? toApprove : mine;
    final open = mine.where((r) => ['Awaiting approver', 'Pending approval', 'Submitted'].contains(r['status'])).length;
    final issued = mine.where((r) => ['Approved', 'Fulfilled'].contains(r['status'])).fold<double>(0, (a, r) => a + ((r['amount'] as num?) ?? 0).toDouble());
    return GlassPage(
      title: petty ? 'Petty cash' : 'Requests',
      trailing: Session.i.can(petty ? 'emp.petty_cash' : 'emp.requests', 'create')
          ? RoundButton(icon: Icons.add, tooltip: 'New', onTap: () async {
              await Navigator.push(context, MaterialPageRoute(builder: (_) => NewRequestScreen(kind: kind)));
              load();
            })
          : null,
      onRefresh: load,
      children: [
        Glass(child: Row(children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(petty ? 'Issued to you' : 'Approved value', style: TextStyle(color: c.ink2, fontSize: 13)),
            const SizedBox(height: 6),
            Amount(issued, size: 30),
          ])),
          Pill('$open open', color: open > 0 ? c.warning : null),
        ])),
        if (petty) ...[
          const SizedBox(height: 14),
          Row(children: [
            ChoiceChip(label: const Text('My requests'), selected: !approvals, onSelected: (_) => cubit.showApprovals(false)),
            const SizedBox(width: 8),
            ChoiceChip(label: Text('To approve${waiting.isEmpty ? '' : ' (${waiting.length})'}'), selected: approvals, onSelected: (_) => cubit.showApprovals(true)),
          ]),
        ],
        SectionTitle(approvals ? 'Asked to approve' : 'My ${petty ? 'petty cash' : 'requests'}'),
        if (loading) const Glass(child: Loading(height: 100))
        else if (error != null) EmptyNote(error, icon: Icons.cloud_off_outlined)
        else if (list.isEmpty) EmptyNote(approvals ? 'Nothing waiting for your approval.' : 'No requests yet.', icon: Icons.description_outlined)
        else Glass(
          padding: kListCard,
          child: Column(children: [
            for (final r in list)
              GlassRow(
                leading: approvals ? Initials('${r['employee']}', size: 44) : IconBubble(petty ? Icons.account_balance_wallet_outlined : Icons.description_outlined),
                title: '${r['title']}',
                subtitle: approvals ? '${r['employee']} · ${r['reference']}' : '${r['reference']}${r['approver'] != null ? ' · ${r['approver']}' : ''}',
                trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                  Text(r['amount'] == null ? '—' : money(r['amount'] as num, r['currency'] as String?), style: TextStyle(fontSize: 15, color: c.inkStrong, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 4),
                  statusPill(context, r['status'] as String?),
                ]),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => RequestDetail(id: r['id'] as String))).then((_) => load()),
              ),
          ]),
        ),
      ],
    );
    });
  }
}

class RequestDetail extends StatefulWidget {
  final String id;
  const RequestDetail({super.key, required this.id});
  @override
  State<RequestDetail> createState() => _RequestDetailState();
}

class _RequestDetailState extends State<RequestDetail> {
  Map? data;
  bool busy = false;
  final note = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try { data = await Api.get('/api/requests/${widget.id}') as Map; } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _post(String path, Map<String, dynamic> body, String done) async {
    setState(() => busy = true);
    try {
      await Api.post(path, body);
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
    final r = data?['request'] as Map?;
    final events = (data?['events'] as List?) ?? const [];
    final me = Session.i.me?['user']?['id'];
    final asApprover = r != null && r['status'] == 'Awaiting approver' && r['approver_id'] == me;
    final canCancel = r != null && r['user_id'] == me && ['Draft', 'Awaiting approver', 'Pending approval'].contains(r['status']);
    return GlassPage(
      title: r == null ? 'Request' : '${r['reference']}',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: r == null
          ? [const Padding(padding: EdgeInsets.only(top: 80), child: Center(child: CircularProgressIndicator(strokeWidth: 2)))]
          : [
              Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [Expanded(child: Text('${r['title']}', style: TextStyle(color: c.ink2, fontSize: 14))), statusPill(context, r['status'] as String?)]),
                const SizedBox(height: 10),
                if (r['amount'] != null) Amount((r['amount'] as num).toDouble(), currency: r['currency'] as String? ?? 'USD', size: 34),
              ])),
              const SizedBox(height: 14),
              Glass(child: Column(children: [
                for (final row in [
                  ('Requested by', r['employee']), ('Type', r['req_type']), ('Needed by', r['needed_by'] == null ? null : niceDate(r['needed_by'] as String)),
                  ('Approver', r['kind'] == 'petty_cash' ? (r['approver'] ?? (r['batch_ref'] != null ? 'Issued by Finance' : 'Finance')) : 'Finance'),
                  ('Department float', r['department']), ('Submitted', niceDate(r['created_at'] as String?)), ('Details', r['description']),
                ])
                  if (row.$2 != null && '${row.$2}'.isNotEmpty)
                    Padding(padding: const EdgeInsets.symmetric(vertical: 7), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      SizedBox(width: 120, child: Text(row.$1, style: TextStyle(color: c.ink2, fontSize: 13))),
                      Expanded(child: Text('${row.$2}', textAlign: TextAlign.right, style: TextStyle(color: c.inkStrong, fontSize: 14))),
                    ])),
              ])),
              if (events.isNotEmpty) ...[
                const SectionTitle('Steps'),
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
              if (asApprover) ...[
                const SectionTitle('Your decision'),
                Glass(child: TextField(controller: note, maxLines: 2, decoration: const InputDecoration(labelText: 'Note (required to reject)'))),
                const SizedBox(height: 14),
                Row(children: [
                  Expanded(child: OutlinedButton(onPressed: busy ? null : () {
                    if (note.text.trim().isEmpty) { toast(context, 'Add a reason to reject.'); return; }
                    _post('/api/requests/${widget.id}/approver-decision', {'decision': 'reject', 'note': note.text.trim()}, 'Request rejected.');
                  }, child: const Text('Reject'))),
                  const SizedBox(width: 12),
                  Expanded(child: FilledButton(onPressed: busy ? null : () => _post('/api/requests/${widget.id}/approver-decision', {'decision': 'approve', 'note': note.text.trim()},
                      'Approved. It has gone to Finance for final approval.'), child: const Text('Approve'))),
                ]),
              ],
              if (canCancel) ...[
                const SizedBox(height: 20),
                OutlinedButton(onPressed: busy ? null : () => _post('/api/requests/${widget.id}/cancel', {}, 'Request cancelled.'), child: const Text('Cancel request')),
              ],
            ],
    );
  }
}

class NewRequestScreen extends StatefulWidget {
  final String kind;
  const NewRequestScreen({super.key, required this.kind});
  @override
  State<NewRequestScreen> createState() => _NewRequestScreenState();
}

class _NewRequestScreenState extends State<NewRequestScreen> {
  final title = TextEditingController(), amount = TextEditingController(), description = TextEditingController();
  String currency = 'USD';
  String? type, approver;
  DateTime? neededBy;
  List<String> types = [], currencies = ['USD'];
  List approvers = [];
  bool busy = false;
  bool get petty => widget.kind == 'petty_cash';

  @override
  void initState() {
    super.initState();
    _options();
  }

  Future<void> _options() async {
    try {
      final o = await Api.get('/api/options');
      types = List<String>.from(o['request_types'] as List);
      currencies = List<String>.from(o['currencies'] as List);
      if (petty) {
        final a = await Api.get('/api/requests/approvers');
        approvers = a['items'] as List;
        approver = a['suggested'] as String?;
      }
    } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _save() async {
    final a = double.tryParse(amount.text.replaceAll(',', ''));
    if (title.text.trim().isEmpty || (petty && (a == null || a <= 0)) || (!petty && type == null) || (petty && approver == null)) {
      toast(context, petty ? 'Enter the purpose, the amount and choose an approver.' : 'Enter a title and choose a type.');
      return;
    }
    setState(() => busy = true);
    try {
      final r = await Api.post('/api/requests', {
        'kind': widget.kind, 'title': title.text.trim(), 'req_type': type, 'amount': a, 'currency': currency, 'description': description.text.trim(),
        'needed_by': neededBy?.toIso8601String().substring(0, 10), 'approver_id': approver, 'submit': true,
      });
      if (mounted) { toast(context, '${r['reference']} submitted.'); Navigator.pop(context); }
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final approverName = approvers.cast<Map?>().firstWhere((x) => x?['id'] == approver, orElse: () => null)?['name'];
    return GlassPage(
      title: petty ? 'Petty cash' : 'New request',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: [
        Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(petty ? 'Amount you need' : 'Estimated amount (optional)', style: TextStyle(color: c.ink2, fontSize: 13)),
          Row(children: [
            Expanded(child: TextField(
              controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true),
              style: TextStyle(fontSize: 32, color: c.inkStrong),
              decoration: const InputDecoration(hintText: '0.00', filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none, contentPadding: EdgeInsets.zero),
            )),
            DropdownButton<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, value: currency, underline: const SizedBox(), borderRadius: BorderRadius.circular(16),
                items: [for (final cur in currencies) DropdownMenuItem(value: cur, child: Text(cur))], onChanged: (v) => setState(() => currency = v ?? currency)),
          ]),
        ])),
        const SizedBox(height: 14),
        Glass(child: Column(children: [
          if (!petty) ...[
            DropdownButtonFormField<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, initialValue: type, decoration: const InputDecoration(labelText: 'Type', prefixIcon: Icon(Icons.category_outlined)), borderRadius: BorderRadius.circular(16),
                items: [for (final t in types) DropdownMenuItem(value: t, child: Text(t))], onChanged: (v) => setState(() => type = v)),
            const SizedBox(height: 12),
          ],
          TextField(controller: title, decoration: InputDecoration(labelText: petty ? 'Purpose' : 'Title', prefixIcon: const Icon(Icons.short_text))),
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () async {
              final d = await showDatePicker(context: context, initialDate: neededBy ?? DateTime.now(), firstDate: DateTime.now(), lastDate: DateTime.now().add(const Duration(days: 365)));
              if (d != null) setState(() => neededBy = d);
            },
            child: InputDecorator(decoration: const InputDecoration(labelText: 'Needed by (optional)', prefixIcon: Icon(Icons.event_outlined)),
                child: Text(neededBy == null ? 'Choose a date' : niceDate(neededBy!.toIso8601String().substring(0, 10)))),
          ),
          const SizedBox(height: 12),
          TextField(controller: description, maxLines: 3, decoration: const InputDecoration(labelText: 'Business justification (optional)', prefixIcon: Icon(Icons.edit_note))),
        ])),
        if (petty) ...[
          const SectionTitle('Approver'),
          Glass(child: DropdownButtonFormField<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, 
            initialValue: approver, isExpanded: true, borderRadius: BorderRadius.circular(16),
            decoration: const InputDecoration(labelText: 'Who approves this first?', prefixIcon: Icon(Icons.person_outline)),
            items: [for (final a in approvers) DropdownMenuItem(value: a['id'] as String, child: Text('${a['name']}${a['is_head'] == true || a['is_head'] == 1 ? ' · Head' : ''}${a['job_title'] != null ? ' · ${a['job_title']}' : ''}', overflow: TextOverflow.ellipsis))],
            onChanged: (v) => setState(() => approver = v),
          )),
          const SizedBox(height: 12),
          Glass(padding: const EdgeInsets.all(14), child: Column(children: [
            for (final (i, step) in ['You submit', '${approverName ?? 'Your approver'} approves', 'Finance gives final approval and issues the cash'].indexed)
              Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [
                Container(width: 24, height: 24, alignment: Alignment.center, decoration: BoxDecoration(shape: BoxShape.circle, color: c.primary),
                    child: Text('${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600))),
                const SizedBox(width: 10),
                Expanded(child: Text(step, style: TextStyle(color: c.inkBody))),
              ])),
          ])),
        ],
        const SizedBox(height: 22),
        FilledButton(onPressed: busy ? null : _save, child: const Text('Submit for approval')),
      ],
    );
  }
}
