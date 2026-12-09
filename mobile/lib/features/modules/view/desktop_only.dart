// A module that isn't on the phone (it's desk work, e.g. reports): says so in the app's design.
import 'package:flutter/material.dart';

import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/theme.dart';

class DesktopOnly extends StatelessWidget {
  final String title;
  const DesktopOnly({super.key, required this.title});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return GlassPage(title: title, children: [
      Glass(child: Column(children: [
        Icon(Icons.desktop_windows_outlined, size: 40, color: c.primary),
        const SizedBox(height: 12),
        Text('$title is on the Vantora desktop app and the web.', textAlign: TextAlign.center, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: c.inkStrong)),
        const SizedBox(height: 6),
        Text('It’s built for a big screen, so it isn’t on the phone.', textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
      ])),
    ]);
  }
}
