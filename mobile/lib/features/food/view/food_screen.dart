// Lunch, in the meal-tracker design: a bright blue page with a greeting, a glassy ring that counts
// down to the kitchen's cut-off (or shows you're set), the week with today picked out, and a white
// sheet listing today's lunches. "+" opens a full-screen flow of dashed choices — who it's for,
// then the dish — with a round cancel button. Same rules as the web (checked on the server).
// Lunch the canteen suggested for you (today or tomorrow) shows at the top, to accept or reject.
import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/food/view/lunch_calendar.dart';

const _days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

class FoodTab extends StatefulWidget {
  const FoodTab({super.key});
  @override
  State<FoodTab> createState() => _FoodTabState();
}

class _FoodTabState extends State<FoodTab> {
  Map<String, dynamic>? data;
  String? error;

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

  Future<void> _cancel(String id) async {
    try {
      await Api.delete('/api/meals/orders/$id');
      await _load();
      if (mounted) toast(context, 'Order cancelled.', tone: ToastTone.success);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    }
  }

  /// Answer a canteen suggestion: accepted, it becomes your lunch order.
  Future<void> _reply(String id, bool accept) async {
    try {
      await Api.post('/api/meals/orders/$id/reply', {'accept': accept});
      await _load();
      if (mounted) toast(context, accept ? 'Accepted. It’s your lunch order now.' : 'Rejected. The canteen has been told.', tone: ToastTone.success);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    }
  }

