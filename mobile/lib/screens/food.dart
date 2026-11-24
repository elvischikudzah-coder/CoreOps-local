// Order food: today (until the kitchen's cut-off) or the week ahead — for yourself, a colleague in
// your department, or a guest. Same rules as the web (checked on the server).
import 'package:flutter/material.dart';

import '../api.dart';
import '../logo.dart';
import '../theme.dart';

class FoodTab extends StatefulWidget {
  const FoodTab({super.key});
  @override
  State<FoodTab> createState() => _FoodTabState();
}

class _FoodTabState extends State<FoodTab> {
  Map<String, dynamic>? data;
  String? day, meal, colleague, error;
  String who = 'self';
  final guest = TextEditingController(), guestCo = TextEditingController(), note = TextEditingController();
  bool busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await Api.get('/api/meals/orders${day != null ? '?date=$day' : ''}') as Map<String, dynamic>;
      setState(() {
        data = d;
        day ??= d['today'] as String;
        final types = d['meal_types'] as List;
        if (types.isNotEmpty && !types.any((m) => m['id'] == meal)) meal = types.first['id'] as String;
        error = null;
      });
    } on ApiError catch (e) {
      setState(() => error = e.message);
    }
  }

  Future<void> _order() async {
    setState(() => busy = true);
    try {
      await Api.post('/api/meals/orders', {'date': day, 'meal_type_id': meal, 'for': who, 'user_id': colleague, 'guest_name': guest.text, 'guest_company': guestCo.text, 'note': note.text});
      guest.clear(); guestCo.clear(); note.clear();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(who == 'colleague' ? 'Ordered. They have been told.' : 'Ordered.')));
      await _load();
    } on ApiError catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _cancel(String id) async {
    try { await Api.delete('/api/meals/orders/$id'); await _load(); } on ApiError catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  String _dayName(String iso) {
    final today = DateTime.parse(data!['today'] as String);
    final d = DateTime.parse(iso);
    final diff = d.difference(today).inDays;
    if (diff == 0) return 'Today';
    if (diff == 1) return 'Tomorrow';
    const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return '${wd[d.weekday - 1]} ${d.day}';
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    if (data == null) {
      return Scaffold(appBar: AppBar(title: const Text('Order food')), body: Center(child: error != null ? Text(error!, style: TextStyle(color: c.ink2)) : const LogoLoader(size: 48)));
    }
    final d = data!;
    final today = DateTime.parse(d['today'] as String);
    final days = List.generate((d['max_days_ahead'] as int) + 1, (i) => today.add(Duration(days: i)).toIso8601String().substring(0, 10));
    final closed = d['open'] as String?;
    final types = d['meal_types'] as List;
    final colleagues = d['colleagues'] as List;
    final ready = d['can_order'] == true && closed == null && (who != 'colleague' || colleague != null) && (who != 'guest' || guest.text.trim().isNotEmpty);
    return Scaffold(
      appBar: AppBar(title: const Text('Order food')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
          Text('Orders for today close at ${d['cutoff']}.', style: TextStyle(color: c.ink2, fontSize: 13)),
          const SizedBox(height: 12),
          SizedBox(height: 44, child: ListView(scrollDirection: Axis.horizontal, children: [
            for (final x in days) Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(_dayName(x)), selected: x == day, onSelected: (_) { setState(() => day = x); _load(); })),
          ])),
          if (closed != null) Padding(padding: const EdgeInsets.only(top: 12), child: _note(c, closed, c.warning)),
          const SizedBox(height: 18),
          _label(c, 'Who is it for?'),
          SegmentedButton<String>(
            segments: [
              const ButtonSegment(value: 'self', label: Text('Me'), icon: Icon(Icons.person_outline)),
              ButtonSegment(value: 'colleague', label: const Text('Colleague'), icon: const Icon(Icons.group_outlined), enabled: colleagues.isNotEmpty),
              const ButtonSegment(value: 'guest', label: Text('Guest'), icon: Icon(Icons.badge_outlined)),
            ],
            selected: {who},
            onSelectionChanged: (s) => setState(() => who = s.first),
          ),
          if (who == 'colleague') ...[
            const SizedBox(height: 12),
            RadioGroup<String>(
              groupValue: colleague,
              onChanged: (v) => setState(() => colleague = v),
              child: Column(children: [
                for (final p in colleagues)
                  RadioListTile<String>(value: p['id'] as String, contentPadding: EdgeInsets.zero,
                      title: Text(p['name'] as String, style: TextStyle(color: c.inkStrong)), subtitle: p['job_title'] == null ? null : Text(p['job_title'] as String, style: TextStyle(color: c.ink3))),
              ]),
            ),
          ],
          if (who == 'guest') ...[
            const SizedBox(height: 12),
            TextField(controller: guest, onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'Guest name')),
            const SizedBox(height: 10),
            TextField(controller: guestCo, decoration: const InputDecoration(labelText: 'Company / visiting from (optional)')),
          ],
          if (types.isNotEmpty) ...[
            const SizedBox(height: 18),
            _label(c, 'Meal'),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final m in types) ChoiceChip(label: Text('${m['name']}  ${m['starts_at']}–${m['ends_at']}'), selected: meal == m['id'], onSelected: (_) => setState(() => meal = m['id'] as String)),
            ]),
          ],
          const SizedBox(height: 14),
          TextField(controller: note, maxLength: 200, decoration: const InputDecoration(labelText: 'Note for the kitchen (optional)', hintText: 'e.g. vegetarian')),
          FilledButton.icon(onPressed: busy || !ready ? null : _order, icon: const Icon(Icons.restaurant), label: const Text('Place order')),
          const SizedBox(height: 28),
          _label(c, 'Upcoming orders'),
          if ((d['orders'] as List).isEmpty) Text('Nothing ordered yet.', style: TextStyle(color: c.ink3)),
          for (final o in d['orders'] as List)
            Container(
              margin: const EdgeInsets.only(bottom: 10),
              decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(18)),
              child: ListTile(
                leading: CircleAvatar(backgroundColor: c.primaryTint, child: Icon(Icons.restaurant, color: c.primary, size: 20)),
                title: Text('${_dayName(o['order_date'] as String)} · ${o['meal'] ?? 'Meal'}', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w600)),
                subtitle: Text(o['guest_name'] != null ? 'Guest: ${o['guest_name']}' : o['mine'] != 1 ? 'Ordered for you by ${o['ordered_by_name']}' : o['for_user_id'] == Session.i.me?['user']?['id'] ? 'For you' : 'For ${o['for_name']}',
                    style: TextStyle(color: c.ink2)),
                trailing: o['status'] == 'Ordered' ? IconButton(tooltip: 'Cancel order', icon: const Icon(Icons.close), onPressed: () => _cancel(o['id'] as String)) : Text(o['status'] as String, style: TextStyle(color: c.success)),
              ),
            ),
        ]),
      ),
    );
  }

  Widget _label(C c, String t) => Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(t, style: TextStyle(fontWeight: FontWeight.w600, color: c.inkStrong)));
  Widget _note(C c, String t, Color col) => Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: col.withValues(alpha: .12), borderRadius: BorderRadius.circular(12)),
      child: Text(t, style: TextStyle(color: col, fontSize: 13)));
}
