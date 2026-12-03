// CoreOps mobile look ("glass"): a soft grey-to-slate-blue backdrop, frosted white cards, navy
// accents and light, airy headings. Colour is kept for status (green / amber / red).
import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

class C {
  final Color page, frame, bg, surface, muted, inkStrong, ink, inkBody, ink2, ink3, line, primary, primaryDeep, primaryTint, secondary, success, warning, error, onPrimary;
  /// Glass: the base colour of frosted cards/buttons (white in light mode, deep navy in dark) and their edge.
  final Color glass, edge;
  /// Solid panels over busy content (sheets over maps, bars, dialogs).
  final Color sheet;
  final bool isDark;
  const C._(this.page, this.frame, this.bg, this.surface, this.muted, this.inkStrong, this.ink, this.inkBody, this.ink2, this.ink3, this.line, this.primary, this.primaryDeep,
      this.primaryTint, this.secondary, this.success, this.warning, this.error, this.onPrimary, this.glass, this.edge, this.sheet, this.isDark);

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
    Colors.white, // glass
    Color(0xE6FFFFFF), // edge
    Color(0xFFF4F6F9), // sheet
    false,
  );

  /// Dark mode (follows the phone): deep navy glass, light text, the same navy accent made lighter
  /// so it reads on dark, the same status colours.
  static const dark = C._(
    Color(0xFF111827), // page
    Colors.transparent,
    Color(0xFF1A2335), // bg
    Color(0xB31E2A40), // surface: frosted navy
    Color(0x80243149), // muted
    Color(0xFFEEF2F8), // inkStrong
    Color(0xFFDDE3EC), // ink
    Color(0xFFC0C9D6), // inkBody
    Color(0xFF9AA6B8), // ink2
    Color(0xFF6F7C90), // ink3
    Color(0x26FFFFFF), // line
    Color(0xFF4A6699), // primary: the same navy as light mode (a touch brighter so it shows on dark)
    Color(0xFF3B5583), // primaryDeep
    Color(0xFF243453), // primaryTint
    Color(0xFF8A9AB5), // secondary
    Color(0xFF3DBE84), // success
    Color(0xFFE0A63A), // warning
    Color(0xFFF0686C), // error
    Colors.white, // onPrimary: white on navy, as in light mode
    Color(0xFF1E2A40), // glass
    Color(0x33FFFFFF), // edge
    Color(0xFF172033), // sheet
    true,
  );

  static C of(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? dark : light;
}

/// Backdrop: soft grey at the top fading into slate blue (light), deep navy (dark).
const kBackdrop = LinearGradient(
  begin: Alignment.topCenter,
  end: Alignment.bottomCenter,
  colors: [Color(0xFFF2F4F7), Color(0xFFE7EBF1), Color(0xFFC9D2DF), Color(0xFF93A3BB)],
  stops: [0, .42, .78, 1],
);
const kBackdropDark = LinearGradient(
  begin: Alignment.topCenter,
  end: Alignment.bottomCenter,
  colors: [Color(0xFF0E1422), Color(0xFF131B2C), Color(0xFF1A2540), Color(0xFF243256)],
  stops: [0, .42, .78, 1],
);

/// Coloured headers (Home, Lunch…): the same navy gradient everywhere.
const kHeroColors = [Color(0xFF2B4167), Color(0xFF3B5583), Color(0xFF5A73A0)];
const kHero = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: kHeroColors);

ThemeData buildTheme(Brightness brightness) {
  final c = brightness == Brightness.dark ? C.dark : C.light;
  final base = ThemeData(brightness: brightness, useMaterial3: true, colorSchemeSeed: c.primary);
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(999));
  return base.copyWith(
    scaffoldBackgroundColor: Colors.transparent,
    // Menus and dropdown lists draw on the canvas: solid, so their items read clearly.
    canvasColor: c.sheet,
    colorScheme: base.colorScheme.copyWith(primary: c.primary, onPrimary: c.onPrimary, surface: c.sheet, onSurface: c.ink, error: c.error, secondary: c.secondary,
        onSecondary: c.onPrimary, surfaceTint: Colors.transparent),
    textTheme: base.textTheme.apply(bodyColor: c.ink, displayColor: c.inkStrong),
    appBarTheme: AppBarTheme(backgroundColor: Colors.transparent, foregroundColor: c.inkStrong, elevation: 0, scrolledUnderElevation: 0, centerTitle: true,
        titleTextStyle: TextStyle(color: c.inkStrong, fontSize: 22, fontWeight: FontWeight.w400, letterSpacing: -.2)),
    cardTheme: CardThemeData(color: c.surface, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22))),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(backgroundColor: c.primary, foregroundColor: c.onPrimary, minimumSize: const Size(48, 54), shape: shape,
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(foregroundColor: c.inkStrong, backgroundColor: c.glass.withValues(alpha: .4), minimumSize: const Size(48, 54),
        shape: shape, side: BorderSide(color: c.edge))),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: c.primary)),
    inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: c.glass.withValues(alpha: .65),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.edge)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.edge)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.primary, width: 1.4)),
        labelStyle: TextStyle(color: c.ink2), hintStyle: TextStyle(color: c.ink3), contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16)),
    chipTheme: base.chipTheme.copyWith(backgroundColor: c.muted, selectedColor: c.primaryTint, side: BorderSide(color: c.edge),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)), labelStyle: TextStyle(color: c.inkBody, fontSize: 12)),
    dialogTheme: DialogThemeData(backgroundColor: c.sheet, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26))),
    bottomSheetTheme: BottomSheetThemeData(backgroundColor: c.sheet, surfaceTintColor: Colors.transparent, showDragHandle: true,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28)))),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: c.primaryDeep, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
    listTileTheme: ListTileThemeData(iconColor: c.inkBody, textColor: c.ink),
    dividerColor: c.line,
    progressIndicatorTheme: ProgressIndicatorThemeData(color: c.primary),
    // Every page opens and closes the same smooth way (slide with a fade; swipe back on iOS).
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: FadeForwardsPageTransitionsBuilder(),
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
    }),
  );
}
