// Profile → Appearance: choose the style and how glassy the app is. Changes show straight away.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/appearance/bloc/appearance_cubit.dart';

class AppearanceScreen extends StatelessWidget {
  const AppearanceScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<AppearanceCubit, AppearanceState>(builder: (context, st) {
      final cubit = context.read<AppearanceCubit>();
      return GlassPage(
        title: 'Appearance',
        children: [
          const SectionTitle('Theme'),
          SegmentedButton<ThemeMode>(
            segments: const [
              ButtonSegment(value: ThemeMode.system, icon: Icon(Icons.brightness_auto_outlined), label: Text('System')),
              ButtonSegment(value: ThemeMode.light, icon: Icon(Icons.light_mode_outlined), label: Text('Light')),
              ButtonSegment(value: ThemeMode.dark, icon: Icon(Icons.dark_mode_outlined), label: Text('Dark')),
            ],
            selected: {st.mode},
            showSelectedIcon: false,
            onSelectionChanged: (v) => cubit.setMode(v.first),
          ),
          Padding(padding: const EdgeInsets.only(top: 6, bottom: 4), child: Text('System follows your phone’s light or dark setting.', style: TextStyle(fontSize: 12, color: c.ink2))),
          const SectionTitle('Style'),
          GridView.count(
            crossAxisCount: 3,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: Space.gap,
            crossAxisSpacing: Space.gap,
            childAspectRatio: .85,
            children: [
              for (final s in UiStyle.values)
                GestureDetector(
                  onTap: () => cubit.setStyle(s),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 250),
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: st.style == s ? c.primary : Colors.white.withValues(alpha: .8), width: st.style == s ? 2 : 1),
                      color: Colors.white.withValues(alpha: .35),
                    ),
                    child: Column(children: [
                      Expanded(child: _Preview(s)),
                      const SizedBox(height: 6),
                      Text(s.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.inkStrong, fontWeight: st.style == s ? FontWeight.w600 : FontWeight.w400)),
                    ]),
                  ),
                ),
            ],
          ),
          const SectionTitle('Glass and transparency'),
          Glass(
            child: Opacity(
              opacity: st.style == UiStyle.glass ? 1 : .5,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('How much of the background shows through.', style: TextStyle(color: c.ink2, fontSize: 13)),
                Slider(
                  value: st.glass,
                  min: 0,
                  max: 100,
                  divisions: 20,
                  label: '${st.glass.round()}%',
                  onChanged: st.style == UiStyle.glass ? cubit.setGlass : null,
                ),
                Row(children: [
                  Text('Solid', style: TextStyle(fontSize: 11.5, color: c.ink3)),
                  const Spacer(),
                  Text('${st.glass.round()}%', style: TextStyle(fontSize: 12, color: c.ink2)),
                  const Spacer(),
                  Text('Glassy', style: TextStyle(fontSize: 11.5, color: c.ink3)),
                ]),
                if (st.style != UiStyle.glass) Padding(padding: const EdgeInsets.only(top: 8), child: Text('Choose the Glass style to adjust this.', style: TextStyle(fontSize: 11.5, color: c.ink3))),
              ]),
            ),
          ),
          const SectionTitle('Preview'),
          Glass(child: Row(children: [
            const IconBubble(Icons.receipt_long_outlined, size: 40),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Gain Cash & Carry', style: TextStyle(fontWeight: FontWeight.w500, color: c.inkStrong)),
              Text('USD 20.70 · Meals', style: TextStyle(fontSize: 12.5, color: c.ink2)),
            ])),
          ])),
        ],
      );
    });
  }
}

class _Preview extends StatelessWidget {
  final UiStyle s;
  const _Preview(this.s);
  @override
  Widget build(BuildContext context) {
    final page = switch (s) {
      UiStyle.neumorphic => const Color(0xFFE4E9F1),
      UiStyle.skeuomorphic => const Color(0xFFE9E4DA),
      _ => const Color(0xFFE7EBF1),
    };
    return Container(
      decoration: BoxDecoration(
        color: page,
        borderRadius: BorderRadius.circular(12),
        gradient: s == UiStyle.glass ? const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFE7EBF1), Color(0xFF93A3BB)]) : null,
      ),
      alignment: Alignment.center,
      child: FractionallySizedBox(widthFactor: .66, heightFactor: .5, child: Container(decoration: surfaceDecoration(s, 8, 50, C.of(context)))),
    );
  }
}
