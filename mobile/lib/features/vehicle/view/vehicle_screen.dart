// My Vehicle: the assigned vehicle, its fill-ups, and two actions —
// * Add fuel: a photo of the odometer and the fuel receipt. Vantora reads both (odometer number,
//   litres, amount, station, date, and every labelled line on the receipt) and fills in the form;
//   the driver checks it and saves. The receipt also goes to their Receipts.
// * Submit mileage: just the reading (works offline — sent when Vantora can be reached).
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:image_picker/image_picker.dart';

import 'package:coreops/core/api/api.dart';
import 'package:coreops/core/ui/glass.dart';
import 'package:coreops/core/ui/logo.dart';
import 'package:coreops/core/ui/theme.dart';
import 'package:coreops/features/vehicle/bloc/vehicle_cubit.dart';

String km(num? v) => v == null ? '—' : '${v.round().toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},')} km';

class VehicleScreen extends StatelessWidget {
  const VehicleScreen({super.key});
  @override
  Widget build(BuildContext context) => BlocProvider(create: (_) => VehicleCubit()..load(), child: const _VehicleView());
}

class _VehicleView extends StatelessWidget {
  const _VehicleView();

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return BlocBuilder<VehicleCubit, VehicleState>(builder: (context, st) {
      final cubit = context.read<VehicleCubit>();
      final v = st.vehicle;
      final canAdd = Session.i.can('emp.vehicle', 'create');
      Future<void> open(Widget page) async {
        final saved = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => page));
        if (saved == true) cubit.load();
      }
      return GlassPage(
        title: 'My Vehicle',
        onRefresh: cubit.load,
        children: [
          if (st.loading && st.vehicles.isEmpty) const Glass(child: Loading(height: 120))
          else if (st.error != null && st.vehicles.isEmpty) EmptyNote(st.error!, icon: Icons.cloud_off_outlined)
          else if (v == null) const EmptyNote('No vehicle is assigned to you.', icon: Icons.directions_car_outlined)
          else ...[
            if (st.vehicles.length > 1) ...[
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final x in st.vehicles)
                  ChoiceChip(label: Text('${x['registration']}'), selected: x['id'] == v['id'], onSelected: (_) => cubit.choose(x['id'] as String)),
              ]),
              const SizedBox(height: 14),
            ],
            Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const IconBubble(Icons.directions_car_outlined, size: 48),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${v['registration']}', style: TextStyle(fontSize: 20, color: c.inkStrong, fontWeight: FontWeight.w500)),
                  Text([v['make'], v['model'], v['year']].where((x) => x != null && '$x'.isNotEmpty).join(' '), style: TextStyle(color: c.ink2, fontSize: 13)),
                ])),
                statusPill(context, v['status'] as String?),
              ]),
              const SizedBox(height: 16),
              Text('Odometer', style: TextStyle(color: c.ink2, fontSize: 13)),
              const SizedBox(height: 4),
              Text(km(v['mileage'] as num?), style: TextStyle(fontSize: 30, color: c.inkStrong, letterSpacing: -.5)),
              if (v['service'] is Map && (v['service'] as Map)['label'] != null)
                Padding(padding: const EdgeInsets.only(top: 6), child: Text('Service: ${(v['service'] as Map)['label']}', style: TextStyle(color: c.ink2, fontSize: 12.5))),
            ])),
            if (canAdd) ...[
              const SizedBox(height: 18),
              QuickGrid(actions: [
                QuickAction(icon: Icons.local_gas_station_outlined, label: 'Add fuel', onTap: () => open(FuelScreen(vehicle: v))),
                QuickAction(icon: Icons.speed_outlined, label: 'Submit mileage', onTap: () => open(MileageScreen(vehicle: v))),
              ]),
            ],
            const SectionTitle('Fill-ups'),
            if (st.fuel.isEmpty) const EmptyNote('No fill-ups yet. Use Add fuel after filling up.', icon: Icons.local_gas_station_outlined)
            else Glass(
              padding: kListCard,
              child: Column(children: [
                for (final f in st.fuel)
                  GlassRow(
                    leading: const IconBubble(Icons.local_gas_station_outlined),
                    title: km(f['reading'] as num?),
                    subtitle: [
                      niceDate(f['filled_on'] as String?),
                      if (f['distance'] != null) '+${km(f['distance'] as num)}',
                      if (f['litres'] != null) '${f['litres']} L',
                      if (f['km_per_litre'] != null) '${f['km_per_litre']} km/L',
                      if (f['station'] != null) '${f['station']}',
                    ].join(' · '),
                    trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                      Text(f['amount'] == null ? '—' : money(f['amount'] as num, f['currency'] as String?), style: TextStyle(fontSize: 15, color: c.inkStrong, fontWeight: FontWeight.w500)),
                      if (f['reading_status'] == 'Flagged') ...[const SizedBox(height: 4), Pill('Under review', color: c.warning)],
                    ]),
                    onTap: () => _details(context, f),
                  ),
              ]),
            ),
          ],
        ],
      );
    });
  }

  void _details(BuildContext context, Map f) {
    final rows = [
      ('Odometer', km(f['reading'] as num?)), ('Date', niceDate(f['filled_on'] as String?)), ('Distance', f['distance'] == null ? null : km(f['distance'] as num)),
      ('Litres', f['litres'] == null ? null : '${f['litres']} L'), ('km per litre', f['km_per_litre']?.toString()),
      ('Amount', f['amount'] == null ? null : money(f['amount'] as num, f['currency'] as String?)), ('Station', f['station']),
      for (final d in fuelDetails) (d.$2, d.$1 == 'card_last4' && f[d.$1] != null ? '•••• ${f[d.$1]}' : f[d.$1]?.toString()),
      ('Reading', f['reading_status'] == 'Flagged' ? 'Under review: ${f['flag_reason'] ?? ''}' : null),
    ];
    showModalBottomSheet(context: context, isScrollControlled: true, backgroundColor: Colors.transparent, builder: (ctx) {
      final c = C.of(ctx);
      return Glass(radius: 28, opacity: .94, child: SafeArea(top: false, child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        Text('Fill-up', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: c.inkStrong)),
        const SizedBox(height: 8),
        for (final r in rows)
          if (r.$2 != null && '${r.$2}'.isNotEmpty)
            Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 140, child: Text(r.$1, style: TextStyle(color: c.ink2, fontSize: 13))),
              Expanded(child: Text('${r.$2}', textAlign: TextAlign.right, style: TextStyle(color: c.inkStrong, fontSize: 14))),
            ])),
      ]))));
    });
  }
}

