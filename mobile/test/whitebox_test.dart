// White-box tests: the phone app's own logic, branch by branch (no server, no device).
// Each group names the code it covers. Tests marked "FIXED" check a problem from the white-box
// review report (17 Dec 2026) stays fixed.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/offline/offline_store.dart';
import 'package:vantora/features/receipts/receipt_model.dart';

Receipt rc(Map<String, dynamic> j) => Receipt({'id': 'r1', 'user_id': 'u1', ...j});

OutboxItem item(String k) => OutboxItem(key: k, method: 'POST', path: '/api/receipts', body: const {}, label: 'x', created: DateTime(2026));

/// The clipboard pattern used by the sign-in screen (signin_screen.dart _fromClipboard).
final clip = RegExp(r'\b([A-HJKMNP-Z2-9]{5})-?([A-HJKMNP-Z2-9]{5})\b');
/// The server's code alphabet (backend/src/routes/account/mobile.rs ALPHABET).
const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Session.cleanServer (api.dart)', () {
    test('adds http for local network addresses', () {
      expect(Session.cleanServer('192.168.1.80:8080'), 'http://192.168.1.80:8080');
      expect(Session.cleanServer('10.0.0.5'), 'http://10.0.0.5');
      expect(Session.cleanServer('localhost:8080'), 'http://localhost:8080');
    });
    test('adds https for anything else', () => expect(Session.cleanServer('co.vantora.app'), 'https://co.vantora.app'));
    test('trims spaces and trailing slashes', () => expect(Session.cleanServer('  http://x.y:1/// '), 'http://x.y:1'));
    test('keeps an empty input empty', () => expect(Session.cleanServer('   '), ''));
    test('FIXED: 172.16–31.x private addresses get http; 172.32 does not', () {
      expect(Session.cleanServer('172.16.0.10:8080'), 'http://172.16.0.10:8080');
      expect(Session.cleanServer('172.31.255.1'), 'http://172.31.255.1');
      expect(Session.cleanServer('172.32.0.1'), 'https://172.32.0.1');
    });
    test('FIXED: "HTTP://" in capitals is understood', () {
      expect(Session.cleanServer('HTTP://192.168.1.80:8080'), 'http://192.168.1.80:8080');
      expect(Session.cleanServer('Https://co.vantora.app/'), 'https://co.vantora.app');
    });
  });

  group('Api.labelFor (api.dart)', () {
    test('names waiting changes', () {
      expect(Api.labelFor('/api/expenses/1/withdraw'), 'Withdraw claim');
      expect(Api.labelFor('/api/expenses/1/submit'), 'Submit claim');
      expect(Api.labelFor('/api/notifications/read-all'), 'Mark notifications read');
    });
    test('FIXED: receipts waiting to send say what they are', () {
      expect(Api.labelFor('/api/receipts'), 'Receipt photo');
      expect(Api.labelFor('/api/receipts/1/review'), 'Receipt details');
      expect(Api.labelFor('/api/receipts/1', 'DELETE'), 'Delete receipt');
    });
  });

  group('Receipt (receipt_model.dart)', () {
    test('stage defaults to done', () => expect(rc({}).stage, 'done'));
    test('approved / reading / toCheck', () {
      expect(rc({'approved': true}).approved, isTrue);
      expect(rc({'stage': 'reading'}).reading, isTrue);
      expect(rc({'stage': 'review'}).toCheck, isTrue);
    });
    test('duplicate from status Flagged or duplicate_of', () {
      expect(rc({'status': 'Flagged'}).duplicate, isTrue);
      expect(rc({'duplicate_of': 'r0'}).duplicate, isTrue);
      expect(rc({'status': 'Linked'}).duplicate, isFalse);
    });
    test('onBehalf only when someone else uploaded it', () {
      expect(rc({'uploaded_by': 'u1'}).onBehalf, isNull);
      expect(rc({'uploaded_by': 'u2', 'uploaded_by_name': 'Tariro', 'owner_name': 'Chipo'}).onBehalf, 'Uploaded by Tariro on behalf of Chipo');
    });
    test('forName for a colleague\'s receipt I added; addedBy for mine added by a colleague', () {
      expect(rc({'mine': false, 'owner_name': 'Chipo'}).forName, 'Chipo');
      expect(rc({'uploaded_by': 'u2', 'uploaded_by_name': 'Tariro'}).addedBy, 'Tariro');
      expect(rc({'mine': false, 'uploaded_by': 'u2', 'uploaded_by_name': 'Tariro'}).addedBy, isNull);
    });
    test('shop/total fall back to what was read', () {
      final r = rc({'read_shop': 'Spar', 'read_total': 12.5, 'read_currency': 'ZWG'});
      expect(r.shop, 'Spar');
      expect(r.amountText, 'ZWG 12.50');
    });
    test('approvedText never names a Finance person who did not approve', () {
      expect(rc({'approved': true}).approvedText, 'Approved automatically');
      expect(rc({'approved': true, 'approved_by': 'Herbert'}).approvedText, 'Approved by Herbert');
    });
    test('pictures: crop, then clean copy, then original', () {
      expect(rc({'has_crop': true, 'ocr_id': 'o1'}).thumbPath, '/api/ocr/receipts/o1/crop');
      expect(rc({'has_enhanced': true}).thumbPath, '/api/receipts/r1/file?version=enhanced');
      expect(rc({}).filePath(), '/api/receipts/r1/file');
      expect(rc({'has_enhanced': true}).filePath(original: true), '/api/receipts/r1/file');
    });
    test('changes are described', () {
      final r = rc({'changes': [{'field': 'Total', 'read': '10', 'saved': '12', 'by': 'Ann', 'on_receipt': false}]});
      expect(r.changes.single, 'Total: the receipt reads 10, saved as 12, by Ann. 12 isn’t printed on the receipt.');
    });
    test('FIXED: a missing or bad upload time sorts as oldest, not as "now"', () {
      expect(rc({'created_at': 'garbage'}).created.isBefore(DateTime(2001)), isTrue);
    });
    test('FIXED: unexpected values don\'t crash', () {
      expect(rc({'amount': '12.50'}).total, 12.5);
      expect(rc({'amount': 'abc'}).amountText, '—');
      final odd = rc({'merchant': 5, 'currency': 1, 'progress': 'x', 'reasons': 'x', 'changes': [1, 'x'], 'expense_status': 3});
      expect(() => [odd.shop, odd.currency, odd.percent, odd.step, odd.reasons, odd.changes, odd.claimStatus], returnsNormally);
    });
    test('FIXED: grouped by the date on the receipt, else the upload date', () {
      expect(rc({'expense_date': '2026-10-03', 'created_at': '2026-12-01T10:00:00Z'}).day, DateTime(2026, 10, 3));
      expect(rc({'read_date': '2026-09-09'}).day, DateTime(2026, 9, 9));
      expect(rc({'created_at': '2026-12-01T10:00:00Z'}).day.month, 12);
    });
    test('FIXED: tabs — Waiting is only what Finance has; rejected, withdrawn and unsent need me', () {
      for (final s in ['Submitted', 'Pending approval']) { expect((rc({'expense_status': s}).waiting, rc({'expense_status': s}).needsMe), (true, false), reason: s); }
      for (final s in ['Rejected', 'Cancelled', 'Draft', null]) { expect((rc({'expense_status': s}).waiting, rc({'expense_status': s}).needsMe), (false, true), reason: '$s'); }
      expect(rc({'stage': 'review'}).needsMe, isTrue);
      expect((rc({'approved': true}).waiting, rc({'approved': true}).needsMe), (false, false));
    });
  });

  group('Receipt.chip labels (receipt_model.dart)', () {
    testWidgets('each claim status maps to a label', (t) async {
      final cases = <Map<String, dynamic>, String>{
        {'approved': true}: 'Approved automatically',
        {'stage': 'reading', 'progress': {'percent': 40, 'step': 'Reading'}}: 'Reading · 40%',
        {'stage': 'review', 'reasons': ['Total missing']}: 'Needs checking',
        {'stage': 'review'}: 'Ready to confirm',
        {'expense_status': 'Pending approval'}: 'Waiting for Finance',
        {'expense_status': 'Rejected'}: 'Rejected',
        {'expense_status': 'Cancelled'}: 'Withdrawn',
        {'expense_status': 'Draft'}: 'Checked, not sent',
        {}: 'Checked, not sent',
      };
      for (final e in cases.entries) {
        String? got;
        await t.pumpWidget(MaterialApp(home: Builder(builder: (c) { got = rc(e.key).chip(c).text; return const SizedBox(); })));
        expect(got, e.value, reason: '${e.key}');
      }
    });
  });

  group('niceDate (receipt_model.dart)', () {
    test('formats ISO dates', () => expect(niceDate('2026-11-02'), '2 Nov 2026'));
    test('empty for null or bad input', () { expect(niceDate(null), ''); expect(niceDate('x'), ''); });
  });

  group('Sign-in code from the clipboard (signin_screen.dart)', () {
    test('finds a code with or without the dash, in any case', () {
      expect(clip.firstMatch('ABCDE-FGHJK')?.group(0), 'ABCDE-FGHJK');
      expect(clip.firstMatch('code: abcdefghjk'.toUpperCase())?.group(1), 'ABCDE');
    });
    test('every server alphabet letter is accepted', () {
      for (final ch in alphabet.split('')) { expect(clip.hasMatch('${ch * 5}-${ch * 5}'), isTrue, reason: ch); }
    });
    test('FIXED: letters the server never uses (I, L, O) are not taken for a code', () {
      for (final ch in 'ILO01'.split('')) { expect(clip.hasMatch('${ch * 5}-${ch * 5}'), isFalse, reason: ch); }
      expect(clip.hasMatch('THANK-SMALL'), isFalse);
      expect(clip.hasMatch('walks-parks'.toUpperCase()), isFalse);
    });
  });

  group('Outbox (offline_store.dart)', () {
    test('FIXED: a refused change can be tried again, or discarded', () async {
      final o = Outbox.i;
      await o.clear();
      await o.add(item('r'));
      await o.add(item('s'));
      var refuse = true;
      o.sender = (it) async { if (refuse) throw ApiError(422, 'Not allowed'); return {}; };
      expect(await o.flush(), 0);
      expect(o.failed, 2);
      refuse = false;
      expect(await o.retry(o.items.first), 1);
      expect(o.items.map((x) => x.key), ['s']);
      await o.discard(o.items.single);
      expect(o.items, isEmpty);
      o.sender = null;
    });
    test('with a sender: sends in order, stops at the first offline, keeps refused ones with the reason', () async {
      final o = Outbox.i;
      await o.clear();
      for (final k in ['a', 'b', 'c', 'd']) { await o.add(item(k)); }
      final tried = <String>[];
      o.sender = (it) async {
        tried.add(it.key);
        if (it.key == 'b') throw ApiError(422, 'Not allowed');
        if (it.key == 'c') throw OfflineError();
        return {};
      };
      expect(await o.flush(), 1);
      expect(tried, ['a', 'b', 'c']);
      expect(o.items.map((x) => x.key), ['b', 'c', 'd']);
      expect(o.items.first.error, 'Not allowed');
      expect(o.waiting, 2);
      expect(o.failed, 1);
      o.sender = null;
      await o.clear();
    });
    test('round-trips through JSON', () {
      final j = item('k').toJson();
      final back = OutboxItem.fromJson(j);
      expect(back.key, 'k');
      expect(back.path, '/api/receipts');
    });
    test('keys are unique', () {
      final keys = {for (var i = 0; i < 2000; i++) Outbox.newKey()};
      expect(keys.length, 2000);
    });
  });
}
