// First sign-in on the phone: give the details still missing (employee number, job title,
// department) before using Vantora. All are required. The department's groups
// are given straight away, so the modules that follow match your work. Only departments the
// Company Admin allows are listed; afterwards only an admin can change it.
import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/core/ui/logo.dart';
import 'package:vantora/core/ui/theme.dart';

class CompleteDetailsScreen extends StatefulWidget {
  const CompleteDetailsScreen({super.key});
  @override
  State<CompleteDetailsScreen> createState() => _CompleteDetailsScreenState();
}

class _CompleteDetailsScreenState extends State<CompleteDetailsScreen> {
  final number = TextEditingController(), title = TextEditingController();
  late final List missing = List.of((Session.i.me?['needs_details'] as List?) ?? const ['department_id']);
  bool asks(String k) => missing.contains(k);
  bool get complete => (!asks('department_id') || pick != null) && (!asks('employee_number') || number.text.trim().isNotEmpty) && (!asks('job_title') || title.text.trim().isNotEmpty);

  List items = const [];
  String? pick, error;
  bool loading = true, busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    number.dispose();
    title.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      items = ((await Api.get('/api/me/department'))['items'] as List?) ?? const [];
    } on ApiError catch (e) {
      error = e.message;
    }
    if (mounted) setState(() => loading = false);
  }

  Future<void> _save() async {
    if (!complete) return;
    setState(() => busy = true);
    try {
      // Straight to the server (never queued): the menu that follows depends on it.
      await Api.raw('POST', '${Session.i.server}/api/me/details', body: {'department_id': ?pick, 'employee_number': number.text.trim(), 'job_title': title.text.trim()});
      await Session.i.refreshMe();
      if (mounted) toast(context, 'Thank you. Your details are saved.', tone: ToastTone.success);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, tone: ToastTone.error);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final first = Session.i.name.split(' ').first;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: Column(children: [
          Expanded(child: ListView(padding: const EdgeInsets.fromLTRB(Space.page, 28, Space.page, 16), children: [
            Center(child: Container(
              width: 64, height: 64,
              decoration: BoxDecoration(color: c.primary.withValues(alpha: .12), shape: BoxShape.circle),
              child: Icon(Icons.apartment_rounded, color: c.primary, size: 30),
            )),
            const SizedBox(height: 18),
            Text('Complete your details', textAlign: TextAlign.center, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w500, color: c.inkStrong, letterSpacing: -.4, height: 1.15)),
            const SizedBox(height: 8),
            Text('Hi $first, Vantora needs these before you start. Only your Company Admin can change them later.',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 13.5, color: c.ink2, height: 1.35)),
            const SizedBox(height: 22),
            if (asks('employee_number')) Padding(padding: const EdgeInsets.only(bottom: 12), child: TextField(controller: number, maxLength: 40, onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(labelText: 'Employee number', helperText: 'On your employee card', counterText: ''))),
            if (asks('job_title')) Padding(padding: const EdgeInsets.only(bottom: 12), child: TextField(controller: title, maxLength: 80, onChanged: (_) => setState(() {}),
                textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Job title', counterText: ''))),
            if (asks('department_id')) Padding(padding: const EdgeInsets.only(top: 6, bottom: 10), child: Text('Department', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.inkStrong))),
            if (!asks('department_id')) const SizedBox.shrink()
            else if (loading)
              const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: LogoLoader(size: 44)))
            else if (error != null)
              Glass(child: Column(children: [
                Text(error!, textAlign: TextAlign.center, style: TextStyle(color: c.ink2)),
                TextButton(onPressed: _load, child: const Text('Try again')),
              ]))
            else
              for (final d in items) Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Glass(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  onTap: () => setState(() => pick = '${d['id']}'),
                  child: Row(children: [
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 180),
                      width: 24, height: 24,
                      decoration: BoxDecoration(shape: BoxShape.circle, color: pick == '${d['id']}' ? c.primary : Colors.transparent,
                          border: Border.all(color: pick == '${d['id']}' ? c.primary : c.ink3, width: 1.6)),
                      child: pick == '${d['id']}' ? Icon(Icons.check_rounded, size: 16, color: c.onPrimary) : null,
                    ),
                    const SizedBox(width: 14),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${d['name']}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: c.inkStrong)),
                      if ((d['code'] ?? '').toString().isNotEmpty) Text('${d['code']}', style: TextStyle(fontSize: 12, color: c.ink3)),
                    ])),
                  ]),
                ),
              ),
          ])),
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, 16),
            child: SizedBox(width: double.infinity, height: 56, child: FilledButton(
              onPressed: !complete || busy ? null : _save,
              child: Text(busy ? 'Saving…' : 'Continue'),
            )),
          ),
        ]),
      ),
    );
  }
}
