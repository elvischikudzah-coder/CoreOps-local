// Requests / petty cash list: the person's own, and (petty cash) the ones waiting for them to approve.
import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/api/api.dart';

class RequestsState extends Equatable {
  final List mine, toApprove;
  final bool loading, approvals;
  final String? error;
  const RequestsState({this.mine = const [], this.toApprove = const [], this.loading = true, this.approvals = false, this.error});

  RequestsState copyWith({List? mine, List? toApprove, bool? loading, bool? approvals, String? error, bool clearError = false}) => RequestsState(
      mine: mine ?? this.mine, toApprove: toApprove ?? this.toApprove, loading: loading ?? this.loading,
      approvals: approvals ?? this.approvals, error: clearError ? null : error ?? this.error);

  @override
  List<Object?> get props => [mine, toApprove, loading, approvals, error];
}

class RequestsCubit extends Cubit<RequestsState> {
  final String kind; // general | petty_cash
  RequestsCubit(this.kind) : super(const RequestsState());

  bool get petty => kind == 'petty_cash';

  Future<void> load() async {
    emit(state.copyWith(loading: true, clearError: true));
    try {
      final mine = (await Api.get('/api/requests?kind=$kind'))['items'] as List;
      final toApprove = petty ? (await Api.get('/api/requests/to-approve'))['items'] as List : const [];
      emit(state.copyWith(mine: mine, toApprove: toApprove, loading: false));
    } on ApiError catch (e) {
      emit(state.copyWith(loading: false, error: e.message));
    }
  }

  void showApprovals(bool on) => emit(state.copyWith(approvals: on));
}