/// Everything else a fuel receipt says (same keys as the server's FUEL_DETAILS).
const fuelDetails = [
  ('receipt_number', 'Receipt no.'), ('filled_time', 'Time'), ('pump', 'Pump'), ('attendant', 'Attendant'), ('product', 'Product'),
  ('unit_price', 'Unit price'), ('payment_method', 'Payment method'), ('card_last4', 'Card (last 4)'), ('card_transaction', 'Card transaction'),
  ('card_balance_before', 'Card balance before'), ('fuel_redeemed', 'Fuel redeemed'), ('card_balance_after', 'Card balance after'), ('payment_status', 'Status'),
];

const _currencies = ['USD', 'ZWG', 'ZAR', 'ZWL'];

class FuelScreen extends StatefulWidget {
  final Map vehicle;
  const FuelScreen({super.key, required this.vehicle});
  @override
  State<FuelScreen> createState() => _FuelScreenState();
}

class _FuelScreenState extends State<FuelScreen> {
  final reading = TextEditingController(), litres = TextEditingController(), amount = TextEditingController(), station = TextEditingController();
  final details = {for (final d in fuelDetails) d.$1: TextEditingController()};
  String currency = 'USD';
  DateTime on = DateTime.now();
  File? odo, rec;
  bool readingOdo = false, readingRec = false, busy = false, more = false;
  List<String> found = [];
  String? warning;

  String get vid => widget.vehicle['id'] as String;
  num? get last => widget.vehicle['mileage'] as num?;

  @override
  void dispose() {
    for (final t in [reading, litres, amount, station, ...details.values]) { t.dispose(); }
    super.dispose();
  }

