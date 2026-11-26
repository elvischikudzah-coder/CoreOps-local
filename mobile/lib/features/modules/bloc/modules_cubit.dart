// The person's modules, straight from the server (/api/me → nav), and how they arranged them on
// this phone: which come first on the tab bar (pinned) and which are hidden.
import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/features/modules/data/modules.dart';

class ModulesState extends Equatable {
  final List<Module> all;
  final List<String> pinned, hidden;
  const ModulesState({this.all = const [], this.pinned = const [], this.hidden = const []});

  /// The tab bar: every module the person can use and hasn't hidden, pinned ones first.
  List<Module> get tabs {
    final v = all.where((m) => !hidden.contains(m.id)).toList();
    final pins = [for (final p in pinned) ...v.where((m) => m.id == p)];
    final rest = v.where((m) => !pins.contains(m)).toList()
      ..sort((a, b) => (a.portal == 'employee' ? 0 : 1).compareTo(b.portal == 'employee' ? 0 : 1));
    return [...pins, ...rest];
  }

  ModulesState copyWith({List<Module>? all, List<String>? pinned, List<String>? hidden}) =>
      ModulesState(all: all ?? this.all, pinned: pinned ?? this.pinned, hidden: hidden ?? this.hidden);

  @override
  List<Object?> get props => [all.map((m) => m.id).join(','), pinned, hidden];
}

class ModulesCubit extends Cubit<ModulesState> {
  final Session session;
  ModulesCubit(this.session) : super(const ModulesState()) {
    session.addListener(refresh);
  }

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    emit(state.copyWith(all: modulesFrom(session.me), pinned: p.getStringList('pinned_modules') ?? [], hidden: p.getStringList('hidden_modules') ?? []));
  }

  /// The profile changed (Company Admin turned modules on or off): follow it.
  void refresh() { if (!isClosed) emit(state.copyWith(all: modulesFrom(session.me))); }

  Future<void> _save(List<String> pinned, List<String> hidden) async {
    final p = await SharedPreferences.getInstance();
    await p.setStringList('pinned_modules', pinned);
    await p.setStringList('hidden_modules', hidden);
    emit(state.copyWith(pinned: pinned, hidden: hidden));
  }

  Future<void> togglePin(Module m) {
    final pinned = [...state.pinned];
    pinned.contains(m.id) ? pinned.remove(m.id) : pinned.add(m.id);
    return _save(pinned, state.hidden);
  }

  Future<void> toggleHidden(Module m) {
    final hidden = [...state.hidden];
    final pinned = [...state.pinned]..remove(m.id);
    hidden.contains(m.id) ? hidden.remove(m.id) : hidden.add(m.id);
    return _save(pinned, hidden);
  }

  /// Drag to reorder the tab bar (the order is kept as the pinned list).
  Future<void> reorder(int from, int to) {
    final order = state.tabs.map((m) => m.id).toList();
    final id = order.removeAt(from);
    order.insert(to, id); // onReorderItem already adjusts for the removed item
    return _save(order, state.hidden);
  }

  @override
  Future<void> close() {
    session.removeListener(refresh);
    return super.close();
  }
}