  Future<void> _add() async {
    final done = await Navigator.push<bool>(context, PageRouteBuilder(
      opaque: false,
      transitionDuration: const Duration(milliseconds: 280),
      pageBuilder: (_, _, _) => OrderFlow(data: data!),
      transitionsBuilder: (_, a, _, child) => FadeTransition(opacity: a, child: child),
    ));
    if (done == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    final c = C.of(context);
    final first = Session.i.name.split(' ').first;
    final closed = d?['open'] as String?;
    final me = Session.i.me?['user']?['id'];
    final all = d == null ? const [] : ((d['orders'] as List?) ?? const []);
    final todays = all.where((o) => o['order_date'] == d!['today'] && o['status'] != 'Suggested').toList();
    final suggested = all.where((o) => o['status'] == 'Suggested' && o['for_user_id'] == me).toList();
    final mine = todays.where((o) => o['for_user_id'] == me && o['guest_name'] == null && o['status'] != 'Cancelled').toList();
    final today = DateTime.tryParse('${d?['today']}') ?? DateTime.now();
    final canOrder = d != null && closed == null && d['can_order'] != false;
    return Container(
      decoration: const BoxDecoration(gradient: kHero),
      child: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(padding: EdgeInsets.zero, children: [
            // ------------------------------------------------ greeting
            Padding(
              padding: const EdgeInsets.fromLTRB(Space.page, 14, Space.page, 0),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('Hello, $first', style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w500, letterSpacing: -.4)),
                  const SizedBox(height: 2),
                  Text(d == null ? 'Lunch today' : closed ?? 'Lunch today · orders close at ${d['cutoff']}',
                      style: TextStyle(color: Colors.white.withValues(alpha: .82), fontSize: 13)),
                ])),
                if (Navigator.canPop(context))
                  _GlassCircle(icon: Icons.close_rounded, onTap: () => Navigator.pop(context))
                else
                  _GlassCircle(icon: Icons.refresh_rounded, onTap: _load),
              ]),
            ),
            const SizedBox(height: 18),
            // ------------------------------------------------ ring
            Center(child: _CutoffRing(data: d, ordered: mine.isNotEmpty, dish: mine.isEmpty ? null : mine.first['dish'] as String?)),
            const SizedBox(height: 18),
            // ------------------------------------------------ the week, today picked out
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: Space.page),
              child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                for (var i = 0; i < 7; i++)
                  Builder(builder: (_) {
                    final on = today.weekday - 1 == i;
                    return AnimatedContainer(
                      duration: const Duration(milliseconds: 250),
                      width: 34, height: 34,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: on ? C.of(context).sheet : Colors.white.withValues(alpha: .14),
                        border: Border.all(color: Colors.white.withValues(alpha: on ? 1 : .35)),
                      ),
                      child: Text(_days[i], style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: on ? kHeroColors[1] : Colors.white.withValues(alpha: .85))),
                    );
                  }),
              ]),
            ),
            const SizedBox(height: 22),
            // ------------------------------------------------ today's sheet
            Container(
              constraints: BoxConstraints(minHeight: MediaQuery.sizeOf(context).height * .5),
              decoration: BoxDecoration(color: C.of(context).sheet, borderRadius: const BorderRadius.vertical(top: Radius.circular(30))),
              padding: const EdgeInsets.fromLTRB(Space.page, 20, Space.page, Space.bottom),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('Today, ${today.day} ${_months[today.month - 1]} ${today.year}', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: c.inkStrong)),
                    const SizedBox(height: 2),
                    Text('${todays.length} lunch${todays.length == 1 ? '' : 'es'} ordered', style: TextStyle(fontSize: 12, color: c.ink3)),
                  ])),
                  Material(
                    color: C.of(context).bg,
                    borderRadius: BorderRadius.circular(12),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(12),
                      onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const LunchCalendar())),
                      child: SizedBox(width: 38, height: 38, child: Tooltip(message: 'Lunch calendar', child: Icon(Icons.calendar_month_rounded, size: 19, color: c.primary))),
                    ),
                  ),
                ]),
                const SizedBox(height: 16),
                if (d == null)
                  error != null ? _SheetRow(title: 'Couldn’t load lunch', subtitle: error!) : const Padding(padding: EdgeInsets.symmetric(vertical: 30), child: Center(child: LogoLoader(size: 44)))
                else ...[
                  for (final o in suggested) ...[
                    _Suggestion(
                      title: 'Lunch ${o['order_date'] == d['today'] ? 'today' : 'tomorrow'}${o['dish'] != null ? '  ·  ${o['dish']}' : ''}',
                      subtitle: 'Suggested by ${o['ordered_by_name'] ?? 'the canteen'}${o['note'] != null ? ' · ${o['note']}' : ''}',
                      onAccept: () => _reply(o['id'] as String, true),
                      onReject: () => _reply(o['id'] as String, false),
                    ),
                    const SizedBox(height: 10),
                  ],
                  for (final o in todays) ...[
                    _SheetRow(
                      title: 'Lunch${o['dish'] != null ? '  ·  ${o['dish']}' : ''}',
                      subtitle: o['guest_name'] != null ? 'Guest: ${o['guest_name']}' : o['mine'] == false ? 'Ordered for you by ${o['ordered_by_name']}' : o['for_user_id'] == me ? 'For you' : 'For ${o['for_name']}',
                      trailing: o['status'] == 'Ordered' && closed == null
                          ? Row(mainAxisSize: MainAxisSize.min, children: [
                              _Tick(done: true),
                              IconButton(tooltip: 'Cancel', visualDensity: VisualDensity.compact, icon: Icon(Icons.close_rounded, size: 18, color: c.ink3), onPressed: () => _cancel(o['id'] as String)),
                            ])
                          : Row(mainAxisSize: MainAxisSize.min, children: [statusPill(context, o['status'] as String?), const SizedBox(width: 6), _Tick(done: o['status'] != 'Cancelled')]),
                    ),
                    const SizedBox(height: 10),
                  ],
                  _SheetRow(
                    title: todays.isEmpty ? 'Lunch' : 'Add another lunch',
                    subtitle: canOrder ? 'For you, a colleague or a guest' : (closed ?? 'Ordering isn’t open'),
                    onTap: canOrder ? _add : null,
                    trailing: _Tick(done: false, add: true, enabled: canOrder),
                  ),
                ],
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Lunch the canteen suggested: accept or reject.
class _Suggestion extends StatelessWidget {
  final String title, subtitle;
  final VoidCallback onAccept, onReject;
  const _Suggestion({required this.title, required this.subtitle, required this.onAccept, required this.onReject});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      decoration: BoxDecoration(color: c.primaryTint, borderRadius: BorderRadius.circular(18), border: Border.all(color: c.primary.withValues(alpha: .35))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Icon(Icons.restaurant_rounded, size: 18, color: c.primary),
          const SizedBox(width: 8),
          Text('Suggested by the canteen', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.primary)),
        ]),
        const SizedBox(height: 6),
        Text(title, style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600, color: c.inkStrong)),
        Text(subtitle, style: TextStyle(fontSize: 12.5, color: c.ink2)),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: OutlinedButton.icon(onPressed: onReject, icon: const Icon(Icons.close_rounded, size: 18), label: const Text('Reject'))),
          const SizedBox(width: 10),
          Expanded(child: FilledButton.icon(onPressed: onAccept, icon: const Icon(Icons.check_rounded, size: 18), label: const Text('Accept'))),
        ]),
      ]),
    );
  }
}

