// The main window's state: page title, loading progress, back/forward, zoom (remembered) and
// whether the server can be reached (reconnects by itself every few seconds when it can't).
import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:http/http.dart' as http;

import 'package:vantora_desktop/core/data/settings.dart';

class ShellState extends Equatable {
  final String title;
  final double progress, zoom;
  final bool canBack, canForward, offline;
  /// The first page has finished loading (until then the loading screen is shown).
  final bool loaded;
  /// Bumped each time the server comes back, so the page reloads.
  final int reconnects;
  /// The page is open but Vantora isn't answering: it works from what it saved (toolbar shows it).
  final bool serverDown;
  const ShellState({this.serverDown = false, this.title = 'Vantora', this.progress = 0, this.zoom = 1, this.canBack = false, this.canForward = false, this.offline = false, this.loaded = false, this.reconnects = 0});

  ShellState copyWith({String? title, double? progress, double? zoom, bool? canBack, bool? canForward, bool? offline, bool? loaded,  int? reconnects, bool? serverDown}) => ShellState(
        serverDown: serverDown ?? this.serverDown, title: title ?? this.title, progress: progress ?? this.progress, zoom: zoom ?? this.zoom, canBack: canBack ?? this.canBack,
        canForward: canForward ?? this.canForward, offline: offline ?? this.offline, loaded: loaded ?? this.loaded, reconnects: reconnects ?? this.reconnects);

  @override
  List<Object?> get props => [title, progress, zoom, canBack, canForward, offline, loaded, reconnects, serverDown];
}

class ShellCubit extends Cubit<ShellState> {
  final String server;
  Timer? _retry;
  ShellCubit(this.server) : super(ShellState(zoom: Settings.zoom));

  void progress(double p) => emit(state.copyWith(progress: p));
  void title(String t) { if (t.isNotEmpty) emit(state.copyWith(title: t)); }
  void nav(bool back, bool forward) => emit(state.copyWith(canBack: back, canForward: forward));
  void pageLoaded() { if (!state.loaded) emit(state.copyWith(loaded: true)); }

  Future<double> setZoom(double z) async {
    final zoom = (z.clamp(0.6, 1.8) * 10).round() / 10;
    await Settings.setZoom(zoom);
    emit(state.copyWith(zoom: zoom));
    return zoom;
  }

  void serverReachable(bool up) { if (state.serverDown == up) emit(state.copyWith(serverDown: !up)); }

  void wentOffline() {
    emit(state.copyWith(offline: true, loaded: true));
    _retry?.cancel();
    _retry = Timer.periodic(const Duration(seconds: 8), (_) => tryReconnect());
  }

  Future<void> tryReconnect() async {
    try {
      final r = await http.get(Uri.parse('$server/map/local.json')).timeout(const Duration(seconds: 5));
      if (r.statusCode == 200 && !isClosed) {
        _retry?.cancel();
        emit(state.copyWith(offline: false, reconnects: state.reconnects + 1));
      }
    } catch (_) {/* still offline */}
  }

  @override
  Future<void> close() {
    _retry?.cancel();
    return super.close();
  }
}
