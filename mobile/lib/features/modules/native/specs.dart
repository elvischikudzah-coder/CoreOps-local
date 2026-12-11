// What each module shows on the phone (drawn natively by records.dart). Keyed by "portal/module"
// as in the server's menu (/api/me → nav). Actions call the same endpoints as the web app, so
// the server's checks (permissions, required reasons, policies) apply unchanged.
import 'package:flutter/material.dart';

import 'package:vantora/core/ui/glass.dart';
import 'package:vantora/features/modules/native/records.dart';

String _s(Item m, String k) => '${pick(m, k) ?? ''}';
String _join(List<String?> parts) => parts.where((p) => p != null && p.isNotEmpty && p != 'null').join(' · ');
String _money(Item m, String k, [String cur = 'currency']) => money((pick(m, k) as num?) ?? 0, '${pick(m, cur) ?? 'USD'}');

// ------------------------------------------------------------------ shared pieces

ActionSpec _decide(String label, IconData icon, String decision, String Function(Item) path, bool Function(Item) when,
        {NoteRule note = NoteRule.none, bool danger = false, bool primary = false, String? prompt}) =>
    ActionSpec(label: label, icon: icon, path: path, when: when, note: note, danger: danger, primary: primary, notePrompt: prompt,
        body: (m, _, n) => {'decision': decision, 'note': n});

bool _pending(Item m) => ['Pending approval', 'Submitted', 'Awaiting approver'].contains(m['status']);

final _expenseFields = [
  const FieldSpec('Reference', 'reference'), const FieldSpec('Employee', 'employee'), const FieldSpec('Department', 'department'),
  const FieldSpec('Merchant', 'merchant'), const FieldSpec('Category', 'category'), const FieldSpec('Date', 'expense_date', Kind.date),
  const FieldSpec('Amount', 'amount', Kind.money), const FieldSpec('Tax', 'tax', Kind.money), const FieldSpec('Exception', 'exception_reason'),
  const FieldSpec('Processing', 'processing'), const FieldSpec('Decision note', 'decision_note'),
];

ListSpec _expenses(String path, {String empty = 'No claims.'}) => ListSpec(
      path: path, icon: Icons.receipt_long_outlined, statusKey: 'status', empty: empty,
      title: (m) => _s(m, 'merchant').isEmpty ? _s(m, 'description') : _s(m, 'merchant'),
      subtitle: (m) => _join([_s(m, 'employee'), _s(m, 'reference'), _s(m, 'category')]),
      amount: (m) => _money(m, 'amount'),
      fields: _expenseFields,
      actions: [
        // An exception needs a note to approve; rejecting always needs a reason (server rules).
        _decide('Approve', Icons.check_rounded, 'approve', (m) => '/api/finance/expenses/${m['id']}/decision', _pending,
            primary: true, note: NoteRule.optional, prompt: 'Note (needed when it’s an exception)'),
        _decide('Reject', Icons.close_rounded, 'reject', (m) => '/api/finance/expenses/${m['id']}/decision', _pending,
            danger: true, note: NoteRule.required, prompt: 'Why is it rejected?'),
      ],
    );

final _vehicleList = ListSpec(
  path: '/api/fleet/vehicles', icon: Icons.directions_car_outlined, statusKey: 'service_status', empty: 'No vehicles.',
  title: (m) => _s(m, 'registration'),
  subtitle: (m) => _join(['${_s(m, 'make')} ${_s(m, 'model')}'.trim(), _s(m, 'department'), _s(m, 'drivers')]),
  // Km left before the service: garage's last service + interval, against the latest odometer (fuel stops).
  amount: (m) { final k = pick(m, 'service.km_left'); return k == null ? (m['mileage'] == null ? '' : '${m['mileage']} km') : (k as num) < 0 ? '${-k} km over' : '$k km left'; },
  fields: const [
    FieldSpec('Km left to service', 'service.km_left', Kind.number), FieldSpec('Service due at (km)', 'service.due_km', Kind.number),
    FieldSpec('Odometer now', 'service.odometer.km', Kind.number), FieldSpec('Odometer from', 'service.odometer.station'), FieldSpec('Odometer date', 'service.odometer.date', Kind.date),
    FieldSpec('Last service (km)', 'service.last_service.km', Kind.number), FieldSpec('Last service', 'service.last_service.date', Kind.date), FieldSpec('Garage job', 'service.last_service.job'),
    FieldSpec('Vehicle', 'make'), FieldSpec('Model', 'model'), FieldSpec('Year', 'year', Kind.number), FieldSpec('Type', 'vtype'),
    FieldSpec('Mileage (km)', 'mileage', Kind.number), FieldSpec('Next service', 'next_service', Kind.date), FieldSpec('Service', 'service_status', Kind.status),
    FieldSpec('Licence expires', 'licence_expiry', Kind.date), FieldSpec('Insurance expires', 'insurance_expiry', Kind.date),
    FieldSpec('Open issues', 'open_issues', Kind.number), FieldSpec('Open garage jobs', 'open_jobs', Kind.number), FieldSpec('Drivers', 'drivers'),
  ],
);

