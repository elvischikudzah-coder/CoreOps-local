// Lunch calendar (monthly), in the schedule design and the app's colours: every day of the month
// as a circle under its weekday — a green tick when you had lunch, a red cross on a past working
// day without it, an empty circle for days to come; today has a navy ring. Tap a lunch day to see
// the dish and who ordered it.
import 'package:flutter/material.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';

const _months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

class LunchCalendar extends StatefulWidget {
  const LunchCalendar({super.key});
  @override
  State<LunchCalendar> createState() => _LunchCalendarState();
}

class _LunchCalendarState extends State<LunchCalendar> {
  DateTime month = DateTime(DateTime.now().year, DateTime.now().month);
  Set<String> days = {};
  List items = const [];
  bool loading = true;
  String? error;

  String get key => '${month.year}-${month.month.toString().padLeft(2, '0')}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      final r = await Api.get('/api/meals/mine?month=$key');
      days = ((r['days'] as List?) ?? const []).map((d) => '$d').toSet();
      items = (r['items'] as List?) ?? const [];
    } on ApiError catch (e) {
      error = e.message;
    }
    if (mounted) setState(() => loading = false);
  }

  void _shift(int by) {
    final next = DateTime(month.year, month.month + by);
    if (next.isAfter(DateTime(DateTime.now().year, DateTime.now().month + 1))) return;
    setState(() => month = next);
    _load();
  }

  void _show(String iso) {
    final m = items.cast<Map?>().firstWhere((x) => x?['meal_date'] == iso, orElse: () => null);
    showModalBottomSheet(
      context: context,
      showDragHandle: true,
      builder: (ctx) {
        final c = C.of(ctx);
        final rows = [
          ('Meal', m?['meal_type'] ?? 'Lunch'), ('Dish', m?['dish']), ('Ordered by', m == null ? null : (m['ordered_for_me'] == 1 || m['ordered_for_me'] == true) ? m['ordered_by_name'] : 'You'),
          ('Served', m?['served_at'] == null ? null : niceDate(m!['served_at'] as String)), ('Marked by', m?['marked_by_name']), ('Note', m?['note']),
        ];
        return SafeArea(child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Container(width: 40, height: 40, decoration: BoxDecoration(color: c.success.withValues(alpha: .14), shape: BoxShape.circle), child: Icon(Icons.check_rounded, color: c.success)),
              const SizedBox(width: 12),
              Expanded(child: Text(niceDate(iso), style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: c.inkStrong))),
            ]),
            const SizedBox(height: 8),
            for (final r in rows)
              if (r.$2 != null && '${r.$2}'.isNotEmpty)
                Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(children: [
                  SizedBox(width: 110, child: Text(r.$1, style: TextStyle(color: c.ink2, fontSize: 13))),
                  Expanded(child: Text('${r.$2}', textAlign: TextAlign.right, style: TextStyle(color: c.inkStrong, fontSize: 14))),
                ])),
          ]),
        ));
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final first = DateTime(month.year, month.month, 1);
    final count = DateTime(month.year, month.month + 1, 0).day;
    final lead = first.weekday - 1; // Monday first
    final had = days.length;
    final working = [for (var d = 1; d <= count; d++) DateTime(month.year, month.month, d)]
        .where((d) => d.weekday <= 5 && d.isBefore(today)).length;
    return GlassPage(
      title: 'Lunch calendar',
      onRefresh: _load,
      children: [
        // Month picker, as the design's year pill.
        Center(child: Material(
          color: C.of(context).glass.withValues(alpha: .85),
          borderRadius: BorderRadius.circular(99),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            IconButton(tooltip: 'Previous month', icon: Icon(Icons.chevron_left_rounded, color: c.inkStrong), onPressed: () => _shift(-1)),
            Icon(Icons.calendar_month_outlined, size: 18, color: c.primary),
            const SizedBox(width: 6),
            Text('${_months[month.month - 1]} ${month.year}', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.inkStrong)),
            IconButton(tooltip: 'Next month', icon: Icon(Icons.chevron_right_rounded, color: c.inkStrong), onPressed: () => _shift(1)),
          ]),
        )),
        const SizedBox(height: 16),
        Glass(
          padding: const EdgeInsets.fromLTRB(12, 16, 12, 18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: Row(children: [
                Expanded(child: Text(_months[month.month - 1], style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: c.inkStrong))),
                Text('$had lunch${had == 1 ? '' : 'es'}${working > 0 ? ' · $working working day${working == 1 ? '' : 's'} so far' : ''}', style: TextStyle(fontSize: 12, color: c.ink2)),
              ]),
            ),
            const SizedBox(height: 14),
            Row(children: [
              for (final w in ['M', 'T', 'W', 'T', 'F', 'S', 'S'])
                Expanded(child: Center(child: Text(w, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.ink2)))),
            ]),
            const SizedBox(height: 10),
            if (loading)
              const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: LogoLoader(size: 44)))
            else if (error != null)
              Padding(padding: const EdgeInsets.symmetric(vertical: 30), child: Center(child: Text(error!, textAlign: TextAlign.center, style: TextStyle(color: c.ink2))))
            else
              GridView.count(
                crossAxisCount: 7,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 6,
                childAspectRatio: .78,
                children: [
                  for (var i = 0; i < lead; i++) const SizedBox.shrink(),
                  for (var d = 1; d <= count; d++)
                    Builder(builder: (_) {
                      final day = DateTime(month.year, month.month, d);
                      final iso = '$key-${d.toString().padLeft(2, '0')}';
                      final ate = days.contains(iso);
                      final past = day.isBefore(today);
                      final weekend = day.weekday > 5;
                      final isToday = day == today;
                      final (Color? fill, IconData? icon) = ate
                          ? (c.success, Icons.check_rounded)
                          : past && !weekend
                              ? (c.error, Icons.close_rounded)
                              : (null, null);
                      return GestureDetector(
                        onTap: ate ? () => _show(iso) : null,
                        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                          Text('$d', style: TextStyle(fontSize: 11.5, fontWeight: isToday ? FontWeight.w700 : FontWeight.w500, color: isToday ? c.primary : c.inkBody)),
                          const SizedBox(height: 3),
                          AnimatedContainer(
                            duration: const Duration(milliseconds: 250),
                            width: 30, height: 30,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: fill ?? c.glass.withValues(alpha: weekend ? (c.isDark ? .25 : .35) : (c.isDark ? .55 : .8)),
                              border: Border.all(
                                color: isToday ? c.primary : fill != null ? Colors.transparent : c.ink3.withValues(alpha: weekend ? .25 : (c.isDark ? .35 : .5)),
                                width: isToday ? 2.2 : 1.2,
                              ),
                              boxShadow: fill == null ? null : [BoxShadow(color: fill.withValues(alpha: .35), blurRadius: 8, offset: const Offset(0, 3))],
                            ),
                            child: icon == null ? null : Icon(icon, size: 18, color: Colors.white),
                          ),
                        ]),
                      );
                    }),
                ],
              ),
          ]),
        ),
        const SizedBox(height: 14),
        Wrap(alignment: WrapAlignment.center, spacing: 16, runSpacing: 8, children: [
          _Key(color: c.success, icon: Icons.check_rounded, label: 'Had lunch'),
          _Key(color: c.error, icon: Icons.close_rounded, label: 'No lunch'),
          _Key(color: null, icon: null, label: 'To come'),
          _Key(color: null, icon: null, label: 'Today', ring: c.primary),
        ]),
      ],
    );
  }
}

class _Key extends StatelessWidget {
  final Color? color, ring;
  final IconData? icon;
  final String label;
  const _Key({required this.color, required this.icon, required this.label, this.ring});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(
        width: 16, height: 16,
        decoration: BoxDecoration(shape: BoxShape.circle, color: color ?? c.glass, border: Border.all(color: ring ?? (color == null ? c.ink3 : Colors.transparent), width: ring != null ? 2 : 1)),
        child: icon == null ? null : Icon(icon, size: 11, color: Colors.white),
      ),
      const SizedBox(width: 6),
      Text(label, style: TextStyle(fontSize: 12, color: c.ink2)),
    ]);
  }
}
