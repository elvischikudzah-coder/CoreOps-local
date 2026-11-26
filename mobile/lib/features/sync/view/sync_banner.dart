// A slim bar at the top of the app: offline, changes waiting to send, sending, or refused ones.
// Tapping it lists what's waiting (and lets the person discard a change the server refused).
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/core/offline/offline_store.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/sync/bloc/sync_cubit.dart';

class SyncBanner extends StatelessWidget {
  const SyncBanner({super.key});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<SyncCubit, SyncState>(builder: (context, st) {
      final show = !st.online || st.waiting > 0 || st.failed > 0;
      final (IconData icon, String text, Color color) = st.failed > 0
          ? (Icons.error_outline, '${st.failed} change${st.failed == 1 ? '' : 's'} couldn’t be sent — tap to see', c.error)
          : st.sending
              ? (Icons.cloud_upload_outlined, 'Sending ${st.waiting} change${st.waiting == 1 ? '' : 's'}…', c.primary)
              : !st.online
                  ? (Icons.cloud_off_outlined, st.waiting > 0 ? 'Offline · ${st.waiting} waiting to send' : 'Offline · you can keep working', c.warning)
                  : (Icons.schedule, '${st.waiting} waiting to send', c.warning);
      return AnimatedSize(
        duration: const Duration(milliseconds: 250),
        child: !show ? const SizedBox(width: double.infinity) : Padding(
          padding: const EdgeInsets.fromLTRB(Space.page, 6, Space.page, 0),
          child: Glass(
            radius: 16,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            onTap: () => _sheet(context),
            child: Row(children: [
              if (st.sending) const SizedBox(width: 18, height: 18, child: LogoLoader(size: 12)) else Icon(icon, size: 18, color: color),
              const SizedBox(width: 10),
              Expanded(child: Text(text, style: TextStyle(fontSize: 13, color: c.inkStrong))),
              if (st.online && st.waiting > 0 && !st.sending)
                TextButton(onPressed: context.read<SyncCubit>().sync, child: const Text('Send now')),
            ]),
          ),
        ),
      );
    });
  }

  void _sheet(BuildContext context) {
    final cubit = context.read<SyncCubit>();
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => AnimatedBuilder(
        animation: Outbox.i,
        builder: (ctx, _) {
          final c = C.of(ctx);
          final items = Outbox.i.items;
          return Glass(
            radius: 28,
            opacity: .92,
            child: SafeArea(top: false, child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Waiting to send', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: c.inkStrong)),
              const SizedBox(height: 4),
              Text('Made on this device. Sent in order as soon as CoreOps can be reached.', style: TextStyle(fontSize: 12.5, color: c.ink2)),
              const SizedBox(height: 8),
              if (items.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 16), child: Text('Nothing waiting.', style: TextStyle(color: c.ink2))),
              for (final it in items)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(it.error == null ? Icons.schedule : Icons.error_outline, color: it.error == null ? c.warning : c.error),
                  title: Text(it.label, style: TextStyle(color: c.inkStrong)),
                  subtitle: Text(it.error ?? 'Saved ${TimeOfDay.fromDateTime(it.created).format(ctx)}', style: TextStyle(fontSize: 12, color: c.ink2)),
                  trailing: it.error == null ? null : TextButton(onPressed: () => cubit.discard(it), child: const Text('Discard')),
                ),
            ])),
          );
        },
      ),
    );
  }
}