  Future<void> _pick(String kind) async {
    final source = await showModalBottomSheet<ImageSource>(context: context, backgroundColor: Colors.transparent, builder: (ctx) => Glass(
      radius: 28, opacity: .94,
      child: SafeArea(top: false, child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Icons.photo_camera_outlined), title: const Text('Take a photo'), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
        ListTile(leading: const Icon(Icons.photo_library_outlined), title: const Text('Choose from gallery'), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
      ])),
    ));
    if (source == null) return;
    final x = await ImagePicker().pickImage(source: source, imageQuality: 85, maxWidth: 2200, maxHeight: 3200);
    if (x == null) return;
    final f = File(x.path);
    setState(() { if (kind == 'odometer') { odo = f; } else { rec = f; } });
    _read(kind, f);
  }

  /// Reads the photo and fills in empty fields only; the driver checks everything.
  Future<void> _read(String kind, File f) async {
    setState(() { if (kind == 'odometer') { readingOdo = true; } else { readingRec = true; } });
    try {
      final r = await Api.upload('/api/my-vehicle/$vid/fuel/read', const [], extra: {kind: f}) as Map;
      final got = <String>[];
      void fill(TextEditingController t, dynamic v, String label) { if (v != null && '$v'.isNotEmpty && t.text.isEmpty) { t.text = '$v'; got.add(label); } }
      if (kind == 'odometer') {
        fill(reading, r['reading'], 'odometer');
        if (r['reading'] == null && mounted) toast(context, 'Couldn’t read the odometer from the photo — type the reading.');
      } else {
        fill(litres, r['litres'], 'litres');
        fill(amount, r['amount'] == null ? null : (r['amount'] as num).toStringAsFixed(2), 'amount');
        fill(station, r['station'], 'station');
        if (_currencies.contains(r['currency'])) { currency = r['currency'] as String; got.add('currency'); }
        final d = DateTime.tryParse('${r['date']}');
        if (d != null && !d.isAfter(DateTime.now())) { on = d; got.add('date'); }
        var n = 0;
        for (final e in details.entries) {
          final v = r[e.key];
          if (v != null && '$v'.isNotEmpty && e.value.text.isEmpty) { e.value.text = '$v'; n++; }
        }
        if (n > 0) { got.add('$n receipt detail${n == 1 ? '' : 's'}'); more = true; }
        warning = r['warning'] as String?;
      }
      if (mounted) setState(() => found = {...found, ...got}.toList());
    } on ApiError catch (e) {
      if (mounted && e.status == 0) toast(context, 'Offline — the photos can’t be read now. Type the details.');
    } finally {
      if (mounted) setState(() { if (kind == 'odometer') { readingOdo = false; } else { readingRec = false; } });
    }
  }

  Future<void> _save() async {
    final n = int.tryParse(reading.text.replaceAll(RegExp(r'\D'), ''));
    if (n == null || odo == null || rec == null) { toast(context, 'Add both photos and the odometer reading.'); return; }
    if (last != null && n < last!) { toast(context, 'The reading must be at least ${km(last)}.'); return; }
    setState(() => busy = true);
    try {
      final fields = <String, String>{
        'reading': '$n', 'recorded_on': on.toIso8601String().substring(0, 10), 'currency': currency,
        if (litres.text.trim().isNotEmpty) 'litres': litres.text.trim(),
        if (amount.text.trim().isNotEmpty) 'amount': amount.text.trim(),
        if (station.text.trim().isNotEmpty) 'station': station.text.trim(),
        for (final e in details.entries) if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim(),
      };
      final r = await Api.uploadOrQueue('/api/my-vehicle/$vid/fuel', fields: fields, files: {'odometer': odo!, 'receipt': rec!}) as Map;
      if (!mounted) return;
      toast(context, r['queued'] == true
          ? 'Saved on this phone. The fill-up and its photos are sent when you’re back online.'
          : r['status'] == 'Flagged'
          ? 'Saved. The reading was sent to your fleet manager to check: ${r['flag_reason']}'
          : 'Fill-up saved. The receipt is in your Receipts too.');
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    final reading_ = readingOdo || readingRec;
    final filled = details.values.where((t) => t.text.isNotEmpty).length;
    return GlassPage(
      title: 'Add fuel',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: [
        Text('${widget.vehicle['registration']} · last ${km(last)}', textAlign: TextAlign.center, style: TextStyle(color: c.ink2, fontSize: 13)),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: _PhotoTile(label: 'Odometer photo', hint: 'The dashboard reading', file: odo, busy: readingOdo, onTap: () => _pick('odometer'))),
          const SizedBox(width: 12),
          Expanded(child: _PhotoTile(label: 'Fuel receipt', hint: 'The whole receipt', file: rec, busy: readingRec, onTap: () => _pick('receipt'))),
        ]),
        if (reading_) ...[
          const SizedBox(height: 12),
          Glass(padding: const EdgeInsets.all(14), child: Row(children: [
            const SizedBox(width: 22, height: 22, child: LogoLoader(size: 14)),
            const SizedBox(width: 10),
            Expanded(child: Text('Reading ${readingOdo && readingRec ? 'the photos' : readingOdo ? 'the odometer' : 'the receipt'}…', style: TextStyle(color: c.inkBody))),
          ])),
        ] else if (found.isNotEmpty) ...[
          const SizedBox(height: 12),
          Glass(padding: const EdgeInsets.all(14), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.check_circle_outline, color: c.success, size: 20),
            const SizedBox(width: 10),
            Expanded(child: Text('Filled in from the photos: ${found.join(', ')}. Check them before saving.', style: TextStyle(color: c.inkBody, fontSize: 13.5))),
          ])),
        ],
        if (warning != null) ...[
          const SizedBox(height: 12),
          Glass(padding: const EdgeInsets.all(14), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.warning_amber_rounded, color: c.warning, size: 20),
            const SizedBox(width: 10),
            Expanded(child: Text(warning!, style: TextStyle(color: c.inkBody, fontSize: 13.5))),
          ])),
        ],
        const SizedBox(height: 14),
        Glass(child: Column(children: [
          TextField(controller: reading, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: 'Odometer reading (km)', hintText: last == null ? null : 'Last: ${km(last)}', prefixIcon: const Icon(Icons.speed_outlined))),
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () async {
              final d = await showDatePicker(context: context, initialDate: on, firstDate: DateTime.now().subtract(const Duration(days: 365)), lastDate: DateTime.now());
              if (d != null) setState(() => on = d);
            },
            child: InputDecorator(decoration: const InputDecoration(labelText: 'Date', prefixIcon: Icon(Icons.event_outlined)), child: Text(niceDate(on.toIso8601String().substring(0, 10)))),
          ),
          const SizedBox(height: 12),
          TextField(controller: litres, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Litres (optional)', prefixIcon: Icon(Icons.water_drop_outlined))),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Amount (optional)', prefixIcon: Icon(Icons.payments_outlined)))),
            const SizedBox(width: 10),
            DropdownButton<String>(dropdownColor: C.of(context).sheet, menuMaxHeight: 380, elevation: 6, value: currency, underline: const SizedBox(), borderRadius: BorderRadius.circular(16),
                items: [for (final cur in _currencies) DropdownMenuItem(value: cur, child: Text(cur))], onChanged: (x) => setState(() => currency = x ?? currency)),
          ]),
          const SizedBox(height: 12),
          TextField(controller: station, decoration: const InputDecoration(labelText: 'Station (optional)', prefixIcon: Icon(Icons.local_gas_station_outlined))),
        ])),
        const SizedBox(height: 14),
        Glass(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4), child: Column(children: [
          ListTile(
            title: Text('Receipt details', style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w500)),
            subtitle: Text(filled > 0 ? '$filled of ${fuelDetails.length} filled in' : 'Receipt no., pump, attendant, product, payment and card', style: TextStyle(color: c.ink2, fontSize: 12.5)),
            trailing: Icon(more ? Icons.expand_less : Icons.expand_more, color: c.ink2),
            onTap: () => setState(() => more = !more),
          ),
          if (more)
            Padding(padding: const EdgeInsets.fromLTRB(8, 0, 8, 12), child: Column(children: [
              for (final d in fuelDetails)
                Padding(padding: const EdgeInsets.only(top: 10), child: TextField(
                  controller: details[d.$1],
                  keyboardType: ['unit_price', 'pump', 'card_last4'].contains(d.$1) ? const TextInputType.numberWithOptions(decimal: true) : null,
                  maxLength: d.$1 == 'card_last4' ? 4 : null,
                  decoration: InputDecoration(labelText: d.$2, counterText: '', helperText: d.$1 == 'card_last4' ? 'Only the last 4 digits are kept' : null),
                )),
            ])),
        ])),
        const SizedBox(height: 22),
        FilledButton.icon(onPressed: busy || reading_ ? null : _save, icon: const Icon(Icons.local_gas_station_outlined), label: Text(busy ? 'Saving…' : 'Save fill-up')),
      ],
    );
  }
}

