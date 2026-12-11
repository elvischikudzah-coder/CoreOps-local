// Native screens for every Vantora module on the phone (no web pages): each module is described
// once (specs.dart) — where its data comes from, what a row shows, which details and actions it
// has — and drawn here in the app's own design: glass cards, status pills, a detail sheet with the
// actions, search and status filters, dashboards as stat cards and bar lists.
import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';

typedef Item = Map<String, dynamic>;

enum Kind { text, money, date, dateTime, number, yesNo, status }

class FieldSpec {
  final String label, key;
  final Kind kind;
  /// For money: the field holding the currency (USD when missing).
  final String currencyKey;
  const FieldSpec(this.label, this.key, [this.kind = Kind.text, this.currencyKey = 'currency']);
}

enum NoteRule { none, optional, required }

class ActionSpec {
  final String label;
  final IconData icon;
  final String Function(Item item) path;
  final Map<String, dynamic> Function(Item item, Item root, String? note) body;
  final bool Function(Item item) when;
  final NoteRule note;
  final String? notePrompt;
  final bool danger, primary;
  const ActionSpec({required this.label, required this.icon, required this.path, required this.body, required this.when,
      this.note = NoteRule.none, this.notePrompt, this.danger = false, this.primary = false});
}

/// A list of records (claims, vehicles, jobs…).
class ListSpec {
  final String path, itemsKey;
  final IconData icon;
  final String Function(Item) title;
  final String Function(Item)? subtitle;
  final String Function(Item)? amount;
  final String? statusKey;
  final List<FieldSpec> fields;
  final List<ActionSpec> actions;
  final String empty;
  const ListSpec({required this.path, this.itemsKey = 'items', required this.icon, required this.title, this.subtitle, this.amount,
      this.statusKey, this.fields = const [], this.actions = const [], this.empty = 'Nothing here yet.'});
}

/// A dashboard: headline figures and bar lists from one endpoint.
class StatsSpec {
  final String path;
  final List<(String label, String key, Kind kind, IconData icon)> cards;
  final List<(String title, String key, Kind kind)> bars;
  final ListSpec? recent;
  const StatsSpec({required this.path, this.cards = const [], this.bars = const [], this.recent});
}

class PageSpec {
  final String label;
  final ListSpec? list;
  final StatsSpec? stats;
  const PageSpec.list(this.label, ListSpec this.list) : stats = null;
  const PageSpec.stats(this.label, StatsSpec this.stats) : list = null;
}

// ------------------------------------------------------------------ formatting

dynamic pick(Item m, String key) {
  dynamic v = m;
  for (final k in key.split('.')) { if (v is Map) { v = v[k]; } else { return null; } }
  return v;
}

String fmt(Item m, FieldSpec f) {
  final v = pick(m, f.key);
  if (v == null || (v is String && v.isEmpty)) return '—';
  return switch (f.kind) {
    Kind.money => money(v is num ? v : num.tryParse('$v'), '${pick(m, f.currencyKey) ?? 'USD'}'),
    Kind.date || Kind.dateTime => niceDate('$v'),
    Kind.number => v is num ? (v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(1)) : '$v',
    Kind.yesNo => (v == true || v == 1) ? 'Yes' : 'No',
    _ => '$v',
  };
}

/// Status colours, the same everywhere in the app.
Color statusColor(BuildContext context, String s) {
  final c = C.of(context);
  final t = s.toLowerCase();
  if (RegExp(r'reject|fail|flag|disput|cancel|overdue|lost|suspend|expired|safety').hasMatch(t)) return c.error;
  if (RegExp(r'approv|paid|complet|resolv|accept|active|assign|served|done|closed|ok|in stock').hasMatch(t)) return c.success;
  if (RegExp(r'pend|submit|schedul|open|progress|review|due|wait|draft|invited|repair').hasMatch(t)) return c.warning;
  return c.ink2;
}

// ------------------------------------------------------------------ screen

class NativeModuleScreen extends StatefulWidget {
  final String title;
  final List<PageSpec> pages;
  const NativeModuleScreen({super.key, required this.title, required this.pages});
  @override
  State<NativeModuleScreen> createState() => _NativeModuleScreenState();
}

