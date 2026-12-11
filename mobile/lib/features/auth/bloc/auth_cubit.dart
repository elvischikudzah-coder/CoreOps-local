// Where the person is in getting into the app:
// starting (logo) → onboarding (first run) → sign in → new password (if asked) → locked
// (fingerprint / face) → ready. The Session (core/api) keeps the token and profile.
import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:workmanager/workmanager.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/features/auth/view/signin.dart' show canUseBiometrics;
import 'package:vantora/features/receipts/data/receipt_store.dart';

enum AuthStage { starting, onboarding, signedOut, changePassword, locked, ready }

class AuthState extends Equatable {
  final AuthStage stage;
  /// Bumped whenever the profile (/api/me: permissions, modules) changes.
  final int version;
  const AuthState(this.stage, {this.version = 0});
  @override
  List<Object?> get props => [stage, version];
}

class AuthCubit extends Cubit<AuthState> {
  final Session session;
  AuthCubit(this.session) : super(const AuthState(AuthStage.starting));

  bool _locked = false;
  DateTime? _away;

  AuthStage _stage() {
    if (!session.onboarded) return AuthStage.onboarding;
    if (!session.signedIn) return AuthStage.signedOut;
    if (session.mustChangePassword) return AuthStage.changePassword;
    if (_locked) return AuthStage.locked;
    return AuthStage.ready;
  }

  void _emit() { if (!isClosed) emit(AuthState(_stage(), version: state.version + 1)); }

  Future<void> start({required Future<void> Function() registerBackground}) async {
    final started = DateTime.now();
    await session.load();
    try { await registerBackground(); } catch (_) {}
    if (session.signedIn) {
      try { await session.refreshMe(); } catch (_) {} // offline: keep the saved profile
      await Receipts.i.load();
      // Reopening the app: unlock with fingerprint / face (if the phone has it and it's on).
      _locked = session.biometric && await canUseBiometrics();
    }
    // Let the logo be seen for a moment.
    final wait = const Duration(milliseconds: 1200) - DateTime.now().difference(started);
    if (wait > Duration.zero) await Future.delayed(wait);
    session.addListener(_emit);
    _emit();
  }

  Future<void> onboarded() => session.setOnboarded();

  Future<void> signedIn() async {
    _locked = false;
    await Receipts.i.load();
    _emit();
  }

  void unlocked() { _locked = false; _emit(); }

  /// Back after 5 minutes or more in the background: lock again, like a banking app.
  void paused() => _away = DateTime.now();
  Future<void> resumed() async {
    final away = _away;
    _away = null;
    if (away != null && DateTime.now().difference(away) > const Duration(minutes: 5) && session.signedIn && session.biometric && await canUseBiometrics()) {
      _locked = true;
      _emit();
    }
  }

  @override
  Future<void> close() {
    session.removeListener(_emit);
    return super.close();
  }
}

/// Registers the 15-minute background upload of waiting receipts.
Future<void> registerReceiptSync(void Function() dispatcher) async {
  await Workmanager().initialize(dispatcher);
  await Workmanager().registerPeriodicTask('sync-receipts', 'sync-receipts', frequency: const Duration(minutes: 15),
      constraints: Constraints(networkType: NetworkType.connected), existingWorkPolicy: ExistingPeriodicWorkPolicy.keep);
}
