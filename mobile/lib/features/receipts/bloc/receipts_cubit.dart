// Receipts on this phone: scanned or imported, read offline, enhanced, sent to Finance and kept.
// The gallery groups them by year, then month, then day.
import 'dart:io';

import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/features/receipts/data/receipt_store.dart';

class ReceiptsState extends Equatable {
  final List<Scan> scans;
  final int version;
  final bool importing;
  const ReceiptsState({this.scans = const [], this.version = 0, this.importing = false});

  int get pending => scans.where((s) => s.status != 'Synced').length;

  /// year → month → day → receipts (newest first at every level).
  Map<int, Map<int, Map<DateTime, List<Scan>>>> get gallery {
    final out = <int, Map<int, Map<DateTime, List<Scan>>>>{};
    final sorted = [...scans]..sort((a, b) => b.day.compareTo(a.day) != 0 ? b.day.compareTo(a.day) : b.takenAt.compareTo(a.takenAt));
    for (final s in sorted) {
      final d = s.day;
      out.putIfAbsent(d.year, () => {}).putIfAbsent(d.month, () => {}).putIfAbsent(DateTime(d.year, d.month, d.day), () => []).add(s);
    }
    return out;
  }

  @override
  List<Object?> get props => [version, importing, scans.length];
}

class ReceiptsCubit extends Cubit<ReceiptsState> {
  final Receipts store;
  ReceiptsCubit(this.store) : super(ReceiptsState(scans: List.of(store.scans))) {
    store.addListener(_changed);
  }

  void _changed() { if (!isClosed) emit(ReceiptsState(scans: List.of(store.scans), version: state.version + 1, importing: state.importing)); }

  /// Photos / PDFs from the gallery or files. Returns how many were added.
  Future<int> import(List<File> files) async {
    emit(ReceiptsState(scans: state.scans, version: state.version + 1, importing: true));
    try {
      return await store.import(files);
    } finally {
      emit(ReceiptsState(scans: List.of(store.scans), version: state.version + 1));
    }
  }

  Future<void> remove(Scan s) => store.remove(s);
  Future<void> deleteEverywhere(Scan s) => store.deleteEverywhere(s);
  Future<void> sync() => store.sync();

  @override
  Future<void> close() {
    store.removeListener(_changed);
    return super.close();
  }
}
