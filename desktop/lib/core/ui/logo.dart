// The CoreOps mark ("C" + angular "O"), same drawing as the web app, in black and white.
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

const _c = 'M21 9a15 15 0 1 0 10.6 25.6l-4-4A9.4 9.4 0 1 1 27.6 17.4l4-4A14.9 14.9 0 0 0 21 9z';
const _o = 'M32 15.5l8.5 8.5L32 32.5 23.5 24zM32 20.6L28.6 24l3.4 3.4 3.4-3.4z';
/// Black and white: a light tile with a dark mark on dark screens, and the reverse on light ones.
String markSvg({bool withO = true, bool dark = true}) {
  final tile = dark ? '#FFFFFF' : '#111111', ink = dark ? '#000000' : '#FFFFFF';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="14" fill="$tile"/>'
      '<path fill="$ink" fill-rule="evenodd" d="$_c"/>${withO ? '<path fill="$ink" fill-rule="evenodd" d="$_o"/>' : ''}</svg>';
}

String _oOnly(bool dark) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="${dark ? '#000000' : '#FFFFFF'}" fill-rule="evenodd" d="$_o"/></svg>';

class CoreOpsMark extends StatelessWidget {
  final double size;
  const CoreOpsMark({super.key, this.size = 40});
  @override
  Widget build(BuildContext context) => SvgPicture.string(markSvg(dark: Theme.of(context).brightness == Brightness.dark), width: size, height: size);
}

/// Loading: the diamond on the "C" spins and the tile breathes (same as the web and desktop).
class LogoLoader extends StatefulWidget {
  final double size;
  final String? label;
  const LogoLoader({super.key, this.size = 72, this.label});
  @override
  State<LogoLoader> createState() => _LogoLoaderState();
}

class _LogoLoaderState extends State<LogoLoader> with SingleTickerProviderStateMixin {
  late final AnimationController a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100))..repeat();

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
          width: s * 1.5,
          height: s * 1.5,
          child: AnimatedBuilder(
            animation: a,
            builder: (_, _) {
              final t = reduce ? 0.0 : a.value;
              // One full turn per cycle, easing in and out so it reads as a spin, not a wobble.
              final turn = Curves.easeInOutCubic.transform(t) * math.pi;
              final pulse = (math.sin(t * math.pi * 2) + 1) / 2;
              return Stack(alignment: Alignment.center, children: [
                Opacity(
                  opacity: .18 * pulse,
                  child: Container(width: s * (1.08 + pulse * .3), height: s * (1.08 + pulse * .3),
                      decoration: BoxDecoration(color: dark ? Colors.white : const Color(0xFF111111), borderRadius: BorderRadius.circular(s * .32))),
                ),
                SvgPicture.string(markSvg(withO: false, dark: dark), width: s, height: s),
                // The diamond spins around its own centre (32,24 in the 48-unit drawing).
                SizedBox(
                  width: s,
                  height: s,
                  child: Transform.rotate(angle: turn * 2, origin: Offset(s * (32 - 24) / 48, 0), child: SvgPicture.string(_oOnly(dark), width: s, height: s)),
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

/// A whole screen that is loading: the spinning mark, centred.
class LoadingView extends StatelessWidget {
  final String? label;
  const LoadingView({super.key, this.label});
  @override
  Widget build(BuildContext context) => Center(child: LogoLoader(size: 56, label: label));
}

/// Inline loading (inside a card or a list): a small spinning mark.
class Loading extends StatelessWidget {
  final double height;
  const Loading({super.key, this.height = 120});
  @override
  Widget build(BuildContext context) => SizedBox(height: height, child: const Center(child: LogoLoader(size: 32)));
}