/// The glassy ring: the arc runs down to the cut-off; inside, whether you're set for today.
class _CutoffRing extends StatelessWidget {
  final Map<String, dynamic>? data;
  final bool ordered;
  final String? dish;
  const _CutoffRing({required this.data, required this.ordered, this.dish});

  double _left() {
    final cut = '${data?['cutoff'] ?? ''}'.split(':');
    final h = int.tryParse(cut.first), m = cut.length > 1 ? int.tryParse(cut[1]) : 0;
    if (h == null) return 0;
    final now = DateTime.now();
    final start = DateTime(now.year, now.month, now.day, 6), end = DateTime(now.year, now.month, now.day, h, m ?? 0);
    if (!now.isBefore(end)) return 0;
    return (end.difference(now).inMinutes / end.difference(start).inMinutes).clamp(0.0, 1.0);
  }

  @override
  Widget build(BuildContext context) {
    final closed = data?['open'] as String?;
    final left = ordered ? 1.0 : _left();
    final (String top, String big, String bottom) = data == null
        ? ('Lunch', '…', 'Loading')
        : ordered
            ? ('You’re set', '✓', dish ?? 'Lunch ordered')
            : closed != null
                ? ('Ordering', 'Closed', 'for today')
                : ('Order by', '${data!['cutoff']}', 'Today’s lunch');
    return SizedBox(
      width: 220, height: 220,
      child: CustomPaint(
        painter: _RingPainter(left),
        child: Center(child: Container(
          width: 176, height: 176,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: RadialGradient(colors: [Colors.white.withValues(alpha: .34), Colors.white.withValues(alpha: .1)]),
            border: Border.all(color: Colors.white.withValues(alpha: .55)),
          ),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            const Icon(Icons.restaurant_rounded, color: Colors.white, size: 20),
            const SizedBox(height: 4),
            Text(top, style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w500)),
            Text(big, style: const TextStyle(color: Colors.white, fontSize: 38, fontWeight: FontWeight.w600, letterSpacing: -1)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 18),
              child: Text(bottom, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Colors.white.withValues(alpha: .8), fontSize: 11.5)),
            ),
          ]),
        )),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  final double value;
  _RingPainter(this.value);
  @override
  void paint(Canvas canvas, Size size) {
    final r = size.width / 2 - 6;
    final centre = size.center(Offset.zero);
    final track = Paint()..style = PaintingStyle.stroke..strokeWidth = 3..color = Colors.white.withValues(alpha: .25);
    canvas.drawCircle(centre, r, track);
    final sweep = 2 * math.pi * value;
    final arc = Paint()..style = PaintingStyle.stroke..strokeWidth = 3.5..strokeCap = StrokeCap.round..color = Colors.white;
    canvas.drawArc(Rect.fromCircle(center: centre, radius: r), -math.pi / 2, sweep, false, arc);
    if (value > 0 && value < 1) {
      final a = -math.pi / 2 + sweep;
      canvas.drawCircle(centre + Offset(math.cos(a) * r, math.sin(a) * r), 6, Paint()..color = Colors.white);
    }
  }
  @override
  bool shouldRepaint(_RingPainter old) => old.value != value;
}

/// A row on the white sheet: soft grey card, title and a line under it.
class _SheetRow extends StatelessWidget {
  final String title, subtitle;
  final Widget? trailing;
  final VoidCallback? onTap;
  const _SheetRow({required this.title, required this.subtitle, this.trailing, this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Material(
      color: C.of(context).bg,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 10, 14),
          child: Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15.5, color: c.inkStrong, fontWeight: FontWeight.w500)),
              const SizedBox(height: 3),
              Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.ink3)),
            ])),
            ?trailing,
          ]),
        ),
      ),
    );
  }
}

