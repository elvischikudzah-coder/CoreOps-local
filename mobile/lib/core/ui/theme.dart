// CoreOps mobile look ("glass"): a soft grey-to-slate-blue backdrop, frosted white cards, navy
// accents and light, airy headings. Colour is kept for status (green / amber / red).
import 'package:flutter/material.dart';

class C {
  final Color page, frame, bg, surface, muted, inkStrong, ink, inkBody, ink2, ink3, line, primary, primaryDeep, primaryTint, secondary, success, warning, error, onPrimary;
  const C._(this.page, this.frame, this.bg, this.surface, this.muted, this.inkStrong, this.ink, this.inkBody, this.ink2, this.ink3, this.line, this.primary, this.primaryDeep,
      this.primaryTint, this.secondary, this.success, this.warning, this.error, this.onPrimary);

  static const light = C._(
    Color(0xFFEEF1F5), // page
    Colors.transparent, // frame: screens sit on the glass backdrop
    Color(0xFFE6EAF0), // bg
    Color(0xB8FFFFFF), // surface: frosted white
    Color(0x8CFFFFFF), // muted: lighter glass (inputs, chips)
    Color(0xFF162033), // inkStrong
    Color(0xFF1E2838), // ink
    Color(0xFF3D4757), // inkBody
    Color(0xFF5E6A7C), // ink2
    Color(0xFF8D98A9), // ink3
    Color(0x99FFFFFF), // line: white hairlines on glass
    Color(0xFF3B5583), // primary: navy
    Color(0xFF2B4167), // primaryDeep
    Color(0xFFDDE4EF), // primaryTint
    Color(0xFF6E7F9C), // secondary
    Color(0xFF2E9E6A), // success
    Color(0xFFC98A1B), // warning
    Color(0xFFE5484D), // error
    Colors.white, // onPrimary
  );
  // The design is light; dark mode uses the same palette.
  static const dark = light;

  static C of(BuildContext context) => light;

  /// Solid panels over busy content (sheets over maps, the navigation bar): the sheet colour.
  Color get sheet => const Color(0xFFF4F6F9);
}

/// Backdrop: soft grey at the top fading into slate blue, as in the design.
const kBackdrop = LinearGradient(
  begin: Alignment.topCenter,
  end: Alignment.bottomCenter,
  colors: [Color(0xFFF2F4F7), Color(0xFFE7EBF1), Color(0xFFC9D2DF), Color(0xFF93A3BB)],
  stops: [0, .42, .78, 1],
);

/// Coloured headers (Home, Lunch…): the same navy gradient everywhere.
const kHeroColors = [Color(0xFF2B4167), Color(0xFF3B5583), Color(0xFF5A73A0)];
const kHero = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: kHeroColors);

ThemeData buildTheme(Brightness _) {
  const c = C.light;
  final base = ThemeData(brightness: Brightness.light, useMaterial3: true, colorSchemeSeed: c.primary);
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(999));
  return base.copyWith(
    scaffoldBackgroundColor: Colors.transparent,
    canvasColor: Colors.transparent,
    colorScheme: base.colorScheme.copyWith(primary: c.primary, onPrimary: c.onPrimary, surface: const Color(0xFFF4F6F9), onSurface: c.ink, error: c.error, secondary: c.secondary,
        onSecondary: c.onPrimary, surfaceTint: Colors.transparent),
    textTheme: base.textTheme.apply(bodyColor: c.ink, displayColor: c.inkStrong),
    appBarTheme: AppBarTheme(backgroundColor: Colors.transparent, foregroundColor: c.inkStrong, elevation: 0, scrolledUnderElevation: 0, centerTitle: true,
        titleTextStyle: TextStyle(color: c.inkStrong, fontSize: 22, fontWeight: FontWeight.w400, letterSpacing: -.2)),
    cardTheme: CardThemeData(color: c.surface, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22))),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(backgroundColor: c.primary, foregroundColor: c.onPrimary, minimumSize: const Size(48, 54), shape: shape,
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(foregroundColor: c.inkStrong, backgroundColor: const Color(0x66FFFFFF), minimumSize: const Size(48, 54),
        shape: shape, side: const BorderSide(color: Color(0xCCFFFFFF)))),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: c.primary)),
    inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: const Color(0xA6FFFFFF),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: Color(0xCCFFFFFF))),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: Color(0xCCFFFFFF))),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.primary, width: 1.4)),
        labelStyle: TextStyle(color: c.ink2), hintStyle: TextStyle(color: c.ink3), contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16)),
    chipTheme: base.chipTheme.copyWith(backgroundColor: const Color(0x8CFFFFFF), selectedColor: c.primaryTint, side: const BorderSide(color: Color(0xCCFFFFFF)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)), labelStyle: TextStyle(color: c.inkBody, fontSize: 12)),
    dialogTheme: DialogThemeData(backgroundColor: const Color(0xFFF4F6F9), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26))),
    bottomSheetTheme: const BottomSheetThemeData(backgroundColor: Color(0xFFF2F4F8), surfaceTintColor: Colors.transparent, showDragHandle: true,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28)))),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: c.primaryDeep, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
    listTileTheme: ListTileThemeData(iconColor: c.inkBody, textColor: c.ink),
    dividerColor: const Color(0x66FFFFFF),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: c.primary),
  );
}