class _NativeModuleScreenState extends State<NativeModuleScreen> {
  int page = 0;
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final p = widget.pages[page];
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: Column(children: [
          GlassHeader(title: widget.title),
          if (widget.pages.length > 1)
            SizedBox(
              height: 44,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: Space.page),
                itemCount: widget.pages.length,
                separatorBuilder: (_, _) => const SizedBox(width: 8),
                itemBuilder: (context, i) {
                  final on = i == page;
                  return ChoiceChip(
                    label: Text(widget.pages[i].label),
                    selected: on,
                    showCheckmark: false,
                    labelStyle: TextStyle(color: on ? c.onPrimary : c.inkBody, fontWeight: on ? FontWeight.w600 : FontWeight.w400),
                    selectedColor: c.primary,
                    onSelected: (_) => setState(() => page = i),
                  );
                },
              ),
            ),
          const SizedBox(height: 8),
          Expanded(child: AnimatedSwitcher(
            duration: const Duration(milliseconds: 220),
            child: KeyedSubtree(
              key: ValueKey(page),
              child: p.list != null ? RecordList(spec: p.list!) : StatsView(spec: p.stats!),
            ),
          )),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ list

class RecordList extends StatefulWidget {
  final ListSpec spec;
  const RecordList({super.key, required this.spec});
  @override
  State<RecordList> createState() => _RecordListState();
}

class _RecordListState extends State<RecordList> {
  Item root = {};
  List<Item> items = [];
  bool loading = true;
  String? error, status;
  String q = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get(widget.spec.path);
      root = r is Map ? Map<String, dynamic>.from(r) : {'items': r};
      items = ((pick(root, widget.spec.itemsKey) as List?) ?? const []).map((x) => Map<String, dynamic>.from(x as Map)).toList();
      error = null;
    } on ApiError catch (e) {
      error = e.status == 403 ? 'You don’t have access to this.' : e.message;
    }
    if (mounted) setState(() => loading = false);
  }

  List<Item> get _shown {
    final s = widget.spec;
    return items.where((m) {
      if (status != null && '${pick(m, s.statusKey!)}' != status) return false;
      if (q.isEmpty) return true;
      final hay = [s.title(m), s.subtitle?.call(m) ?? '', for (final f in s.fields) '${pick(m, f.key) ?? ''}'].join(' ').toLowerCase();
      return hay.contains(q.toLowerCase());
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = widget.spec;
    if (loading) return const Center(child: LogoLoader(size: 48));
    if (error != null) {
      return ListView(padding: const EdgeInsets.all(Space.page), children: [
        Glass(child: Column(children: [
          Icon(Icons.cloud_off_outlined, color: c.ink3, size: 30),
          const SizedBox(height: 8),
          Text(error!, textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
          TextButton(onPressed: () { setState(() => loading = true); _load(); }, child: const Text('Try again')),
        ])),
      ]);
    }
    final statuses = s.statusKey == null ? <String>[] : {for (final m in items) '${pick(m, s.statusKey!) ?? ''}'}.where((x) => x.isNotEmpty && x != 'null').toList();
    final shown = _shown;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, Space.bottom), children: [
        if (items.length > 6)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: TextField(
              onChanged: (v) => setState(() => q = v),
              decoration: InputDecoration(hintText: 'Search', prefixIcon: Icon(Icons.search_rounded, color: c.ink2), isDense: true),
            ),
          ),
        if (statuses.length > 1)
          SizedBox(
            height: 40,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final st in [null, ...statuses])
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(st ?? 'All'), selected: status == st, showCheckmark: false,
                    selectedColor: c.primaryTint,
                    onSelected: (_) => setState(() => status = st),
                  ),
                ),
            ]),
          ),
        const SizedBox(height: 6),
        if (shown.isEmpty)
          Glass(child: EmptyNote(q.isEmpty && status == null ? s.empty : 'Nothing matches.'))
        else
          Glass(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
            child: Column(children: [
              for (final (i, m) in shown.indexed) ...[
                if (i > 0) Divider(height: 1, indent: 62, color: c.ink3.withValues(alpha: .18)),
                _Row(spec: s, item: m, onTap: () => _open(m)),
              ],
            ]),
          ),
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text('${shown.length} of ${items.length}', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: c.ink3)),
        ),
      ]),
    );
  }

  Future<void> _open(Item m) async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _Detail(spec: widget.spec, item: m, root: root),
    );
    if (changed == true) _load();
  }
}