class _Tick extends StatelessWidget {
  final bool done, add, enabled;
  const _Tick({required this.done, this.add = false, this.enabled = true});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Container(
      width: 28, height: 28,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: done ? c.inkStrong : Colors.transparent,
        border: Border.all(color: done ? c.inkStrong : (enabled ? c.ink3 : c.line), width: 1.4),
      ),
      child: Icon(add ? Icons.add_rounded : Icons.check_rounded, size: 17, color: done ? Colors.white : (enabled ? c.ink2 : c.ink3)),
    );
  }
}

class _GlassCircle extends StatelessWidget {
  final IconData icon;
  final VoidCallback onTap;
  const _GlassCircle({required this.icon, required this.onTap});
  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white.withValues(alpha: .2),
        shape: CircleBorder(side: BorderSide(color: Colors.white.withValues(alpha: .45))),
        child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: SizedBox(width: 40, height: 40, child: Icon(icon, color: Colors.white, size: 20))),
      );
}

// ================================================================== ordering flow

/// Full-screen "Select" steps over the blue: who it's for, then the dish. Choices are dashed
/// pills; a round "×" cancels.
class OrderFlow extends StatefulWidget {
  final Map<String, dynamic> data;
  const OrderFlow({super.key, required this.data});
  @override
  State<OrderFlow> createState() => _OrderFlowState();
}

class _OrderFlowState extends State<OrderFlow> {
  int step = 0; // 0 who, 1 details (colleague / guest), 2 dish
  String who = 'self';
  String? dish;
  /// Colleagues chosen (several at once); ordered one by one with the same dish and note.
  final Set<String> picked = {};
  final guest = TextEditingController(), guestCo = TextEditingController(), note = TextEditingController();
  bool busy = false;

  List get colleagues => (widget.data['colleagues'] as List?) ?? const [];
  List get dishes => (widget.data['dishes'] as List?) ?? const [];

  @override
  void dispose() {
    for (final t in [guest, guestCo, note]) { t.dispose(); }
    super.dispose();
  }

  void _pickWho(String w) => setState(() { who = w; step = w == 'self' ? 2 : 1; });

  String _name(String id) => '${colleagues.firstWhere((p) => p['id'] == id, orElse: () => {'name': 'Colleague'})['name']}';

