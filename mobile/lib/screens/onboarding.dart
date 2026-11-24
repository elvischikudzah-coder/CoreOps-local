// First run: three short screens (illustration on top, title, text, dots, purple button).
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../logo.dart';
import '../theme.dart';

class Onboarding extends StatefulWidget {
  final VoidCallback onDone;
  const Onboarding({super.key, required this.onDone});
  @override
  State<Onboarding> createState() => _OnboardingState();
}

class _Slide {
  final String title, text, button;
  final List<String> tags;
  final IconData icon;
  const _Slide(this.title, this.text, this.button, this.tags, this.icon);
}

const _slides = [
  _Slide('Welcome to CoreOps', 'Expenses, receipts, meals, vehicles and your company network — in your pocket, with the same access you have on the web.',
      'Get started', ['Receipts', 'Meals', 'Fleet', 'Map'], Icons.auto_awesome),
  _Slide('Snap a receipt, we do the rest', 'Line the receipt up in the frame. Blurry photos are refused, the receipt is read on your phone, and it syncs to CoreOps — even if you were offline.',
      'Next', ['Aligned', 'Sharp', 'Offline'], Icons.document_scanner_outlined),
  _Slide('Lunch, ordered', 'Order food for today or the week ahead — for yourself, a colleague in your department or a guest.', 'Next', ['Me', 'Colleague', 'Guest'], Icons.restaurant_outlined),
  _Slide('Find your way', 'All company locations on a map, nearest first, with directions and arrival time.', 'Continue', ['Nearest', 'Directions', 'ETA'], Icons.near_me_outlined),
];

class _OnboardingState extends State<Onboarding> with SingleTickerProviderStateMixin {
  final pc = PageController();
  int page = 0;
  late final AnimationController wave = AnimationController(vsync: this, duration: const Duration(seconds: 6))..repeat();

  @override
  void dispose() {
    wave.dispose();
    pc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Scaffold(
      backgroundColor: c.frame,
      body: SafeArea(
        child: Column(children: [
          Align(alignment: Alignment.centerRight, child: TextButton(onPressed: widget.onDone, child: const Text('Skip'))),
          Expanded(
            child: PageView.builder(
              controller: pc,
              itemCount: _slides.length,
              onPageChanged: (i) => setState(() => page = i),
              itemBuilder: (_, i) {
                final s = _slides[i];
                return Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 28),
                  child: Column(children: [
                    const SizedBox(height: 8),
                    Text(s.title, textAlign: TextAlign.center, style: TextStyle(fontSize: 26, height: 1.2, fontWeight: FontWeight.w700, color: c.inkStrong)),
                    const SizedBox(height: 12),
                    Text(s.text, textAlign: TextAlign.center, style: TextStyle(fontSize: 15, height: 1.45, color: c.ink2)),
                    Expanded(child: _Art(slide: s, i: i, wave: wave)),
                  ]),
                );
              },
            ),
          ),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            for (var i = 0; i < _slides.length; i++)
              AnimatedContainer(duration: const Duration(milliseconds: 250), margin: const EdgeInsets.all(3), width: i == page ? 18 : 6, height: 6,
                  decoration: BoxDecoration(color: i == page ? c.primary : c.line, borderRadius: BorderRadius.circular(3))),
          ]),
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
            child: SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: () => page == _slides.length - 1 ? widget.onDone() : pc.nextPage(duration: const Duration(milliseconds: 350), curve: Curves.easeOutCubic),
                child: Text(_slides[page].button),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

/// The illustration: glowing waves through the CoreOps mark, with floating labels.
class _Art extends StatelessWidget {
  final _Slide slide;
  final int i;
  final AnimationController wave;
  const _Art({required this.slide, required this.i, required this.wave});

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return LayoutBuilder(builder: (_, box) {
      final w = box.maxWidth, h = box.maxHeight;
      final spots = [const Offset(.12, .28), const Offset(.72, .2), const Offset(.08, .74), const Offset(.74, .76)];
      return Stack(alignment: Alignment.center, children: [
        AnimatedBuilder(animation: wave, builder: (_, __) => CustomPaint(size: Size(w, h), painter: _Waves(wave.value, c.primary, c.secondary))),
        Container(
          width: 96, height: 96,
          decoration: BoxDecoration(shape: BoxShape.circle, color: c.surface, boxShadow: [BoxShadow(color: c.primary.withValues(alpha: .45), blurRadius: 40, spreadRadius: 4)]),
          child: Center(child: i == 0 ? const CoreOpsMark(size: 56) : Icon(slide.icon, size: 40, color: c.primary)),
        ),
        for (var k = 0; k < slide.tags.length && k < spots.length; k++)
          Positioned(
            left: spots[k].dx * w, top: spots[k].dy * h,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: c.line)),
              child: Text(slide.tags[k], style: TextStyle(fontSize: 12, color: c.ink2)),
            ),
          ),
      ]);
    });
  }
}

class _Waves extends CustomPainter {
  final double t;
  final Color a, b;
  _Waves(this.t, this.a, this.b);
  @override
  void paint(Canvas canvas, Size s) {
    final mid = s.height / 2;
    for (var k = 0; k < 7; k++) {
      final p = Path();
      final amp = 18.0 + k * 6;
      final phase = t * 2 * math.pi + k * .6;
      for (double x = 0; x <= s.width; x += 4) {
        final env = math.sin(math.pi * x / s.width); // tall in the middle, flat at the edges
        final y = mid + math.sin(x / s.width * 4 * math.pi + phase) * amp * env;
        x == 0 ? p.moveTo(x, y) : p.lineTo(x, y);
      }
      canvas.drawPath(p, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.6
        ..shader = LinearGradient(colors: [a.withValues(alpha: .1), (k.isEven ? a : b).withValues(alpha: .7), a.withValues(alpha: .1)]).createShader(Offset.zero & s));
    }
  }

  @override
  bool shouldRepaint(_Waves o) => o.t != t;
}
