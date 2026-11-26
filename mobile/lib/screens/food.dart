// Order lunch for today (until the kitchen's cut-off), for yourself, a colleague in your
// department or a guest; choose one of today's dishes. Same rules as the web (checked on the server).
import 'package:flutter/material.dart';

import '../api.dart';
import '../glass.dart';
import '../theme.dart';

class FoodTab extends StatefulWidget {
  const FoodTab({super.key});
  @override
  State<FoodTab> createState() => _FoodTabState();
}

class _FoodTabState extends State<FoodTab> {
  Map<String, dynamic>? data;
  String? colleague, dish, error;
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
      final d = await Api.get('/api/meals/orders') as Map<String, dynamic>;
      if (mounted) setState(() { data = d; error = null; });
    } on ApiError catch (e) {
      if (mounted) setState(() => error = e.message);
    }
  }

  Future<void> _order() async {
    if (who == 'colleague' && colleague == null) { toast(context, 'Choose a colleague.'); return; }
    if (who == 'guest' && guest.text.trim().isEmpty) { toast(context, 'Enter the guest’s name.'); return; }
    setState(() => busy = true);
    try {
      await Api.post('/api/meals/orders', {
        'date': data!['today'], 'for': who, 'user_id': colleague, 'guest_name': guest.text.trim(), 'guest_company': guestCo.text.trim(), 'dish_id': dish, 'note': note.text.trim(),
      });
      guest.clear(); guestCo.clear(); note.clear();
      if (mounted) toast(context, who == 'self' ? 'Lunch ordered. You’re marked for today.' : who == 'colleague' ? 'Lunch ordered. They’ve been told.' : 'Guest lunch ordered.');
      await _load();
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _cancel(String id) async {
    try { await Api.delete('/api/meals/orders/$id'); await _load(); if (mounted) toast(context, 'Order cancelled.'); } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final d = data;
    if (d == null) {
      return GlassPage(title: 'Lunch', children: [
        Padding(padding: const EdgeInsets.only(top: 60), child: Center(child: error != null ? EmptyNote(error!, icon: Icons.cloud_off_outlined) : const CircularProgressIndicator(strokeWidth: 2))),
      ]);
    }
    final closed = d['open'] as String?;
    final colleagues = (d['colleagues'] as List?) ?? const [];
    final dishes = (d['dishes'] as List?) ?? const [];
    final todays = ((d['orders'] as List?) ?? const []).where((o) => o['order_date'] == d['today']).toList();
    final me = Session.i.me?['user']?['id'];
    return GlassPage(
      title: 'Lunch',
      onRefresh: _load,
      children: [
        Glass(child: Row(children: [
          const IconBubble(Icons.restaurant_outlined),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Today’s lunch', style: TextStyle(fontSize: 17, color: c.inkStrong, fontWeight: FontWeight.w500)),
            Text(closed ?? 'Orders close at ${d['cutoff']}', style: TextStyle(color: closed != null ? c.warning : c.ink2, fontSize: 13)),
          ])),
        ])),
        const SectionTitle('Who is it for?'),
        Row(children: [
          for (final w in [('self', 'Me', Icons.person_outline), ('colleague', 'Colleague', Icons.group_outlined), ('guest', 'Guest', Icons.badge_outlined)])
            Expanded(child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: Glass(
                padding: const EdgeInsets.symmetric(vertical: 14),
                opacity: who == w.$1 ? .95 : .5,
                onTap: (w.$1 == 'colleague' && colleagues.isEmpty) ? null : () => setState(() => who = w.$1),
                child: Column(children: [
                  Icon(w.$3, color: who == w.$1 ? c.primary : c.ink2),
                  const SizedBox(height: 6),
                  Text(w.$2, style: TextStyle(color: who == w.$1 ? c.primary : c.inkBody, fontWeight: who == w.$1 ? FontWeight.w600 : FontWeight.w400)),
                ]),
              ),
            )),
        ]),
        if (who == 'colleague') ...[
          const SizedBox(height: 12),
          Glass(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), child: Column(children: [
            for (final p in colleagues)
              GlassRow(leading: Initials('${p['name']}', size: 40), title: '${p['name']}', subtitle: '${p['job_title'] ?? ''}',
                  trailing: Icon(colleague == p['id'] ? Icons.check_circle : Icons.circle_outlined, color: colleague == p['id'] ? c.primary : c.ink3),
                  onTap: () => setState(() => colleague = p['id'] as String)),
          ])),
        ],
        if (who == 'guest') ...[
          const SizedBox(height: 12),
          Glass(child: Column(children: [
            TextField(controller: guest, decoration: const InputDecoration(labelText: 'Guest name', prefixIcon: Icon(Icons.badge_outlined))),
            const SizedBox(height: 12),
            TextField(controller: guestCo, decoration: const InputDecoration(labelText: 'Company / visiting from (optional)', prefixIcon: Icon(Icons.apartment_outlined))),
          ])),
        ],
        if (dishes.isNotEmpty) ...[
          const SectionTitle('Today’s dishes'),
          Glass(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), child: Column(children: [
            GlassRow(leading: const IconBubble(Icons.shuffle, size: 40), title: 'No preference', trailing: Icon(dish == null ? Icons.check_circle : Icons.circle_outlined, color: dish == null ? c.primary : c.ink3),
                onTap: () => setState(() => dish = null)),
            for (final x in dishes)
              GlassRow(leading: const IconBubble(Icons.ramen_dining_outlined, size: 40), title: '${x['name']}', subtitle: '${x['description'] ?? ''}',
                  trailing: Icon(dish == x['id'] ? Icons.check_circle : Icons.circle_outlined, color: dish == x['id'] ? c.primary : c.ink3),
                  onTap: () => setState(() => dish = x['id'] as String)),
          ])),
        ],
        const SizedBox(height: 12),
        Glass(child: TextField(controller: note, decoration: const InputDecoration(labelText: 'Note for the kitchen (optional)', hintText: 'e.g. small portion', prefixIcon: Icon(Icons.edit_note)))),
        const SizedBox(height: 18),
        FilledButton(onPressed: busy || closed != null || d['can_order'] == false ? null : _order, child: const Text('Order lunch')),
        const SectionTitle('Today’s orders'),
        if (todays.isEmpty) const EmptyNote('No lunch ordered yet today.', icon: Icons.restaurant_outlined)
        else Glass(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), child: Column(children: [
          for (final o in todays)
            GlassRow(
              leading: const IconBubble(Icons.lunch_dining_outlined, size: 42),
              title: 'Lunch${o['dish'] != null ? ' · ${o['dish']}' : ''}',
              subtitle: o['guest_name'] != null ? 'Guest: ${o['guest_name']}' : o['mine'] == false ? 'Ordered for you by ${o['ordered_by_name']}' : o['for_user_id'] == me ? 'For you' : 'For ${o['for_name']}',
              trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                statusPill(context, o['status'] as String?),
                if (o['status'] == 'Ordered' && closed == null) IconButton(tooltip: 'Cancel', icon: Icon(Icons.close, color: c.ink2, size: 20), onPressed: () => _cancel(o['id'] as String)),
              ]),
            ),
        ])),
      ],
    );
  }
}
