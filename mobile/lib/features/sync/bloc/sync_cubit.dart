// Online / offline and the outbox: sends waiting changes as soon as Vantora can be reached
// (connection back, app opened again, every minute), and tells the screens what's waiting.
import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:equatable/equatable.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/offline/offline_store.dart';

class SyncState extends Equatable {
  final bool online, sending;
  final int waiting, failed;
  /// Changes sent since the screen last showed it (for a short "Sent" note).
  final int justSent;
  const SyncState({this.online = true, this.sending = false, this.waiting = 0, this.failed = 0, this.justSent = 0});
  @override
  List<Object?> get props => [online, sending, waiting, failed, justSent];
}

class SyncCubit extends Cubit<SyncState> with WidgetsBindingObserver {
  final Outbox outbox;
  StreamSubscription? _conn;
  Timer? _timer;

  SyncCubit(this.outbox) : super(const SyncState()) {
    outbox.sender = Api.sendQueued;
    outbox.addListener(_changed);
    WidgetsBinding.instance.addObserver(this);
    _conn = Connectivity().onConnectivityChanged.listen((r) {
      final online = !r.contains(ConnectivityResult.none);
      emit(_with(online: online));
      if (online) sync();
    });
    _timer = Timer.periodic(const Duration(minutes: 1), (_) => sync());
    outbox.load().then((_) => sync());
  }

  SyncState _with({bool? online, int justSent = 0}) => SyncState(
      online: online ?? state.online, sending: outbox.sending, waiting: outbox.waiting, failed: outbox.failed, justSent: justSent);

  void _changed() { if (!isClosed) emit(_with(justSent: state.justSent)); }

  /// Send what's waiting (no-op when nothing is, or when not signed in).
  Future<void> sync() async {
    if (!Session.i.signedIn || outbox.items.isEmpty) return;
    final sent = await outbox.flush();
    if (!isClosed) emit(_with(online: sent > 0 ? true : null, justSent: sent));
  }

  Future<void> discard(OutboxItem item) => outbox.discard(item);

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) { if (state == AppLifecycleState.resumed) sync(); }

  @override
  Future<void> close() {
    _conn?.cancel();
    _timer?.cancel();
    outbox.removeListener(_changed);
    WidgetsBinding.instance.removeObserver(this);
    return super.close();
  }
}
