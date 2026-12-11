// Expenses list: the person's claims, filtered by status.
import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/api/api.dart';

class ExpensesState extends Equatable {
  final String filter;
  final List items;
  final bool loading;
  final String? error;
  const ExpensesState({this.filter = 'all', this.items = const [], this.loading = true, this.error});

  double get total => items.fold<double>(0, (a, e) => a + ((e['amount'] as num?) ?? 0).toDouble());

  ExpensesState copyWith({String? filter, List? items, bool? loading, String? error, bool clearError = false}) =>
      ExpensesState(filter: filter ?? this.filter, items: items ?? this.items, loading: loading ?? this.loading, error: clearError ? null : error ?? this.error);

  @override
  List<Object?> get props => [filter, items, loading, error];
}

class ExpensesCubit extends Cubit<ExpensesState> {
  ExpensesCubit() : super(const ExpensesState());

  Future<void> load() async {
    emit(state.copyWith(loading: true, clearError: true));
    try {
      final items = (await Api.get('/api/expenses?status=${state.filter}'))['items'] as List;
      emit(state.copyWith(items: items, loading: false));
    } on ApiError catch (e) {
      emit(state.copyWith(loading: false, error: e.message));
    }
  }

  void setFilter(String f) {
    if (f == state.filter) return;
    emit(state.copyWith(filter: f));
    load();
  }
}
