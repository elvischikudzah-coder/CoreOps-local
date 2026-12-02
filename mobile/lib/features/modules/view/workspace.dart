// Workspaces: someone with more than one (Employee, Finance, Company Admin, Kitchen, Garage)
// chooses which one to work in when they sign in, and can switch later. The tab bar, the swipe-up
// sheet and Home then show that workspace only.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/modules/bloc/modules_cubit.dart';
import 'package:coreops/features/modules/data/modules.dart';
import 'package:coreops/features/modules/native/records.dart';
import 'package:coreops/features/modules/native/specs.dart';

const workspaceInfo = <String, (String, String, IconData)>{
  'employee': ('Employee', 'Your claims, receipts, requests, lunch and the operations you look after', Icons.badge_outlined),
  'finance': ('Finance', 'Approvals, exceptions, payments, petty cash and garage invoices', Icons.account_balance_outlined),
  'admin': ('Company Admin', 'People, departments, groups and access', Icons.admin_panel_settings_outlined),
  'kitchen': ('Kitchen', 'Food orders, daily dishes, kitchen staff and the kitchen dashboard', Icons.soup_kitchen_outlined),
  'garage': ('Garage', 'Jobs, vehicles and invoices', Icons.build_outlined),
};

(String, String, IconData) workspaceOf(String w) => workspaceInfo[w] ?? (w, '', Icons.apps_rounded);

class WorkspaceChooser extends StatelessWidget {
  const WorkspaceChooser({super.key});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final ms = context.watch<ModulesCubit>().state;
    final first = Session.i.name.split(' ').first;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 28, Space.page, 24), children: [
          Center(child: Container(
            width: 64, height: 64,
            decoration: BoxDecoration(color: c.primary.withValues(alpha: .12), shape: BoxShape.circle),
            child: Icon(Icons.workspaces_outline, color: c.primary, size: 30),
          )),
          const SizedBox(height: 18),
          Text('Where are you working today?', textAlign: TextAlign.center, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w500, color: c.inkStrong, letterSpacing: -.4, height: 1.15)),
          const SizedBox(height: 8),
          Text('Hi $first, choose a workspace. You can switch any time from your profile.', textAlign: TextAlign.center, style: TextStyle(fontSize: 13.5, color: c.ink2, height: 1.35)),
          const SizedBox(height: 24),
          for (final w in ms.workspaces) Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Glass(
              padding: const EdgeInsets.all(16),
              onTap: () => context.read<ModulesCubit>().setWorkspace(w),
              child: Row(children: [
                Container(
                  width: 52, height: 52,
                  decoration: BoxDecoration(color: c.primary, borderRadius: BorderRadius.circular(16)),
                  child: Icon(workspaceOf(w).$3, color: c.onPrimary, size: 26),
                ),
                const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(workspaceOf(w).$1, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: c.inkStrong)),
                  const SizedBox(height: 3),
                  Text(workspaceOf(w).$2, style: TextStyle(fontSize: 12.5, color: c.ink2, height: 1.3)),
                  const SizedBox(height: 4),
                  Text('${ms.all.where((m) => m.portal == w).length} modules', style: TextStyle(fontSize: 11.5, color: c.ink3)),
                ])),
                Icon(Icons.chevron_right_rounded, color: c.ink3),
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

/// Home in a workspace other than Employee: its dashboard (when it has one) and its modules.
class WorkspaceHome extends StatelessWidget {
  final String workspace;
  final List<Module> modules;
  const WorkspaceHome({super.key, required this.workspace, required this.modules});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final info = workspaceOf(workspace);
    final dash = modules.map((m) => nativeSpecs[m.id]).where((s) => s != null && s.$2.first.stats != null).firstOrNull;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.page, 10, Space.page, 8),
            child: Row(children: [
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${Session.i.me?['user']?['tenant_name'] ?? ''}', style: TextStyle(fontSize: 12.5, color: c.ink2)),
                Text(info.$1, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w500, color: c.inkStrong, letterSpacing: -.3)),
              ])),
              if (context.read<ModulesCubit>().state.workspaces.length > 1)
                TextButton.icon(onPressed: () => context.read<ModulesCubit>().clearWorkspace(), icon: const Icon(Icons.swap_horiz_rounded), label: const Text('Switch')),
            ]),
          ),
          Expanded(child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, Space.bottom), children: [
            GridView.count(
              crossAxisCount: 3, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 10, crossAxisSpacing: 10, childAspectRatio: .95,
              children: [
                for (final m in modules)
                  Glass(
                    padding: const EdgeInsets.all(10),
                    onTap: () => openModule(context, m),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Container(width: 44, height: 44, decoration: BoxDecoration(color: c.primary.withValues(alpha: .1), borderRadius: BorderRadius.circular(14)),
                          child: Icon(m.iconData, color: c.primary)),
                      const SizedBox(height: 8),
                      Text(m.label, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.inkBody, height: 1.15)),
                    ]),
                  ),
              ],
            ),
            if (dash != null) ...[
              const SizedBox(height: 20),
              const SectionTitle('Today'),
              SizedBox(height: 640, child: StatsView(spec: dash.$2.first.stats!)),
            ],
          ])),
        ]),
      ),
    );
  }
}
