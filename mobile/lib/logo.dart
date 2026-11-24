// The CoreOps mark ("C" + angular "O"), same drawing as the web app, in black and white.
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

const _c = 'M21 9a15 15 0 1 0 10.6 25.6l-4-4A9.4 9.4 0 1 1 27.6 17.4l4-4A14.9 14.9 0 0 0 21 9z';
const _o = 'M32 15.5l8.5 8.5L32 32.5 23.5 24zM32 20.6L28.6 24l3.4 3.4 3.4-3.4z';
/// Black and white: a light tile with a dark mark on dark screens, and the reverse on light ones.
String markSvg({bool withO = true, bool dark = true}) {
  final tile = dark ? '#F2F2F6' : '#111114', ink = dark ? '#0A0A0C' : '#FFFFFF';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="14" fill="$tile"/>'
      '<path fill="$ink" fill-rule="evenodd" d="$_c"/>${withO ? '<path fill="$ink" fill-rule="evenodd" d="$_o"/>' : ''}</svg>';
}

String _oOnly(bool dark) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="${dark ? '#0A0A0C' : '#FFFFFF'}" fill-rule="evenodd" d="$_o"/></svg>';

class CoreOpsMark extends StatelessWidget {
  final double size;
  const CoreOpsMark({super.key, this.size = 40});
  @override
  Widget build(BuildContext context) => SvgPicture.string(markSvg(dark: Theme.of(context).brightness == Brightness.dark), width: size, height: size);
}

/// Loading: the "O" turns and the tile breathes (like the web loader).
class LogoLoader extends StatefulWidget {
  final double size;
  final String? label;
  const LogoLoader({super.key, this.size = 72, this.label});
  @override
  State<LogoLoader> createState() => _LogoLoaderState();
}

class _LogoLoaderState extends State<LogoLoader> with SingleTickerProviderStateMixin {
  late final AnimationController a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600))..repeat();

  @override
  void dispose() {
    a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.size;
    final reduce = MediaQuery.of(context).disableAnimations;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Semantics(
      label: widget.label ?? 'Loading',
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          width: s * 1.6,
          height: s * 1.6,
          child: AnimatedBuilder(
            animation: a,
            builder: (_, __) {
              final t = reduce ? 0.0 : a.value;
              final turn = Curves.easeInOut.transform((t / .6).clamp(0, 1)) * math.pi;
              return Stack(alignment: Alignment.center, children: [
                Opacity(
                  opacity: (1 - t) * .5,
                  child: Container(width: s * (1 + t * .6), height: s * (1 + t * .6),
                      decoration: BoxDecoration(color: dark ? Colors.white : Colors.black, borderRadius: BorderRadius.circular(s * .3))),
                ),
                SvgPicture.string(markSvg(withO: false, dark: dark), width: s, height: s),
                // The O turns around its own centre (32,24 in the 48-unit drawing).
                SizedBox(
                  width: s,
                  height: s,
                  child: Transform.rotate(angle: turn, origin: Offset(s * (32 - 24) / 48, 0), child: SvgPicture.string(_oOnly(dark), width: s, height: s)),
                ),
              ]);
            },
          ),
        ),
        if (widget.label != null) ...[const SizedBox(height: 8), Text(widget.label!, style: const TextStyle(fontSize: 13, color: Color(0xFF9A9AA6)))],
      ]),
    );
  }
}