class _Row extends StatelessWidget {
  final ListSpec spec;
  final Item item;
  final VoidCallback onTap;
  const _Row({required this.spec, required this.item, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final st = spec.statusKey == null ? null : pick(item, spec.statusKey!);
    final amount = spec.amount?.call(item);
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
        child: Row(children: [
          Container(
            width: 42, height: 42,
            decoration: BoxDecoration(color: c.primary.withValues(alpha: .1), borderRadius: BorderRadius.circular(13)),
            child: Icon(spec.icon, color: c.primary, size: 21),
          ),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(spec.title(item), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.inkStrong)),
            if (spec.subtitle != null) ...[
              const SizedBox(height: 2),
              Text(spec.subtitle!(item), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: c.ink2)),
            ],
          ])),
          const SizedBox(width: 8),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            if (amount != null) Text(amount, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: c.inkStrong)),
            if (st != null && '$st'.isNotEmpty) ...[
              if (amount != null) const SizedBox(height: 4),
              _StatusPill('$st'),
            ],
          ]),
        ]),
      ),
    );
  }
}

class _StatusPill extends StatelessWidget {
  final String text;
  const _StatusPill(this.text);
  @override
  Widget build(BuildContext context) {
    final col = statusColor(context, text);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(color: col.withValues(alpha: .13), borderRadius: BorderRadius.circular(99)),
      child: Text(text, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: col)),
    );
  }
}

// ------------------------------------------------------------------ detail + actions

class _Detail extends StatefulWidget {
  final ListSpec spec;
  final Item item, root;
  const _Detail({required this.spec, required this.item, required this.root});
  @override
  State<_Detail> createState() => _DetailState();
}

class _DetailState extends State<_Detail> {
  bool busy = false;

  Future<void> _run(ActionSpec a) async {
    String? note;
    if (a.note != NoteRule.none) {
      note = await _askNote(a);
      if (note == null) return; // cancelled
      if (a.note == NoteRule.required && note.trim().isEmpty) {
        if (mounted) toast(context, 'Add a reason first.', tone: ToastTone.warning);
        return;
      }
    }
    setState(() => busy = true);
    try {
      await Api.post(a.path(widget.item), a.body(widget.item, widget.root, note?.trim().isEmpty == true ? null : note?.trim()));
      if (!mounted) return;
      toast(context, '${a.label}: done.', tone: ToastTone.success);
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<String?> _askNote(ActionSpec a) {
    final t = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(a.label),
        content: TextField(controller: t, autofocus: true, maxLines: 3, decoration: InputDecoration(hintText: a.notePrompt ?? (a.note == NoteRule.required ? 'Reason (required)' : 'Note (optional)'))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, t.text), child: Text(a.label)),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final s = widget.spec, m = widget.item;
    final st = s.statusKey == null ? null : pick(m, s.statusKey!);
    final acts = s.actions.where((a) => a.when(m)).toList();
    final amount = s.amount?.call(m);
    return DraggableScrollableSheet(
      expand: false, initialChildSize: .62, minChildSize: .4, maxChildSize: .95,
      builder: (context, scroll) => ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(22, 0, 22, 24), children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            width: 48, height: 48,
            decoration: BoxDecoration(color: c.primary.withValues(alpha: .1), borderRadius: BorderRadius.circular(15)),
            child: Icon(s.icon, color: c.primary),
          ),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.title(m), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600, color: c.inkStrong, height: 1.2)),
            if (s.subtitle != null) Padding(padding: const EdgeInsets.only(top: 3), child: Text(s.subtitle!(m), style: TextStyle(fontSize: 13, color: c.ink2))),
          ])),
        ]),
        const SizedBox(height: 14),
        Row(children: [
          if (amount != null) Text(amount, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: c.inkStrong)),
          const Spacer(),
          if (st != null && '$st'.isNotEmpty) _StatusPill('$st'),
        ]),
        const SizedBox(height: 14),
        Glass(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
          child: Column(children: [
            for (final (i, f) in s.fields.indexed) ...[
              if (i > 0) Divider(height: 1, color: c.ink3.withValues(alpha: .15)),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 11),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  SizedBox(width: 120, child: Text(f.label, style: TextStyle(fontSize: 13, color: c.ink2))),
                  Expanded(child: f.kind == Kind.status && pick(m, f.key) != null
                      ? Align(alignment: Alignment.centerRight, child: _StatusPill('${pick(m, f.key)}'))
                      : Text(fmt(m, f), textAlign: TextAlign.right, style: TextStyle(fontSize: 14, color: c.inkStrong, fontWeight: FontWeight.w500))),
                ]),
              ),
            ],
          ]),
        ),
        if (acts.isNotEmpty) ...[
          const SizedBox(height: 18),
          for (final a in acts)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: SizedBox(
                width: double.infinity, height: 52,
                child: a.primary
                    ? FilledButton.icon(onPressed: busy ? null : () => _run(a), icon: Icon(a.icon, size: 19), label: Text(a.label))
                    : OutlinedButton.icon(
                        style: a.danger ? OutlinedButton.styleFrom(foregroundColor: c.error, side: BorderSide(color: c.error.withValues(alpha: .5))) : null,
                        onPressed: busy ? null : () => _run(a), icon: Icon(a.icon, size: 19), label: Text(a.label)),
              ),
            ),
        ],
      ]),
    );
  }
}

