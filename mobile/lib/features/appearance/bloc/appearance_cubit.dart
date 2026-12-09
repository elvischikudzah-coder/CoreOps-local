// Profile → Appearance: the look of the surfaces ("morphism") and how glassy they are.
// Same choices as the web and desktop app: Glass (Vantora' own), Flat, Neumorphic, Material,
// Skeuomorphic, and a Glass and transparency slider (0 = solid, 100 = very see-through).
import 'package:flutter/material.dart';
import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:shared_preferences/shared_preferences.dart';

enum UiStyle { glass, flat, neumorphic, material, skeuomorphic }

extension UiStyleName on UiStyle {
  String get label => switch (this) {
        UiStyle.glass => 'Glass',
        UiStyle.flat => 'Flat',
        UiStyle.neumorphic => 'Neumorphic',
        UiStyle.material => 'Material',
        UiStyle.skeuomorphic => 'Skeuomorphic',
      };
}

class AppearanceState extends Equatable {
  final UiStyle style;
  /// 0–100: 0 solid, 100 very see-through.
  final double glass;
  /// Light, dark, or follow the phone (the default).
  final ThemeMode mode;
  const AppearanceState({this.style = UiStyle.glass, this.glass = 40, this.mode = ThemeMode.system});

  /// Card fill opacity and blur for the Glass style.
  double get cardOpacity => (.97 - glass * .0065).clamp(.3, .97);
  double get blur => 4 + glass * .32;

  AppearanceState copyWith({UiStyle? style, double? glass, ThemeMode? mode}) =>
      AppearanceState(style: style ?? this.style, glass: glass ?? this.glass, mode: mode ?? this.mode);
  @override
  List<Object?> get props => [style, glass, mode];
}

class AppearanceCubit extends Cubit<AppearanceState> {
  AppearanceCubit() : super(const AppearanceState());

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    final s = UiStyle.values.asNameMap()[p.getString('ui_style') ?? ''] ?? UiStyle.glass;
    final m = ThemeMode.values.asNameMap()[p.getString('ui_mode') ?? ''] ?? ThemeMode.system;
    emit(AppearanceState(style: s, glass: p.getDouble('ui_glass') ?? 40, mode: m));
  }

  Future<void> setStyle(UiStyle s) async {
    emit(state.copyWith(style: s));
    (await SharedPreferences.getInstance()).setString('ui_style', s.name);
  }

  Future<void> setMode(ThemeMode m) async {
    emit(state.copyWith(mode: m));
    (await SharedPreferences.getInstance()).setString('ui_mode', m.name);
  }

  Future<void> setGlass(double g) async {
    emit(state.copyWith(glass: g.clamp(0, 100)));
    (await SharedPreferences.getInstance()).setDouble('ui_glass', state.glass);
  }
}
