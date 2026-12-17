// One receipt as the server lists it (GET /api/receipts), with what the screens need to show.
import 'package:flutter/material.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/ui/theme.dart';

class Receipt {
  final Map<String, dynamic> j;
  Receipt(this.j);

  String get id => '${j['id']}';
  String get stage => '${j['stage'] ?? 'done'}'; // reading | review | done
  bool get reading => stage == 'reading';
  bool get toCheck => stage == 'review';
  bool get approved => j['approved'] == true;
  String? get approvedBy => j['approved_by'] as String?;
  bool get checkValues => j['check_values'] == true;
  /// Looks like a receipt that was already uploaded (Finance checks it).
  bool get duplicate => j['status'] == 'Flagged' || j['duplicate_of'] != null;
  /// "Uploaded by Tariro on behalf of Chipo", when someone added it for a colleague.
  String? get onBehalf => j['uploaded_by'] != null && j['uploaded_by'] != j['user_id'] ? 'Uploaded by ${j['uploaded_by_name'] ?? 'a colleague'} on behalf of ${j['owner_name'] ?? 'a colleague'}' : null;
  bool get isPdf => j['mime'] == 'application/pdf';
  String? get claimStatus => j['expense_status'] as String?;
  /// Someone else's receipt that I added for them.
  String? get forName => j['mine'] == false ? j['owner_name'] as String? : null;
  /// A colleague added this receipt of mine for me.
  String? get addedBy => j['mine'] != false && j['uploaded_by'] != null && j['uploaded_by'] != j['user_id'] ? j['uploaded_by_name'] as String? : null;

  String get shop => (j['merchant'] ?? j['read_shop'] ?? j['original_name'] ?? 'Receipt') as String;
  String? get date => (j['expense_date'] ?? j['read_date']) as String?;
  num? get total => (j['amount'] ?? j['read_total']) as num?;
  String get currency => (j['currency'] ?? j['read_currency'] ?? 'USD') as String;
  String get amountText => total == null ? '—' : '$currency ${total!.toStringAsFixed(2)}';
  int get percent => ((j['progress'] as Map?)?['percent'] as num?)?.toInt() ?? 0;
  String get step => ((j['progress'] as Map?)?['step'] ?? 'Reading') as String;
  List<String> get reasons => [for (final r in (j['reasons'] as List?) ?? const []) '$r'];
  List<String> get changes => [
        for (final c in (j['changes'] as List?) ?? const [])
          '${c['field']}: the receipt reads ${c['read']}, saved as ${c['saved']}${c['by'] != null ? ', by ${c['by']}' : ''}.${c['on_receipt'] == false ? ' ${c['saved']} isn’t printed on the receipt.' : ''}'
      ];
  DateTime get created => DateTime.tryParse('${j['created_at']}') ?? DateTime.now();

  /// The picture: the scanner's crop, else the cleaned-up copy, else the original.
  String get thumbPath => j['has_crop'] == true && j['ocr_id'] != null
      ? '/api/ocr/receipts/${j['ocr_id']}/crop'
      : '/api/receipts/$id/file${j['has_enhanced'] == true ? '?version=enhanced' : ''}';
  String filePath({bool original = false}) => '/api/receipts/$id/file${!original && j['has_enhanced'] == true ? '?version=enhanced' : ''}';

  String get approvedText => approvedBy == null ? 'Approved automatically' : 'Approved by $approvedBy';

  /// The one status that matters most, as a coloured label.
  StatusChip chip(BuildContext c) {
    if (approved) return StatusChip(approvedText, color: Tone.success(c), icon: Icons.lock_rounded);
    if (reading) return StatusChip('$step · $percent%', color: Tone.info(c), icon: Icons.document_scanner_outlined);
    if (toCheck) {
      return reasons.isNotEmpty
          ? StatusChip('Needs checking', color: Tone.warning(c), icon: Icons.error_outline_rounded)
          : StatusChip('Ready to confirm', color: Tone.info(c), icon: Icons.auto_awesome_outlined);
    }
    return switch (claimStatus) {
      'Pending approval' || 'Submitted' => StatusChip('Waiting for Finance', color: Tone.warning(c), icon: Icons.schedule_rounded),
      'Rejected' => StatusChip('Rejected', color: Tone.error(c), icon: Icons.close_rounded),
      'Cancelled' => StatusChip('Withdrawn', color: Theme.of(c).colorScheme.outline),
      'Draft' || null => StatusChip('Checked, not sent', color: Tone.info(c), icon: Icons.check_rounded),
      _ => StatusChip(claimStatus!, color: Tone.info(c)),
    };
  }
}

/// Server images need the session's sign-in.
Map<String, String> get authHeaders => {
      'X-Vantora-Client': 'mobile',
      if (Session.i.token != null) 'Authorization': 'Bearer ${Session.i.token}',
    };

Widget serverImage(String path, {BoxFit fit = BoxFit.cover, int? cacheWidth}) => Image.network(
      '${Session.i.server}$path',
      headers: authHeaders,
      fit: fit,
      cacheWidth: cacheWidth,
      errorBuilder: (c, _, _) => Center(child: Icon(Icons.image_not_supported_outlined, color: Theme.of(c).colorScheme.outline)),
      loadingBuilder: (c, child, p) => p == null ? child : const Center(child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))),
    );

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

String niceDate(String? iso) {
  final d = DateTime.tryParse(iso ?? '');
  if (d == null) return '';
  return '${d.day} ${months[d.month - 1].substring(0, 3)} ${d.year}';
}
