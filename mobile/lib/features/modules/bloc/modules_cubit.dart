// The person's modules, straight from the server (/api/me → nav), and how they arranged them on
// this phone: which come first on the tab bar (pinned) and which are hidden.
import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/features/modules/data/modules.dart';

class ModulesState extends Equatable {
  final List<Module> all;
  final List<String> pinned, hidden;
  /// The workspace chosen at sign-in (employee, finance, admin, kitchen, garage); null = not chosen.
  final String? workspace;
  const ModulesState({this.all = const [], this.pinned = const [], this.hidden = const [], this.workspace});

  /// The workspaces this person has, in a fixed order.
  List<String> get workspaces {
    const order = ['employee', 'finance', 'admin', 'kitchen', 'garage'];
    final have = {for (final m in all) m.portal};
    return [...order.where(have.contains), ...have.where((p) => !order.contains(p))];
  }

  /// The workspace in use: the chosen one, or the only one there is.
  String get current => workspace != null && workspaces.contains(workspace) ? workspace! : (workspaces.isEmpty ? 'employee' : workspaces.first);

  /// Several workspaces and none chosen yet: ask first.
  bool get needsChoice => workspaces.length > 1 && (workspace == null || !workspaces.contains(workspace));

  /// The tab bar: the current workspace's modules the person hasn't hidden, pinned ones first.
  List<Module> get tabs {
    // On the phone every module is shown together (no workspace choice); employee modules first.
    final v = all.where((m) => !hidden.contains(m.id)).toList();
    final pins = [for (final p in pinned) ...v.where((m) => m.id == p)];
    final rest = v.where((m) => !pins.contains(m)).toList()
      ..sort((a, b) => (a.portal == 'employee' ? 0 : 1).compareTo(b.portal == 'employee' ? 0 : 1));
    return [...pins, ...rest];
  }

  ModulesState copyWith({List<Module>? all, List<String>? pinned, List<String>? hidden, String? workspace}) =>
      ModulesState(all: all ?? this.all, pinned: pinned ?? this.pinned, hidden: hidden ?? this.hidden, workspace: workspace ?? this.workspace);

  @override
  List<Object?> get props => [all.map((m) => m.id).join(','), pinned, hidden, workspace];
}

class ModulesCubit extends Cubit<ModulesState> {
  final Session session;
  ModulesCubit(this.session) : super(const ModulesState()) {
    session.addListener(refresh);
  }

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    emit(ModulesState(all: modulesFrom(session.me), pinned: p.getStringList('pinned_modules') ?? [], hidden: p.getStringList('hidden_modules') ?? [],
        workspace: p.getString(_wsKey)));
  }

  String get _wsKey => 'workspace_${session.me?['user']?['id'] ?? ''}';

  /// Choose the workspace (kept on this phone for this person until they switch).
  Future<void> setWorkspace(String w) async {
    (await SharedPreferences.getInstance()).setString(_wsKey, w);
    emit(state.copyWith(workspace: w));
  }

  /// Ask again (Profile → Switch workspace).
  Future<void> clearWorkspace() async {
    (await SharedPreferences.getInstance()).remove(_wsKey);
    emit(ModulesState(all: state.all, pinned: state.pinned, hidden: state.hidden));
  }

  /// The profile changed (Company Admin turned modules on or off): follow it.
  void refresh() {
    if (isClosed) return;
    // Signed in as someone else (or signed out): their own saved workspace applies.
    SharedPreferences.getInstance().then((p) { if (!isClosed) emit(ModulesState(all: modulesFrom(session.me), pinned: state.pinned, hidden: state.hidden, workspace: p.getString(_wsKey))); });
  }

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
