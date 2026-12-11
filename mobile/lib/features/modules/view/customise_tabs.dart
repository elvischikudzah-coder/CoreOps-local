// Profile → Tab bar: the order of modules on the floating bar (drag), and which ones are hidden.
// What a person can use at all is set by the Company Admin.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/theme.dart';
import 'package:vantora/features/modules/bloc/modules_cubit.dart';

class CustomiseTabsScreen extends StatelessWidget {
  const CustomiseTabsScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<ModulesCubit, ModulesState>(builder: (context, st) {
      final cubit = context.read<ModulesCubit>();
      final tabs = st.tabs;
      final hidden = st.all.where((m) => st.hidden.contains(m.id)).toList();
      return Scaffold(
        backgroundColor: Colors.transparent,
        body: SafeArea(
          bottom: false,
          child: Column(children: [
            const GlassHeader(title: 'Tab bar'),
            Expanded(
              child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, Space.bottom), children: [
                Text('Drag to change the order on the floating bar. Hide modules you don’t use.', style: TextStyle(color: c.ink2, fontSize: 13)),
                const SectionTitle('On the tab bar'),
                Glass(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: ReorderableListView(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    buildDefaultDragHandles: false,
                    onReorderItem: cubit.reorder,
                    children: [
                      for (final (i, m) in tabs.indexed)
                        Padding(
                          key: ValueKey(m.id),
                          padding: const EdgeInsets.symmetric(horizontal: Space.card),
                          child: GlassRow(
                            leading: IconBubble(m.iconData),
                            title: m.label,
                            subtitle: m.portalName,
                            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                              IconButton(tooltip: 'Hide', icon: Icon(Icons.visibility_off_outlined, color: c.ink2), onPressed: () => cubit.toggleHidden(m)),
                              ReorderableDragStartListener(index: i, child: Padding(padding: const EdgeInsets.all(8), child: Icon(Icons.drag_handle, color: c.ink3))),
                            ]),
                          ),
                        ),
                    ],
                  ),
                ),
                if (hidden.isNotEmpty) ...[
                  const SectionTitle('Hidden'),
                  Glass(
                    padding: const EdgeInsets.symmetric(horizontal: Space.card, vertical: 6),
                    child: Column(children: [
                      for (final m in hidden)
                        GlassRow(leading: IconBubble(m.iconData), title: m.label, subtitle: m.portalName,
                            trailing: TextButton(onPressed: () => cubit.toggleHidden(m), child: const Text('Show'))),
                    ]),
                  ),
                ],
              ]),
            ),
          ]),
        ),
      );
    });
  }
}
