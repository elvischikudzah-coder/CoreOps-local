// Same colours as the CoreOps web app: black and white (colour only for status and multi-series charts).
import 'package:flutter/material.dart';

class C {
  final Color page, frame, bg, surface, muted, inkStrong, ink, inkBody, ink2, ink3, line, primary, primaryDeep, primaryTint, secondary, success, warning, error, onPrimary;
  const C._(this.page, this.frame, this.bg, this.surface, this.muted, this.inkStrong, this.ink, this.inkBody, this.ink2, this.ink3, this.line, this.primary, this.primaryDeep,
      this.primaryTint, this.secondary, this.success, this.warning, this.error, this.onPrimary);

  static const dark = C._(Color(0xFF1E1F24), Color(0xFF0A0A0C), Color(0xFF1C1C22), Color(0xFF141418), Color(0xFF1E1E25), Colors.white, Color(0xFFF2F2F6), Color(0xFFC9C9D3),
      Color(0xFF9A9AA6), Color(0xFF757582), Color(0xFF26262E), Color(0xFFF2F2F6), Colors.white, Color(0xFF282830), Color(0xFFAAAAB6), Color(0xFF4ADE80), Color(0xFFF6C177), Color(0xFFF87171), Color(0xFF0A0A0C));
  static const light = C._(Color(0xFFE4E5EC), Color(0xFFF5F5FA), Color(0xFFEFEFF6), Colors.white, Color(0xFFF1F0F7), Color(0xFF0E0E14), Color(0xFF181820), Color(0xFF464656),
      Color(0xFF6C6C7C), Color(0xFF9292A2), Color(0xFFE6E6EF), Color(0xFF0E0E14), Colors.black, Color(0xFFEAEAF0), Color(0xFF5A5A68), Color(0xFF22A060), Color(0xFFD6961E), Color(0xFFDE5454), Colors.white);

  static C of(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? dark : light;
}

ThemeData buildTheme(Brightness b) {
  final c = b == Brightness.dark ? C.dark : C.light;
  final base = ThemeData(brightness: b, useMaterial3: true, colorSchemeSeed: Colors.grey);
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(14));
  return base.copyWith(
    scaffoldBackgroundColor: c.frame,
    colorScheme: base.colorScheme.copyWith(primary: c.primary, onPrimary: c.onPrimary, surface: c.surface, onSurface: c.ink, error: c.error, secondary: c.secondary, onSecondary: c.onPrimary),
    appBarTheme: AppBarTheme(backgroundColor: c.frame, foregroundColor: c.inkStrong, elevation: 0, scrolledUnderElevation: 0, centerTitle: true,
        titleTextStyle: TextStyle(color: c.inkStrong, fontSize: 17, fontWeight: FontWeight.w600)),
    cardTheme: CardThemeData(color: c.surface, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24))),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(backgroundColor: c.primary, foregroundColor: c.onPrimary, minimumSize: const Size(48, 52), shape: shape,
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(foregroundColor: c.inkStrong, minimumSize: const Size(48, 52), shape: shape, side: BorderSide(color: c.line))),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: c.primary)),
    inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: c.muted, border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide.none),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.primary, width: 1.5)),
        hintStyle: TextStyle(color: c.ink3), contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16)),
    navigationBarTheme: NavigationBarThemeData(backgroundColor: c.surface, indicatorColor: c.primaryTint, height: 68,
        labelTextStyle: WidgetStatePropertyAll(TextStyle(fontSize: 11, color: c.ink2))),
    chipTheme: base.chipTheme.copyWith(backgroundColor: c.muted, selectedColor: c.primaryTint, side: BorderSide.none, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10))),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
    dividerColor: c.line,
  );
}
