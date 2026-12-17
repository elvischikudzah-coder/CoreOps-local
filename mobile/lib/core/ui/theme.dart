// Vantora look: black and white — white in light mode, black in dark mode (following the phone).
// Colour is kept only for status (green done, amber waiting, red refused).
import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

import 'package:vantora/core/ui/glass.dart' show BackedTransitions;

class C {
  final Color page, frame, bg, surface, muted, inkStrong, ink, inkBody, ink2, ink3, line, primary, primaryDeep, primaryTint, secondary, success, warning, error, onPrimary;
  /// The base colour of cards/buttons (white in light mode, near-black in dark) and their edge.
  final Color glass, edge;
  /// Solid panels over busy content (sheets over maps, bars, dialogs).
  final Color sheet;
  final bool isDark;
  const C._(this.page, this.frame, this.bg, this.surface, this.muted, this.inkStrong, this.ink, this.inkBody, this.ink2, this.ink3, this.line, this.primary, this.primaryDeep,
      this.primaryTint, this.secondary, this.success, this.warning, this.error, this.onPrimary, this.glass, this.edge, this.sheet, this.isDark);

  /// Black and white (same as the web and the desktop): white with black accents.
  static const light = C._(
    Color(0xFFFAFAFA), // page
    Colors.transparent, // frame: screens sit on the backdrop
    Color(0xFFF3F3F3), // bg
    Color(0xF0FFFFFF), // surface: white cards
    Color(0xE6FFFFFF), // muted: inputs, chips
    Color(0xFF0A0A0A), // inkStrong
    Color(0xFF171717), // ink
    Color(0xFF404040), // inkBody
    Color(0xFF666666), // ink2
    Color(0xFF919191), // ink3
    Color(0xFFE5E5E5), // line
    Color(0xFF111111), // primary: black
    Color(0xFF000000), // primaryDeep
    Color(0xFFEEEEEE), // primaryTint
    Color(0xFF666666), // secondary
    Color(0xFF2E9E6A), // success
    Color(0xFFC98A1B), // warning
    Color(0xFFE5484D), // error
    Colors.white, // onPrimary
    Colors.white, // glass
    Color(0x17000000), // edge: a soft grey hairline
    Color(0xFFFFFFFF), // sheet
    false,
  );

  /// Dark mode (follows the phone): black with white accents; black text on white buttons.
  static const dark = C._(
    Color(0xFF000000), // page
    Colors.transparent,
    Color(0xFF242424), // bg
    Color(0xE61C1C1C), // surface
    Color(0xFF2C2C2C), // muted
    Color(0xFFFFFFFF), // inkStrong
    Color(0xFFF0F0F0), // ink
    Color(0xFFD4D4D4), // inkBody
    Color(0xFFB2B2B2), // ink2
    Color(0xFF989898), // ink3
    Color(0xFF3A3A3A), // line
    Color(0xFFF5F5F5), // primary: white
    Color(0xFFFFFFFF), // primaryDeep
    Color(0xFF343434), // primaryTint
    Color(0xFFB2B2B2), // secondary
    Color(0xFF4ADE80), // success
    Color(0xFFF6C177), // warning
    Color(0xFFF87171), // error
    Color(0xFF000000), // onPrimary: black on white
    Color(0xFF1C1C1C), // glass
    Color(0x29FFFFFF), // edge
    Color(0xFF1A1A1A), // sheet
    true,
  );

  /// Text and icons on a status colour (green, amber, red): those are light in dark mode.
  Color get onStatus => isDark ? const Color(0xFF111111) : Colors.white;

  static C of(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? dark : light;
}

/// Backdrop: plain white (light) or black (dark).
const kBackdrop = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFFFFF), Color(0xFFF2F2F2)]);
const kBackdropDark = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF000000), Color(0xFF0B0B0B)]);

/// Coloured headers (Home, Lunch…): charcoal with white text, in light and dark mode.
const kHeroColors = [Color(0xFF000000), Color(0xFF161616), Color(0xFF2B2B2B)];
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
    // Each page paints its own backdrop, so the page beneath never shows through.
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: BackedTransitions(FadeForwardsPageTransitionsBuilder()),
      TargetPlatform.iOS: BackedTransitions(CupertinoPageTransitionsBuilder()),
    }),
  );
}
