// Home: the summary cards, recent activity and notifications (with the unread count).
import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/notify/phone_alerts.dart';

class HomeState extends Equatable {
  final Map<String, dynamic>? home;
  final List notifications;
  final bool notificationsLoading;
  final bool hideAmounts;
  const HomeState({this.home, this.notifications = const [], this.notificationsLoading = true, this.hideAmounts = false});

  int get unread => notifications.where((n) => n['read_at'] == null).length;
  Map get cards => (home?['cards'] as Map?) ?? const {};
  List get recent => (home?['recent'] as List?) ?? const [];

  HomeState copyWith({Map<String, dynamic>? home, List? notifications, bool? notificationsLoading, bool? hideAmounts}) => HomeState(
      home: home ?? this.home, notifications: notifications ?? this.notifications,
      notificationsLoading: notificationsLoading ?? this.notificationsLoading, hideAmounts: hideAmounts ?? this.hideAmounts);

  @override
  List<Object?> get props => [home, notifications, notificationsLoading, hideAmounts];
}

class HomeCubit extends Cubit<HomeState> {
  HomeCubit() : super(const HomeState()) {
    // New notifications reach the phone's notification shade while the app is open.
    _poll = Timer.periodic(const Duration(seconds: 20), (_) { if (Session.i.signedIn) loadNotifications(); });
  }
  Timer? _poll;

  @override
  Future<void> close() {
    _poll?.cancel();
    return super.close();
  }

  Future<void> load() async {
    await Future.wait([loadHome(), loadNotifications()]);
  }

  Future<void> loadHome() async {
    try { emit(state.copyWith(home: (await Api.get('/api/home')) as Map<String, dynamic>)); } catch (_) {}
  }

  Future<void> loadNotifications() async {
    try {
      final items = (await Api.get('/api/notifications'))['items'] as List;
      emit(state.copyWith(notifications: items, notificationsLoading: false));
      await PhoneAlerts.showNew(items);
    } catch (_) {
      emit(state.copyWith(notificationsLoading: false));
    }
  }

  Future<void> read(String id) async {
    try { await Api.post('/api/notifications/$id/read', {}); } catch (_) {}
    await loadNotifications();
  }

  Future<void> readAll() async {
    try { await Api.post('/api/notifications/read-all', {}); } catch (_) {}
    await loadNotifications();
  }

  void toggleAmounts() => emit(state.copyWith(hideAmounts: !state.hideAmounts));
}