// ------------------------------------------------------------------ modules

final Map<String, (String, List<PageSpec>)> nativeSpecs = {
  // ---------------- employee
  'employee/myassets': ('My Assets', [
    PageSpec.list('Assigned to me', ListSpec(
      path: '/api/my-assets', icon: Icons.laptop_outlined, statusKey: 'status', empty: 'No devices are assigned to you.',
      title: (m) => _join(['${_s(m, 'make')} ${_s(m, 'model')}'.trim(), _s(m, 'device_type')]),
      subtitle: (m) => _join([_s(m, 'asset_tag'), _s(m, 'serial')]),
      fields: const [FieldSpec('Asset tag', 'asset_tag'), FieldSpec('Type', 'device_type'), FieldSpec('Make', 'make'), FieldSpec('Model', 'model'),
        FieldSpec('Serial', 'serial'), FieldSpec('Status', 'status', Kind.status), FieldSpec('Warranty ends', 'warranty_end', Kind.date)],
    )),
  ]),
  'employee/kitchen': ('Kitchen', [
    PageSpec.list('Today', ListSpec(
      path: '/api/kitchen/daily', icon: Icons.restaurant_outlined, empty: 'Nobody to mark today.',
      title: (m) => _s(m, 'name'),
      subtitle: (m) => _join([_s(m, 'department'), (m['ate'] == 1 || m['ate'] == true) ? 'Had lunch' : 'Not yet']),
      amount: (m) => (m['ate'] == 1 || m['ate'] == true) ? '✓' : '',
      fields: const [FieldSpec('Department', 'department'), FieldSpec('Employee no.', 'employee_number'), FieldSpec('Marked by', 'marked_by'), FieldSpec('Marked at', 'marked_at', Kind.dateTime)],
      actions: [
        ActionSpec(label: 'Mark had lunch', icon: Icons.check_circle_outline, primary: true, path: (_) => '/api/kitchen/mark',
            when: (m) => !(m['ate'] == 1 || m['ate'] == true), body: (m, root, _) => {'user_id': m['id'], 'date': root['date'], 'ate': true}),
        ActionSpec(label: 'Remove the mark', icon: Icons.undo_rounded, path: (_) => '/api/kitchen/mark',
            when: (m) => m['ate'] == 1 || m['ate'] == true, body: (m, root, _) => {'user_id': m['id'], 'date': root['date'], 'ate': false}),
      ],
    )),
    PageSpec.list('This month', ListSpec(
      path: '/api/kitchen/summary', itemsKey: 'rows', icon: Icons.calendar_month_outlined, empty: 'No meals this month.',
      title: (m) => _s(m, 'name'), subtitle: (m) => _s(m, 'department'), amount: (m) => '${m['total'] ?? 0} meals',
      fields: const [FieldSpec('Department', 'department'), FieldSpec('Employee no.', 'employee_number'), FieldSpec('Meals', 'total', Kind.number)],
    )),
  ]),
  'employee/fleet': ('Fleet', [
    PageSpec.list('Vehicles', _vehicleList),
    PageSpec.list('Driver issues', ListSpec(
      path: '/api/fleet/issues', icon: Icons.report_problem_outlined, statusKey: 'status', empty: 'No issues reported.',
      title: (m) => _s(m, 'title'), subtitle: (m) => _join([_s(m, 'registration'), _s(m, 'reporter'), _s(m, 'severity')]),
      fields: const [FieldSpec('Reference', 'reference'), FieldSpec('Vehicle', 'registration'), FieldSpec('Reported by', 'reporter'), FieldSpec('Category', 'category'),
        FieldSpec('Severity', 'severity'), FieldSpec('Safe to drive', 'drivable', Kind.yesNo), FieldSpec('Safety risk', 'safety_risk', Kind.yesNo),
        FieldSpec('Status', 'status', Kind.status), FieldSpec('Reported', 'created_at', Kind.dateTime)],
      actions: [
        for (final (st, icon, primary) in [('Under review', Icons.visibility_outlined, false), ('Scheduled', Icons.event_outlined, false), ('In repair', Icons.build_outlined, false), ('Resolved', Icons.check_rounded, true)])
          ActionSpec(label: st, icon: icon, primary: primary, path: (m) => '/api/fleet/issues/${m['id']}', note: NoteRule.optional,
              notePrompt: 'Message to the driver (optional)', when: (m) => m['status'] != st && !['Resolved', 'Closed', 'Rejected'].contains(m['status']),
              body: (_, _, n) => {'status': st, 'message': n}),
      ],
    )),
    PageSpec.list('Mileage review', ListSpec(
      path: '/api/fleet/mileage', icon: Icons.speed_outlined, statusKey: 'status', empty: 'No readings.',
      title: (m) => '${_s(m, 'registration')} · ${m['reading'] ?? ''} km', subtitle: (m) => _join([_s(m, 'driver'), niceDate(_s(m, 'recorded_on'))]),
      amount: (m) => m['increase'] == null ? '' : '+${m['increase']} km',
      fields: const [FieldSpec('Vehicle', 'vehicle'), FieldSpec('Driver', 'driver'), FieldSpec('Reading', 'reading', Kind.number), FieldSpec('Previous', 'previous', Kind.number),
        FieldSpec('Increase', 'increase', Kind.number), FieldSpec('Recorded on', 'recorded_on', Kind.date), FieldSpec('Flag', 'flag_reason'), FieldSpec('Note', 'note')],
      actions: [
        ActionSpec(label: 'Accept', icon: Icons.check_rounded, primary: true, path: (m) => '/api/fleet/mileage/${m['id']}', when: (m) => m['status'] == 'Flagged' || m['reviewed_at'] == null && m['status'] != 'Accepted',
            body: (_, _, n) => {'accept': true, 'note': n}),
        ActionSpec(label: 'Reject reading', icon: Icons.close_rounded, danger: true, note: NoteRule.required, path: (m) => '/api/fleet/mileage/${m['id']}',
            when: (m) => m['status'] != 'Rejected', body: (_, _, n) => {'accept': false, 'note': n}),
      ],
    )),
  ]),
  'employee/itassets': ('IT Assets', [
    PageSpec.list('Registry', ListSpec(
      path: '/api/it-assets', icon: Icons.devices_other_outlined, statusKey: 'status', empty: 'No devices registered.',
      title: (m) => _join(['${_s(m, 'make')} ${_s(m, 'model')}'.trim()]), subtitle: (m) => _join([_s(m, 'asset_tag'), _s(m, 'device_type'), _s(m, 'assigned_name')]),
      amount: (m) => m['cost'] == null ? '' : _money(m, 'cost'),
      fields: const [FieldSpec('Asset tag', 'asset_tag'), FieldSpec('Type', 'device_type'), FieldSpec('Serial', 'serial'), FieldSpec('Assigned to', 'assigned_name'),
        FieldSpec('Status', 'status', Kind.status), FieldSpec('Bought', 'purchase_date', Kind.date), FieldSpec('Cost', 'cost', Kind.money), FieldSpec('Warranty ends', 'warranty_end', Kind.date)],
    )),
    PageSpec.list('Managed phones', ListSpec(
      path: '/api/devices', icon: Icons.phone_android_outlined, statusKey: 'status', empty: 'No managed phones yet.',
      title: (m) => _join([_s(m, 'model'), _s(m, 'name')]), subtitle: (m) => _join([_s(m, 'user_name'), _s(m, 'last_seen_at')]),
      fields: const [FieldSpec('Model', 'model'), FieldSpec('User', 'user_name'), FieldSpec('Status', 'status', Kind.status), FieldSpec('Last seen', 'last_seen_at', Kind.dateTime)],
    )),
  ]),

  // ---------------- finance
  'finance/fdash': ('Finance', [
    PageSpec.stats('Overview', StatsSpec(path: '/api/finance/dashboard', cards: [
      ('Waiting for approval', 'cards.pending', Kind.number, Icons.hourglass_top_rounded), ('Open exceptions', 'cards.open_exceptions', Kind.number, Icons.warning_amber_rounded),
      ('Awaiting payment', 'awaiting_payment', Kind.money, Icons.payments_outlined), ('Spent this month', 'cards.spend_month', Kind.money, Icons.trending_up_rounded),
    ], bars: [('By department', 'by_department', Kind.money), ('Exceptions by type', 'exception_types', Kind.number), ('By month', 'over_time', Kind.money)])),
  ]),
  'finance/exceptions': ('Exceptions', [
    PageSpec.list('Claims', _expenses('/api/finance/exceptions', empty: 'No exceptions. Everything is within policy.')),
    PageSpec.list('Requests', ListSpec(
      path: '/api/finance/exceptions', itemsKey: 'requests', icon: Icons.description_outlined, statusKey: 'status', empty: 'No requests waiting.',
      title: (m) => _s(m, 'title'), subtitle: (m) => _join([_s(m, 'employee'), _s(m, 'reference'), _s(m, 'req_type')]), amount: (m) => _money(m, 'amount'),
      fields: const [FieldSpec('Reference', 'reference'), FieldSpec('Employee', 'employee'), FieldSpec('Type', 'req_type'), FieldSpec('Amount', 'amount', Kind.money), FieldSpec('Created', 'created_at', Kind.dateTime)],
      actions: [
        _decide('Approve', Icons.check_rounded, 'approve', (m) => '/api/finance/requests/${m['id']}/decision', _pending, primary: true, note: NoteRule.optional),
        _decide('Reject', Icons.close_rounded, 'reject', (m) => '/api/finance/requests/${m['id']}/decision', _pending, danger: true, note: NoteRule.required),
      ],
    )),
  ]),
  'finance/fexpenses': ('Expenses', [PageSpec.list('All claims', _expenses('/api/finance/expenses'))]),
  'finance/freceipts': ('Receipts', [
    PageSpec.list('Receipts', ListSpec(
      path: '/api/finance/receipts', icon: Icons.document_scanner_outlined, statusKey: 'expense_status', empty: 'No receipts yet.',
      title: (m) => _s(m, 'merchant').isEmpty ? (_s(m, 'read_shop').isEmpty ? _s(m, 'original_name') : _s(m, 'read_shop')) : _s(m, 'merchant'),
      subtitle: (m) => _join([_s(m, 'employee'), _s(m, 'expense'), niceDate(_s(m, 'created_at'))]),
      amount: (m) => (m['amount'] ?? m['read_total']) == null ? '' : money((m['amount'] ?? m['read_total']) as num, '${m['currency'] ?? m['read_currency'] ?? 'USD'}'),
      fields: const [FieldSpec('Employee', 'employee'), FieldSpec('Shop', 'merchant'), FieldSpec('Date', 'expense_date', Kind.date), FieldSpec('Category', 'category'),
        FieldSpec('Claim', 'expense'), FieldSpec('Claim status', 'expense_status', Kind.status), FieldSpec('Uploaded', 'created_at', Kind.dateTime), FieldSpec('File', 'original_name')],
    )),
  ]),
  'finance/payments': ('Payments', [
    PageSpec.list('Payments', ListSpec(
      path: '/api/finance/payments', icon: Icons.payments_outlined, statusKey: 'status', empty: 'No payments.',
      title: (m) => _s(m, 'payee'), subtitle: (m) => _join([_s(m, 'source_ref'), m['age_days'] == null ? null : '${m['age_days']} days']), amount: (m) => _money(m, 'amount'),
      fields: const [FieldSpec('Payee', 'payee'), FieldSpec('For', 'source_ref'), FieldSpec('Amount', 'amount', Kind.money), FieldSpec('Status', 'status', Kind.status),
        FieldSpec('Scheduled', 'created_at', Kind.dateTime), FieldSpec('Paid', 'paid_at', Kind.dateTime), FieldSpec('Payment reference', 'reference')],
      actions: [
        ActionSpec(label: 'Mark paid', icon: Icons.check_circle_outline, primary: true, note: NoteRule.optional, notePrompt: 'Payment reference (optional)',
            path: (m) => '/api/finance/payments/${m['id']}/pay', when: (m) => m['status'] != 'Paid', body: (_, _, n) => {'reference': n}),
      ],
    )),
  ]),
  'finance/fpetty': ('Petty Cash', [
    PageSpec.list('Requests', ListSpec(
      path: '/api/finance/petty-cash', icon: Icons.account_balance_wallet_outlined, statusKey: 'status', empty: 'No petty cash requests.',
      title: (m) => _s(m, 'title'), subtitle: (m) => _join([_s(m, 'employee'), _s(m, 'reference'), _s(m, 'department')]), amount: (m) => _money(m, 'amount'),
      fields: const [FieldSpec('Reference', 'reference'), FieldSpec('Employee', 'employee'), FieldSpec('Department', 'department'), FieldSpec('Approver', 'approver'),
        FieldSpec('Needed by', 'needed_by', Kind.date), FieldSpec('Amount', 'amount', Kind.money), FieldSpec('Created', 'created_at', Kind.dateTime)],
      actions: [
        _decide('Approve', Icons.check_rounded, 'approve', (m) => '/api/finance/requests/${m['id']}/decision', _pending, primary: true, note: NoteRule.optional),
        _decide('Reject', Icons.close_rounded, 'reject', (m) => '/api/finance/requests/${m['id']}/decision', _pending, danger: true, note: NoteRule.required),
      ],
    )),
  ]),
  'finance/finvoices': ('Garage Invoices', [
    PageSpec.list('Invoices', ListSpec(
      path: '/api/finance/garage-invoices', icon: Icons.request_quote_outlined, statusKey: 'invoice_status', empty: 'No garage invoices.',
      title: (m) => '${_s(m, 'job_number')} · ${_s(m, 'registration')}', subtitle: (m) => _join([_s(m, 'vehicle'), _s(m, 'job_type'), _s(m, 'description')]),
      amount: (m) => money((m['total'] as num?) ?? 0, 'USD'),
      fields: const [FieldSpec('Job', 'job_number'), FieldSpec('Vehicle', 'vehicle'), FieldSpec('Registration', 'registration'), FieldSpec('Type', 'job_type'),
        FieldSpec('Work', 'description'), FieldSpec('Parts', 'parts', Kind.money), FieldSpec('Labour', 'labour', Kind.money), FieldSpec('Total', 'total', Kind.money), FieldSpec('Completed', 'completed_at', Kind.dateTime)],
      actions: [
        _decide('Approve', Icons.check_rounded, 'approve', (m) => '/api/finance/garage-invoices/${m['id']}/decision', (m) => m['invoice_status'] == 'Submitted', primary: true),
        _decide('Dispute', Icons.gavel_outlined, 'dispute', (m) => '/api/finance/garage-invoices/${m['id']}/decision', (m) => m['invoice_status'] == 'Submitted', danger: true, note: NoteRule.required, prompt: 'What’s wrong with it?'),
      ],
    )),
  ]),
  'finance/focr': ('Receipt review', [
    PageSpec.list('Receipts', ListSpec(
      path: '/api/finance/receipts', icon: Icons.fact_check_outlined, statusKey: 'expense_status', empty: 'No receipts to review.',
      title: (m) => _s(m, 'merchant').isEmpty ? _s(m, 'original_name') : _s(m, 'merchant'), subtitle: (m) => _join([_s(m, 'employee'), _s(m, 'expense')]),
      fields: const [FieldSpec('Employee', 'employee'), FieldSpec('Claim', 'expense'), FieldSpec('Uploaded', 'created_at', Kind.dateTime)],
    )),
  ]),

  // ---------------- kitchen portal
  'kitchen/kdash': ('Kitchen', [
    PageSpec.stats('Overview', StatsSpec(path: '/api/kitchen/dashboard', cards: [
      ('Expected today', 'cards.expected_today', Kind.number, Icons.groups_outlined), ('Served today', 'cards.today', Kind.number, Icons.restaurant_outlined),
      ('This week', 'cards.week', Kind.number, Icons.date_range_outlined), ('Participation', 'cards.participation', Kind.number, Icons.percent_rounded),
    ], bars: [('By weekday', 'by_weekday', Kind.number), ('By department', 'by_department', Kind.number)])),
  ]),
  'kitchen/korders': ('Food orders', [
    PageSpec.list('Today', ListSpec(
      path: '/api/kitchen/orders', icon: Icons.ramen_dining_outlined, statusKey: 'status', empty: 'No orders today.',
      title: (m) => _s(m, 'for_name').isEmpty ? _s(m, 'guest_name') : _s(m, 'for_name'), subtitle: (m) => _join([_s(m, 'dish'), _s(m, 'department'), _s(m, 'note')]),
      fields: const [FieldSpec('For', 'for_name'), FieldSpec('Guest', 'guest_name'), FieldSpec('Dish', 'dish'), FieldSpec('Ordered by', 'ordered_by_name'), FieldSpec('Note', 'note'), FieldSpec('Served', 'served_at', Kind.dateTime)],
      actions: [
        ActionSpec(label: 'Mark served', icon: Icons.check_rounded, primary: true, path: (m) => '/api/kitchen/orders/${m['id']}/served',
            when: (m) => m['served_at'] == null && m['status'] != 'Cancelled', body: (_, _, _) => {}),
      ],
    )),
  ]),
  'kitchen/kdishes': ('Daily dishes', [
    PageSpec.list('Menu', ListSpec(
      path: '/api/kitchen/dishes', icon: Icons.menu_book_outlined, empty: 'No dishes on the menu.',
      title: (m) => _s(m, 'name'), subtitle: (m) => _join([niceDate(_s(m, 'dish_date')), _s(m, 'description')]),
      fields: const [FieldSpec('Dish', 'name'), FieldSpec('Date', 'dish_date', Kind.date), FieldSpec('Description', 'description')],
    )),
  ]),
  'kitchen/kstaff': ('Kitchen staff', [
    PageSpec.list('Roles', ListSpec(
      path: '/api/kitchen/staff', itemsKey: 'roles', icon: Icons.badge_outlined, empty: 'No roles.',
      title: (m) => _s(m, 'name'), subtitle: (m) => '${(m['members'] as List?)?.length ?? 0} people',
      fields: const [FieldSpec('Role', 'name'), FieldSpec('What they do', 'description')],
    )),
  ]),

  // ---------------- company admin
  'admin/adash': ('Company Admin', [
    PageSpec.stats('Overview', StatsSpec(path: '/api/admin/summary', cards: [
      ('People', 'cards.total', Kind.number, Icons.groups_outlined), ('Active', 'cards.active', Kind.number, Icons.verified_user_outlined),
      ('Invited', 'cards.invited', Kind.number, Icons.mark_email_unread_outlined), ('Suspended', 'cards.suspended', Kind.number, Icons.block_outlined),
    ], bars: [('By department', 'by_department', Kind.number), ('By role', 'by_role', Kind.number)])),
  ]),
  'admin/users': ('Users', [
    PageSpec.list('People', ListSpec(
      path: '/api/admin/users', icon: Icons.person_outline_rounded, statusKey: 'status', empty: 'No users.',
      title: (m) => _s(m, 'name'), subtitle: (m) => _join([_s(m, 'job_title'), _s(m, 'department')]),
      fields: const [FieldSpec('Email', 'email'), FieldSpec('Employee no.', 'employee_number'), FieldSpec('Department', 'department'), FieldSpec('Job title', 'job_title'),
        FieldSpec('Role', 'role'), FieldSpec('Groups', 'groups'), FieldSpec('Status', 'status', Kind.status), FieldSpec('Last active', 'last_active', Kind.dateTime)],
      actions: [
        ActionSpec(label: 'Suspend', icon: Icons.block_outlined, danger: true, path: (m) => '/api/admin/users/${m['id']}/status',
            when: (m) => m['status'] == 'active', body: (_, _, _) => {'status': 'suspended'}),
        ActionSpec(label: 'Restore access', icon: Icons.verified_user_outlined, primary: true, path: (m) => '/api/admin/users/${m['id']}/status',
            when: (m) => m['status'] == 'suspended', body: (_, _, _) => {'status': 'active'}),
      ],
    )),
  ]),
  'admin/departments': ('Departments', [
    PageSpec.list('Departments', ListSpec(
      path: '/api/admin/departments', icon: Icons.apartment_rounded, empty: 'No departments.',
      title: (m) => _s(m, 'name'), subtitle: (m) => _join([_s(m, 'code'), '${m['employees'] ?? 0} people', _s(m, 'head_name')]),
      fields: const [FieldSpec('Code', 'code'), FieldSpec('People', 'employees', Kind.number), FieldSpec('Head', 'head_name')],
    )),
  ]),
  'admin/groups': ('Roles and Groups', [
    PageSpec.list('Groups', ListSpec(
      path: '/api/admin/groups', icon: Icons.shield_outlined, empty: 'No groups.',
      title: (m) => _s(m, 'name'), subtitle: (m) => _join(['${m['members'] ?? 0} people', '${m['features'] ?? 0} features']),
      fields: const [FieldSpec('Group', 'name'), FieldSpec('What it’s for', 'description'), FieldSpec('People', 'members', Kind.number), FieldSpec('Features', 'features', Kind.number), FieldSpec('Guest group', 'is_guest', Kind.yesNo)],
    )),
  ]),

  // ---------------- garage
  'garage/jobs': ('Jobs', [
    PageSpec.list('Jobs', ListSpec(
      path: '/api/garage/jobs', icon: Icons.build_outlined, statusKey: 'status', empty: 'No jobs.',
      title: (m) => '${_s(m, 'job_number')} · ${_s(m, 'registration')}', subtitle: (m) => _join([_s(m, 'job_type'), _s(m, 'description'), m['due_at'] == null ? null : 'due ${niceDate(_s(m, 'due_at'))}']),
      amount: (m) => (m['total'] as num? ?? 0) == 0 ? '' : money(m['total'] as num, 'USD'),
      fields: const [FieldSpec('Job', 'job_number'), FieldSpec('Vehicle', 'vehicle'), FieldSpec('Type', 'job_type'), FieldSpec('Work', 'description'), FieldSpec('Technician', 'technician'),
        FieldSpec('Opened', 'opened_at', Kind.dateTime), FieldSpec('Due', 'due_at', Kind.date), FieldSpec('Parts', 'parts', Kind.money), FieldSpec('Labour', 'labour', Kind.money), FieldSpec('Invoice', 'invoice_status', Kind.status)],
      actions: [
        for (final (st, icon) in [('In progress', Icons.play_arrow_rounded), ('Waiting for parts', Icons.inventory_2_outlined)])
          ActionSpec(label: st, icon: icon, path: (m) => '/api/garage/jobs/${m['id']}', when: (m) => m['status'] != st && m['status'] != 'Completed',
              body: (_, _, _) => {'status': st}),
        // A service: the garage says when the next one is due (km), which drives "km left" everywhere.
        ActionSpec(label: 'Complete service', icon: Icons.check_rounded, primary: true, path: (m) => '/api/garage/jobs/${m['id']}', note: NoteRule.required,
            notePrompt: 'Next service due at (km), e.g. 155000', when: (m) => m['job_type'] == 'Service' && m['status'] != 'Completed',
            body: (_, _, n) => {'status': 'Completed', 'next_service_km': int.tryParse((n ?? '').replaceAll(RegExp(r'[^0-9]'), ''))}),
        ActionSpec(label: 'Completed', icon: Icons.check_rounded, primary: true, path: (m) => '/api/garage/jobs/${m['id']}', note: NoteRule.optional,
            notePrompt: 'Work done (optional)', when: (m) => m['job_type'] != 'Service' && m['status'] != 'Completed',
            body: (_, _, n) => {'status': 'Completed', 'work_summary': ?n}),
      ],
    )),
  ]),
  'garage/gvehicles': ('Vehicles', [PageSpec.list('Vehicles', _vehicleList)]),
  'garage/ginvoices': ('Invoices', [
    PageSpec.list('Invoices', ListSpec(
      path: '/api/garage/jobs', icon: Icons.request_quote_outlined, statusKey: 'invoice_status', empty: 'No invoices.',
      title: (m) => '${_s(m, 'job_number')} · ${_s(m, 'registration')}', subtitle: (m) => _join([_s(m, 'job_type'), _s(m, 'status')]),
      amount: (m) => money((m['total'] as num?) ?? 0, 'USD'),
      fields: const [FieldSpec('Job', 'job_number'), FieldSpec('Vehicle', 'vehicle'), FieldSpec('Parts', 'parts', Kind.money), FieldSpec('Labour', 'labour', Kind.money),
        FieldSpec('Total', 'total', Kind.money), FieldSpec('Invoice', 'invoice_status', Kind.status)],
    )),
  ]),
};
