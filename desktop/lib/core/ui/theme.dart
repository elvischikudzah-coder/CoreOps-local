// Vantora look: black and white (white light mode, black dark mode, following Windows/macOS).
// Colour is kept for status (green / amber / red).
import 'package:flutter/material.dart';

class C {
  final Color page, frame, bg, surface, muted, inkStrong, ink, inkBody, ink2, ink3, line, primary, primaryDeep, primaryTint, secondary, success, warning, error, onPrimary;
  const C._(this.page, this.frame, this.bg, this.surface, this.muted, this.inkStrong, this.ink, this.inkBody, this.ink2, this.ink3, this.line, this.primary, this.primaryDeep,
      this.primaryTint, this.secondary, this.success, this.warning, this.error, this.onPrimary);

  /// Black and white (same as the web and the phone): white with black accents.
  static const light = C._(
    Color(0xFFFAFAFA), // page
    Colors.transparent, // frame
    Color(0xFFF4F4F4), // bg
    Color(0xEBFFFFFF), // surface
    Color(0xCCFFFFFF), // muted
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
  );
  /// Dark: black with white accents.
  static const dark = C._(
    Color(0xFF000000), Colors.transparent, Color(0xFF101010), Color(0xE6141414), Color(0xCC1E1E1E),
    Color(0xFFFFFFFF), Color(0xFFF0F0F0), Color(0xFFCDCDCD), Color(0xFFA0A0A0), Color(0xFF787878), Color(0xFF2A2A2A),
    Color(0xFFF5F5F5), Color(0xFFFFFFFF), Color(0xFF262626), Color(0xFFAAAAAA),
    Color(0xFF4ADE80), Color(0xFFF6C177), Color(0xFFF87171), Color(0xFF000000),
  );

  static C of(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? dark : light;
}

/// Backdrop: plain white (light) or black (dark).
const kBackdrop = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFFFFF), Color(0xFFF2F2F2)]);
const kBackdropDark = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF000000), Color(0xFF0B0B0B)]);

ThemeData buildTheme(Brightness brightness) {
  final c = brightness == Brightness.dark ? C.dark : C.light;
  final base = ThemeData(brightness: brightness, useMaterial3: true, colorSchemeSeed: c.primary);
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(999));
  return base.copyWith(
    scaffoldBackgroundColor: Colors.transparent,
    canvasColor: Colors.transparent,
    colorScheme: base.colorScheme.copyWith(primary: c.primary, onPrimary: c.onPrimary, surface: c.bg, onSurface: c.ink, error: c.error, secondary: c.secondary,
        onSecondary: c.onPrimary, surfaceTint: Colors.transparent),
    textTheme: base.textTheme.apply(bodyColor: c.ink, displayColor: c.inkStrong),
    appBarTheme: AppBarTheme(backgroundColor: Colors.transparent, foregroundColor: c.inkStrong, elevation: 0, scrolledUnderElevation: 0, centerTitle: true,
        titleTextStyle: TextStyle(color: c.inkStrong, fontSize: 22, fontWeight: FontWeight.w400, letterSpacing: -.2)),
    cardTheme: CardThemeData(color: c.surface, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22))),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(backgroundColor: c.primary, foregroundColor: c.onPrimary, minimumSize: const Size(48, 54), shape: shape,
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(foregroundColor: c.inkStrong, backgroundColor: c.muted, minimumSize: const Size(48, 54),
        shape: shape, side: BorderSide(color: c.line))),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: c.primary)),
    inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: c.muted,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.line)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.line)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: c.primary, width: 1.4)),
        labelStyle: TextStyle(color: c.ink2), hintStyle: TextStyle(color: c.ink3), contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16)),
    chipTheme: base.chipTheme.copyWith(backgroundColor: c.muted, selectedColor: c.primaryTint, side: BorderSide(color: c.line),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)), labelStyle: TextStyle(color: c.inkBody, fontSize: 12)),
    dialogTheme: DialogThemeData(backgroundColor: c.bg, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26))),
    bottomSheetTheme: BottomSheetThemeData(backgroundColor: c.bg, surfaceTintColor: Colors.transparent, showDragHandle: true,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28)))),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: c.primaryDeep, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
    listTileTheme: ListTileThemeData(iconColor: c.inkBody, textColor: c.ink),
    dividerColor: c.line,
    progressIndicatorTheme: ProgressIndicatorThemeData(color: c.primary),
  );
}
