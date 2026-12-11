// My Vehicle: the vehicles assigned to me, the one I'm looking at, and its fill-ups.
import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/api/api.dart';

class VehicleState extends Equatable {
  final bool loading;
  final String? error;
  final List<Map> vehicles;
  final String? selected;
  final List<Map> fuel;
  const VehicleState({this.loading = true, this.error, this.vehicles = const [], this.selected, this.fuel = const []});

  Map? get vehicle => vehicles.cast<Map?>().firstWhere((v) => v?['id'] == selected, orElse: () => vehicles.isEmpty ? null : vehicles.first);

  VehicleState copy({bool? loading, String? error, List<Map>? vehicles, String? selected, List<Map>? fuel}) => VehicleState(
      loading: loading ?? this.loading, error: error, vehicles: vehicles ?? this.vehicles, selected: selected ?? this.selected, fuel: fuel ?? this.fuel);

  @override
  List<Object?> get props => [loading, error, vehicles, selected, fuel];
}

class VehicleCubit extends Cubit<VehicleState> {
  VehicleCubit() : super(const VehicleState());

  Future<void> load() async {
    emit(state.copy(loading: true));
    try {
      final r = await Api.get('/api/my-vehicle');
      final list = ((r['items'] as List?) ?? const []).cast<Map>();
      final sel = list.any((v) => v['id'] == state.selected) ? state.selected : (list.isEmpty ? null : list.first['id'] as String);
      emit(state.copy(loading: false, vehicles: list, selected: sel));
      await loadFuel();
    } on ApiError catch (e) {
      emit(state.copy(loading: false, error: e.message));
    }
  }

  Future<void> loadFuel() async {
    final id = state.vehicle?['id'];
    if (id == null) { emit(state.copy(fuel: const [])); return; }
    try {
      final r = await Api.get('/api/my-vehicle/$id/fuel');
      emit(state.copy(fuel: ((r['items'] as List?) ?? const []).cast<Map>()));
    } on ApiError {
      emit(state.copy(fuel: const []));
    }
  }

  Future<void> choose(String id) async {
    emit(state.copy(selected: id, fuel: const []));
    await loadFuel();
  }
}