class _PhotoTile extends StatelessWidget {
  final String label, hint;
  final File? file;
  final bool busy;
  final VoidCallback onTap;
  const _PhotoTile({required this.label, required this.hint, required this.file, required this.busy, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return Glass(
      padding: EdgeInsets.zero,
      onTap: busy ? null : onTap,
      child: SizedBox(height: 150, child: ClipRRect(
        borderRadius: BorderRadius.circular(24),
        child: file != null
            ? Stack(fit: StackFit.expand, children: [
                Image.file(file!, fit: BoxFit.cover, cacheWidth: 600),
                if (busy) Container(color: Colors.black26, alignment: Alignment.center, child: const LogoLoader(size: 22)),
              ])
            : Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                Icon(Icons.photo_camera_outlined, color: c.primary),
                const SizedBox(height: 6),
                Text(label, style: TextStyle(color: c.inkStrong, fontWeight: FontWeight.w500, fontSize: 13.5)),
                Text(hint, style: TextStyle(color: c.ink3, fontSize: 11.5)),
              ]),
      )),
    );
  }
}

class MileageScreen extends StatefulWidget {
  final Map vehicle;
  const MileageScreen({super.key, required this.vehicle});
  @override
  State<MileageScreen> createState() => _MileageScreenState();
}

class _MileageScreenState extends State<MileageScreen> {
  final reading = TextEditingController(), note = TextEditingController();
  DateTime on = DateTime.now();
  bool busy = false;
  num? get last => widget.vehicle['mileage'] as num?;

