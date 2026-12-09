// Which Vantora server this app opens (null = not chosen yet → Connect screen). Remembered between runs.
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops_desktop/core/data/settings.dart';

class ServerCubit extends Cubit<String?> {
  ServerCubit() : super(Settings.server);

  Future<void> connect(String server) async {
    await Settings.setServer(server);
    emit(server);
  }

  Future<void> change() async {
    await Settings.setServer(null);
    emit(null);
  }
}
