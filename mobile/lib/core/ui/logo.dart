// The Vantora mark: a "V" on a tile, its right arm split into two thin parallel lines — the same
// drawing as the web app. Black and white, following the theme: a black tile with a white V in light
// mode, a white tile with a black V in dark mode.
// Loading: the V's outline is drawn, it fills in, the cut appears, the tile breathes.


import 'package:flutter/material.dart';


/// The mark as SVG (for places that need a picture, e.g. notifications).
String markSvg({bool withO = true, bool dark = true}) {
  final tile = dark ? '#FFFFFF' : '#111111', ink = dark ? '#000000' : '#FFFFFF';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="$tile"/>'
      '<path fill="$ink" d="M8.5 11.5H16.3L24 30.6 31.7 11.5H39.5L27 38.5H21Z"/>'
      '${withO ? '<path fill="$tile" d="M34.7 11.5H36.5L25.6 35.2 24.7 33.2Z"/>' : ''}</svg>';
}

Path _v(double k) => Path()
  ..moveTo(8.5 * k, 11.5 * k)..lineTo(16.3 * k, 11.5 * k)..lineTo(24 * k, 30.6 * k)..lineTo(31.7 * k, 11.5 * k)
  ..lineTo(39.5 * k, 11.5 * k)..lineTo(27 * k, 38.5 * k)..lineTo(21 * k, 38.5 * k)..close();

Path _cut(double k) => Path()
  ..moveTo(34.7 * k, 11.5 * k)..lineTo(36.5 * k, 11.5 * k)..lineTo(25.6 * k, 35.2 * k)..lineTo(24.7 * k, 33.2 * k)..close();

/// Draws the mark. [draw] 0→1 traces the outline, [fill] 0→1 fills it, [cut] 0→1 shows the split.
class _MarkPainter extends CustomPainter {
  final double draw, fill, cut;
  final bool dark;
  const _MarkPainter({this.draw = 1, this.fill = 1, this.cut = 1, this.dark = false});

  @override
  void paint(Canvas canvas, Size size) {
    final k = size.width / 48;
    final r = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(12 * k));
    final tile = dark ? Colors.white : const Color(0xFF111111), ink = dark ? Colors.black : Colors.white;
    canvas.drawRRect(r, Paint()..color = tile);
    final v = _v(k);
    if (fill > 0) canvas.drawPath(v, Paint()..color = ink.withValues(alpha: fill));
    if (draw < 1 || fill < 1) {
      final stroke = Paint()..color = ink..style = PaintingStyle.stroke..strokeWidth = 1.6 * k..strokeJoin = StrokeJoin.round;
      for (final m in v.computeMetrics()) { canvas.drawPath(m.extractPath(0, m.length * draw), stroke); }
    }
    if (cut > 0) canvas.drawPath(_cut(k), Paint()..color = tile.withValues(alpha: cut));
  }

  @override
  bool shouldRepaint(_MarkPainter o) => o.draw != draw || o.fill != fill || o.cut != cut || o.dark != dark;
}

/// The mark on its white tile (the same in light and dark mode).
class CoreOpsMark extends StatelessWidget {
  final double size;
  const CoreOpsMark({super.key, this.size = 40});
  @override
  Widget build(BuildContext context) =>
      SizedBox(width: size, height: size, child: CustomPaint(painter: _MarkPainter(dark: Theme.of(context).brightness == Brightness.dark)));
}

typedef VantoraMark = CoreOpsMark;

/// Loading: the V draws itself, fills with the gradient, the cut appears; the tile breathes.
class LogoLoader extends StatefulWidget {
  final double size;
  final String? label;
  const LogoLoader({super.key, this.size = 72, this.label});
  @override
  State<LogoLoader> createState() => _LogoLoaderState();
}

class _LogoLoaderState extends State<LogoLoader> with SingleTickerProviderStateMixin {
  late final AnimationController a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1900))..repeat();

  @override
  void dispose() {
    a.dispose();
    super.dispose();
  }

  double _seg(double t, double from, double to) => Curves.easeInOut.transform(((t - from) / (to - from)).clamp(0.0, 1.0));

  @override
  Widget build(BuildContext context) {
    final s = widget.size;
    final reduce = MediaQuery.of(context).disableAnimations;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Semantics(
      label: widget.label ?? 'Loading',
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          width: s * 1.5,
          height: s * 1.5,
          child: AnimatedBuilder(
            animation: a,
            builder: (_, _) {
              final t = reduce ? .75 : a.value;
              // 0–45%: outline drawn · 45–65%: filled · 65–85%: held · 85–100%: fades for the next turn.
              final draw = _seg(t, 0, .45);
              final fill = t < .85 ? _seg(t, .45, .65) : 1 - _seg(t, .85, 1);
              final cut = t < .85 ? _seg(t, .5, .65) : 1 - _seg(t, .85, 1);
              final pulse = t < .7 ? t / .7 : 1.0;
              return Stack(alignment: Alignment.center, children: [
                Opacity(
                  opacity: .28 * (1 - pulse),
                  child: Container(
                    width: s * (1 + pulse * .35), height: s * (1 + pulse * .35),
                    decoration: BoxDecoration(color: dark ? Colors.white : const Color(0xFF111111), borderRadius: BorderRadius.circular(s * .28)),
                  ),
                ),
                Container(
                  width: s, height: s,
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(s * .25), boxShadow: const [BoxShadow(color: Color(0x22000000), blurRadius: 14, offset: Offset(0, 5))]),
                  child: CustomPaint(painter: _MarkPainter(draw: draw, fill: fill, cut: cut, dark: dark)),
                ),
              ]);
            },
          ),
        ),
        if (widget.label != null) ...[const SizedBox(height: 10), Text(widget.label!, style: TextStyle(fontSize: 13, color: dark ? const Color(0xFFA0A0A0) : const Color(0xFF666666)))],
      ]),
    );
  }
}

/// A whole screen that is loading: the animated mark, centred.
class LoadingView extends StatelessWidget {
  final String? label;
  const LoadingView({super.key, this.label});
  @override
  Widget build(BuildContext context) => Center(child: LogoLoader(size: 56, label: label));
}

/// Inline loading (inside a card or a list): a small animated mark.
class Loading extends StatelessWidget {
  final double height;
  const Loading({super.key, this.height = 120});
  @override
  Widget build(BuildContext context) => SizedBox(height: height, child: const Center(child: LogoLoader(size: 32)));
}

