// First run: three short screens in the design's style (progress line with "1/3", large light
// title, a frosted preview of the feature, Skip / Next).
import 'package:flutter/material.dart';

import '../glass.dart';
import '../logo.dart';
import '../theme.dart';

class Onboarding extends StatefulWidget {
  final VoidCallback onDone;
  const Onboarding({super.key, required this.onDone});
  @override
  State<Onboarding> createState() => _OnboardingState();
}

class _Slide {
  final String title, text, tag, tagline;
  final Widget Function(BuildContext) preview;
  const _Slide(this.title, this.text, this.tag, this.tagline, this.preview);
}

final _slides = [
  _Slide('Work Made\nSimple', 'Expenses, receipts, requests, meals and locations — one app, with the same access you have on the web.', 'All in one',
      'Your work, your control', (ctx) => Column(children: [
        Glass(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6), child: GlassRow(leading: const Initials('Tariro Ncube'), title: 'Tariro Ncube', subtitle: 'Sales · E002', trailing: const Pill('You'))),
        const SizedBox(height: 10),
        Glass(child: Row(children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Approved this month', style: TextStyle(fontSize: 12, color: C.of(ctx).ink2)), const SizedBox(height: 6), const Amount(250, size: 30),
          ])),
          const Pill('Instant'),
        ])),
      ])),
  _Slide('Snap a\nReceipt', 'Photograph receipts — they’re read on your phone and upload by themselves, even after you’ve been offline.', 'Receipts',
      'Snap, check, done', (ctx) => Glass(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6), child: Column(children: [
        GlassRow(leading: const IconBubble(Icons.receipt_long_outlined), title: 'OK Zimbabwe', subtitle: 'Today, 1:42 PM', trailing: Text(money(18.75), style: const TextStyle(fontWeight: FontWeight.w500))),
        GlassRow(leading: const IconBubble(Icons.local_gas_station_outlined), title: 'Zuva Petroleum', subtitle: 'Yesterday, 5:05 PM', trailing: Text(money(40), style: const TextStyle(fontWeight: FontWeight.w500))),
      ]))),
  _Slide('Approvals in\nYour Pocket', 'Request petty cash, approve your team’s requests and get notified the moment something changes.', 'Requests',
      'Ask, approve, move on', (ctx) => Glass(padding: const EdgeInsets.all(14), child: Column(children: [
        for (final (i, s) in ['You submit', 'Your manager approves', 'Finance pays'].indexed)
          Padding(padding: const EdgeInsets.symmetric(vertical: 5), child: Row(children: [
            Container(width: 26, height: 26, alignment: Alignment.center, decoration: BoxDecoration(shape: BoxShape.circle, color: C.of(ctx).primary),
                child: Text('${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600))),
            const SizedBox(width: 10),
            Expanded(child: Text(s, style: TextStyle(color: C.of(ctx).inkBody))),
            if (i < 2) Icon(Icons.check_circle, size: 18, color: C.of(ctx).success),
          ])),
      ]))),
];

class _OnboardingState extends State<Onboarding> {
  final pc = PageController();
  int page = 0;

  @override
  void dispose() {
    pc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final last = page == _slides.length - 1;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 14, 24, 0),
            child: Row(children: [
              Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(2), child: LinearProgressIndicator(
                value: (page + 1) / _slides.length, minHeight: 2.5, backgroundColor: const Color(0x99FFFFFF), color: c.primary))),
              const SizedBox(width: 14),
              Text('${page + 1}/${_slides.length}', style: TextStyle(color: c.inkBody, fontSize: 13)),
            ]),
          ),
          Expanded(
            child: PageView.builder(
              controller: pc,
              itemCount: _slides.length,
              onPageChanged: (i) => setState(() => page = i),
              itemBuilder: (ctx, i) {
                final s = _slides[i];
                return ListView(padding: const EdgeInsets.fromLTRB(28, 40, 28, 16), children: [
                  if (i == 0) const Center(child: CoreOpsMark(size: 54)),
                  if (i == 0) const SizedBox(height: 22),
                  Text(s.title, textAlign: TextAlign.center, style: TextStyle(fontSize: 38, height: 1.12, fontWeight: FontWeight.w300, color: c.inkStrong, letterSpacing: -.6)),
                  const SizedBox(height: 14),
                  Text(s.text, textAlign: TextAlign.center, style: TextStyle(fontSize: 13.5, height: 1.5, color: c.ink2)),
                  const SizedBox(height: 30),
                  Center(child: Pill(s.tag)),
                  const SizedBox(height: 10),
                  Text(s.tagline, textAlign: TextAlign.center, style: TextStyle(fontSize: 17, color: c.inkStrong)),
                  const SizedBox(height: 18),
                  s.preview(ctx),
                ]);
              },
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 6, 24, 22),
            child: Row(children: [
              Expanded(child: OutlinedButton(onPressed: widget.onDone, child: const Text('Skip'))),
              const SizedBox(width: 14),
              Expanded(child: FilledButton(
                onPressed: () => last ? widget.onDone() : pc.nextPage(duration: const Duration(milliseconds: 320), curve: Curves.easeOutCubic),
                child: Text(last ? 'Get started' : 'Next'),
              )),
            ]),
          ),
        ]),
      ),
    );
  }
}