// ------------------------------------------------------------------ dashboards

class StatsView extends StatefulWidget {
  final StatsSpec spec;
  const StatsView({super.key, required this.spec});
  @override
  State<StatsView> createState() => _StatsViewState();
}

class _StatsViewState extends State<StatsView> {
  Item? data;
  String? error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      data = Map<String, dynamic>.from(await Api.get(widget.spec.path) as Map);
      error = null;
    } on ApiError catch (e) {
      error = e.status == 403 ? 'You don’t have access to this.' : e.message;
    }
    if (mounted) setState(() {});
  }

  String _val(dynamic v, Kind k) {
    if (v == null) return '—';
    return switch (k) {
      Kind.money => money(v is num ? v : num.tryParse('$v'), 'USD'),
      Kind.number => v is num ? (v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(1)) : '$v',
      _ => '$v',
    };
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    if (error != null) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(error!, textAlign: TextAlign.center, style: TextStyle(color: c.ink2))));
    if (data == null) return const Center(child: LogoLoader(size: 48));
    final d = data!;
    final s = widget.spec;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, Space.bottom), children: [
        GridView.count(
          crossAxisCount: 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 12, crossAxisSpacing: 12, childAspectRatio: 1.55,
          children: [
            for (final (label, key, kind, icon) in s.cards)
              Glass(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: c.ink2))),
                    Container(width: 30, height: 30, decoration: BoxDecoration(color: c.primary, shape: BoxShape.circle), child: Icon(icon, size: 16, color: c.onPrimary)),
                  ]),
                  const Spacer(),
                  Text(_val(pick(d, key), kind), maxLines: 1, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: c.inkStrong)),
                ]),
              ),
          ],
        ),
        for (final (title, key, kind) in s.bars) ...[
          const SizedBox(height: 18),
          SectionTitle(title),
          Builder(builder: (context) {
            final rows = ((pick(d, key) as List?) ?? const []).map((x) => x as Map).toList();
            if (rows.isEmpty) return const Glass(child: EmptyNote('Nothing yet.'));
            final max = rows.map((r) => (r['value'] as num?)?.toDouble() ?? 0).fold<double>(0, (a, b) => b > a ? b : a);
            return Glass(child: Column(children: [
              for (final r in rows.take(8))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(child: Text('${r['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: c.inkBody))),
                      Text(_val(r['value'], kind), style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.inkStrong)),
                    ]),
                    const SizedBox(height: 5),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(99),
                      child: LinearProgressIndicator(
                        value: max == 0 ? 0 : (((r['value'] as num?)?.toDouble() ?? 0) / max),
                        minHeight: 7, backgroundColor: c.primary.withValues(alpha: .12), color: c.primary,
                      ),
                    ),
                  ]),
                ),
            ]));
          }),
        ],
        if (s.recent != null) ...[
          const SizedBox(height: 18),
          const SectionTitle('Recent'),
          SizedBox(height: 420, child: RecordList(spec: s.recent!)),
        ],
      ]),
    );
  }
}