  Future<void> _order() async {
    setState(() => busy = true);
    final base = {'date': widget.data['today'], 'dish_id': dish, 'note': note.text.trim()};
    try {
      if (who == 'colleague') {
        // One order per colleague; ones that can't be ordered (already have lunch…) are reported.
        var ok = 0;
        final failed = <String>[];
        for (final id in picked) {
          try { await Api.post('/api/meals/orders', {...base, 'for': 'colleague', 'user_id': id}); ok++; }
          on ApiError catch (e) { failed.add('${_name(id)}: ${e.message}'); }
        }
        if (!mounted) return;
        if (ok > 0) toast(context, ok == 1 ? 'Lunch ordered for ${_name(picked.first)}. They’ve been told.' : 'Lunch ordered for $ok colleagues. They’ve been told.', tone: ToastTone.success);
        if (failed.isNotEmpty) toast(context, failed.join('\n'), tone: ToastTone.warning, title: failed.length == 1 ? 'One wasn’t ordered' : '${failed.length} weren’t ordered');
        if (ok > 0) Navigator.pop(context, true);
        return;
      }
      await Api.post('/api/meals/orders', {...base, 'for': who, 'guest_name': guest.text.trim(), 'guest_company': guestCo.text.trim()});
      if (!mounted) return;
      toast(context, who == 'self' ? 'Lunch ordered. You’re marked for today.' : 'Guest lunch ordered.', tone: ToastTone.success);
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final (String title, String sub) = switch (step) {
      0 => ('Who is lunch for?', 'Order in the way that suits you'),
      1 => (who == 'colleague' ? 'Select colleagues' : 'Who is the guest?', who == 'colleague'
          ? (widget.data['department'] != null ? 'People in ${widget.data['department']} · choose one or more' : 'People in your department')
          : 'Their name, and where they’re from'),
      _ => ('Select a dish', 'From today’s menu — or no preference'),
    };
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: Container(
        decoration: const BoxDecoration(gradient: kHero),
        child: SafeArea(
          child: Column(children: [
            const SizedBox(height: 18),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 220),
              child: Column(key: ValueKey(step), children: [
                Text(title, style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Text(sub, style: TextStyle(color: Colors.white.withValues(alpha: .8), fontSize: 13)),
              ]),
            ),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 260),
                transitionBuilder: (child, a) => FadeTransition(opacity: a, child: SlideTransition(position: Tween(begin: const Offset(0, .04), end: Offset.zero).animate(a), child: child)),
                child: KeyedSubtree(key: ValueKey(step), child: _body()),
              ),
            ),
            // Round cancel (or back) button, as in the design.
            Padding(
              padding: const EdgeInsets.only(bottom: 18),
              child: Column(children: [
                Material(
                  color: C.of(context).sheet,
                  shape: const CircleBorder(),
                  elevation: 3,
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: () => step == 0 ? Navigator.pop(context) : setState(() => step = step == 2 && who != 'self' ? 1 : 0),
                    child: SizedBox(width: 54, height: 54, child: Icon(step == 0 ? Icons.close_rounded : Icons.arrow_back_rounded, color: kHeroColors[1])),
                  ),
                ),
                const SizedBox(height: 6),
                Text(step == 0 ? 'Cancel' : 'Back', style: TextStyle(color: Colors.white.withValues(alpha: .9), fontSize: 12)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _body() {
    switch (step) {
      case 0:
        return _Choices(children: [
          _DashedPill(label: 'For me', icon: Icons.person_outline_rounded, onTap: () => _pickWho('self')),
          _DashedPill(label: 'For colleagues', icon: Icons.group_outlined, onTap: () => _pickWho('colleague')),
          _DashedPill(label: 'For a guest', icon: Icons.badge_outlined, onTap: () => _pickWho('guest')),
        ]);
      case 1:
        if (who == 'colleague') {
          if (colleagues.isEmpty) {
            // Say why there's nobody to choose.
            return Center(child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 36),
              child: Text(
                widget.data['department'] == null
                    ? 'You’re not in a department yet, so there are no colleagues to order for. Ask your Company Admin to add you to your department.'
                    : 'Nobody else in ${widget.data['department']} can be ordered for right now.',
                textAlign: TextAlign.center, style: TextStyle(color: Colors.white.withValues(alpha: .9), fontSize: 15, height: 1.4)),
            ));
          }
          return Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(32, 6, 32, 0),
              child: Row(children: [
                Text('${picked.length} selected', style: TextStyle(color: Colors.white.withValues(alpha: .85), fontSize: 13)),
                const Spacer(),
                TextButton(
                  style: TextButton.styleFrom(foregroundColor: Colors.white),
                  onPressed: () => setState(() => picked.length == colleagues.length ? picked.clear() : picked.addAll(colleagues.map((p) => p['id'] as String))),
                  child: Text(picked.length == colleagues.length ? 'Clear' : 'Select all'),
                ),
              ]),
            ),
            Expanded(child: _Choices(scroll: true, children: [
              for (final p in colleagues)
                _DashedPill(label: '${p['name']}', icon: Icons.person_outline_rounded, selected: picked.contains(p['id']),
                    onTap: () => setState(() => picked.contains(p['id']) ? picked.remove(p['id']) : picked.add(p['id'] as String))),
            ])),
            Padding(
              padding: const EdgeInsets.fromLTRB(32, 0, 32, 14),
              child: _DashedPill(label: picked.isEmpty ? 'Choose at least one' : 'Next · ${picked.length}', icon: Icons.arrow_forward_rounded, solid: true,
                  onTap: () { if (picked.isNotEmpty) setState(() => step = 2); }),
            ),
          ]);
        }
        return Center(child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            _DashedField(controller: guest, hint: 'Guest name', autofocus: true),
            const SizedBox(height: 14),
            _DashedField(controller: guestCo, hint: 'Company / visiting from (optional)'),
            const SizedBox(height: 22),
            _DashedPill(label: 'Next', icon: Icons.arrow_forward_rounded, solid: true, onTap: () {
              if (guest.text.trim().isEmpty) { toast(context, 'Enter the guest’s name.', tone: ToastTone.error); return; }
              setState(() => step = 2);
            }),
          ]),
        ));
      default:
        return Column(children: [
          Expanded(child: _Choices(scroll: true, children: [
            _DashedPill(label: 'No preference', icon: Icons.shuffle_rounded, selected: dish == null, onTap: () => setState(() => dish = null)),
            for (final x in dishes)
              _DashedPill(label: '${x['name']}', icon: Icons.ramen_dining_outlined, selected: dish == x['id'], onTap: () => setState(() => dish = x['id'] as String)),
          ])),
          Padding(
            padding: const EdgeInsets.fromLTRB(32, 0, 32, 14),
            child: Column(children: [
              _DashedField(controller: note, hint: 'Note for the kitchen (optional)'),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity, height: 52,
                child: FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: kHeroColors[1], foregroundColor: Colors.white, shape: const StadiumBorder()),
                  onPressed: busy ? null : _order,
                  child: Text(busy ? 'Ordering…' : who == 'self' ? 'Order my lunch' : who == 'colleague'
                      ? (picked.length == 1 ? 'Order for ${_name(picked.first)}' : 'Order for ${picked.length} colleagues') : 'Order for ${guest.text.trim()}'),
                ),
              ),
            ]),
          ),
        ]);
    }
  }
}

