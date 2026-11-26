// Connect screen: checks that an address is a CoreOps server before it is saved.
import 'dart:async';
import 'dart:convert';

import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:http/http.dart' as http;

import 'package:coreops_desktop/core/data/settings.dart';

class ConnectState extends Equatable {
  final bool busy;
  final String? error;
  const ConnectState({this.busy = false, this.error});
  @override
  List<Object?> get props => [busy, error];
}

class ConnectCubit extends Cubit<ConnectState> {
  final Future<void> Function(String server) onConnected;
  ConnectCubit(this.onConnected) : super(const ConnectState());

  Future<void> connect(String input) async {
    final s = normalizeServer(input);
    if (s.isEmpty) return emit(const ConnectState(error: 'Enter the CoreOps address.'));
    emit(const ConnectState(busy: true));
    try {
      // A CoreOps server answers this without signing in.
      final r = await http.get(Uri.parse('$s/map/local.json')).timeout(const Duration(seconds: 8));
      final ok = r.statusCode == 200 && (jsonDecode(r.body) as Map).containsKey('available');
      if (!ok) throw const FormatException();
      await onConnected(s);
      if (!isClosed) emit(const ConnectState());
    } on TimeoutException {
      emit(ConnectState(error: 'No answer from $s. Check the address and that CoreOps is running.'));
    } catch (_) {
      emit(const ConnectState(error: 'That address isn’t a CoreOps server, or it can’t be reached from this computer.'));
    }
  }
}