  Future<void> _save() async {
    final n = int.tryParse(reading.text.replaceAll(RegExp(r'\D'), ''));
    if (n == null) { toast(context, 'Enter the odometer reading.'); return; }
    if (last != null && n < last!) { toast(context, 'The reading must be at least ${km(last)}.'); return; }
    setState(() => busy = true);
    try {
      final r = await Api.post('/api/my-vehicle/${widget.vehicle['id']}/mileage', {'reading': n, 'recorded_on': on.toIso8601String().substring(0, 10), 'note': note.text.trim()});
      if (!mounted) return;
      toast(context, r is Map && r['queued'] == true
          ? 'Saved on this phone. It’s sent when Vantora can be reached.'
          : r is Map && r['status'] == 'Flagged' ? 'Saved and sent to your fleet manager to check: ${r['flag_reason']}' : 'Mileage saved.');
      Navigator.pop(context, true);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = C.of(context);
    return GlassPage(
      title: 'Submit mileage',
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
      children: [
        Glass(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${widget.vehicle['registration']} · last recorded ${km(last)}', style: TextStyle(color: c.ink2, fontSize: 13)),
          const SizedBox(height: 4),
          Text('Readings can’t go down; unusually large jumps are checked by your fleet manager.', style: TextStyle(color: c.ink3, fontSize: 12)),
          const SizedBox(height: 14),
          TextField(controller: reading, autofocus: true, keyboardType: TextInputType.number, style: TextStyle(fontSize: 28, color: c.inkStrong),
              decoration: const InputDecoration(labelText: 'Odometer reading (km)', prefixIcon: Icon(Icons.speed_outlined))),
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () async {
              final d = await showDatePicker(context: context, initialDate: on, firstDate: DateTime.now().subtract(const Duration(days: 365)), lastDate: DateTime.now());
              if (d != null) setState(() => on = d);
            },
            child: InputDecorator(decoration: const InputDecoration(labelText: 'Date of reading', prefixIcon: Icon(Icons.event_outlined)), child: Text(niceDate(on.toIso8601String().substring(0, 10)))),
          ),
          const SizedBox(height: 12),
          TextField(controller: note, decoration: const InputDecoration(labelText: 'Note (optional)', prefixIcon: Icon(Icons.edit_note))),
        ])),
        const SizedBox(height: 22),
        FilledButton(onPressed: busy ? null : _save, child: Text(busy ? 'Saving…' : 'Save reading')),
      ],
    );
  }
}