class _Choices extends StatelessWidget {
  final List<Widget> children;
  final bool scroll;
  const _Choices({required this.children, this.scroll = false});
  @override
  Widget build(BuildContext context) {
    final col = Column(mainAxisSize: MainAxisSize.min, children: [for (final c in children) Padding(padding: const EdgeInsets.symmetric(vertical: 9), child: c)]);
    return Center(child: scroll ? SingleChildScrollView(padding: const EdgeInsets.symmetric(vertical: 20), child: col) : col);
  }
}

/// A choice with a dashed outline (filled white when picked).
class _DashedPill extends StatelessWidget {
  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final bool selected, solid;
  const _DashedPill({required this.label, required this.icon, required this.onTap, this.selected = false, this.solid = false});
  @override
  Widget build(BuildContext context) {
    final filled = selected || solid;
    return GestureDetector(
      onTap: onTap,
      child: CustomPaint(
        painter: filled ? null : _DashPainter(radius: 26),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          padding: const EdgeInsets.symmetric(horizontal: 26, vertical: 14),
          decoration: BoxDecoration(
            color: filled ? C.of(context).sheet : Colors.white.withValues(alpha: .1),
            borderRadius: BorderRadius.circular(26),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 18, color: filled ? kHeroColors[1] : Colors.white),
            const SizedBox(width: 10),
            Text(label, style: TextStyle(color: filled ? kHeroColors[1] : Colors.white, fontSize: 15, fontWeight: FontWeight.w500)),
          ]),
        ),
      ),
    );
  }
}

class _DashedField extends StatelessWidget {
  final TextEditingController controller;
  final String hint;
  final bool autofocus;
  const _DashedField({required this.controller, required this.hint, this.autofocus = false});
  @override
  Widget build(BuildContext context) => CustomPaint(
        painter: _DashPainter(radius: 22),
        child: TextField(
          controller: controller,
          autofocus: autofocus,
          textCapitalization: TextCapitalization.sentences,
          style: const TextStyle(color: Colors.white, fontSize: 15),
          cursorColor: Colors.white,
          decoration: InputDecoration(
            hintText: hint, hintStyle: TextStyle(color: Colors.white.withValues(alpha: .7)),
            filled: true, fillColor: Colors.white.withValues(alpha: .1),
            contentPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
            enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
            focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
          ),
        ),
      );
}

/// A dashed rounded outline, as on the design's choices.
class _DashPainter extends CustomPainter {
  final double radius;
  _DashPainter({required this.radius});
  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()..addRRect(RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(radius)));
    final paint = Paint()..style = PaintingStyle.stroke..strokeWidth = 1.3..color = Colors.white.withValues(alpha: .85);
    for (final m in path.computeMetrics()) {
      var d = 0.0;
      while (d < m.length) {
        canvas.drawPath(m.extractPath(d, d + 5), paint);
        d += 9;
      }
    }
  }
  @override
  bool shouldRepaint(_DashPainter old) => old.radius != radius;
}
