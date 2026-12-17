// White-box tests: the phone app's own logic, branch by branch (no server, no device).
// Each group names the code it covers. Tests marked "FINDING" document current behaviour that
// the review report flags as a problem: they pass today and should change when it's fixed.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:vantora/core/api/api.dart';
import 'package:vantora/core/offline/offline_store.dart';
import 'package:vantora/features/receipts/receipt_model.dart';

Receipt rc(Map<String, dynamic> j) => Receipt({'id': 'r1', 'user_id': 'u1', ...j});

OutboxItem item(String k) => OutboxItem(key: k, method: 'POST', path: '/api/receipts', body: const {}, label: 'x', created: DateTime(2026));

/// The clipboard pattern used by the sign-in screen (signin_screen.dart _fromClipboard).
final clip = RegExp(r'\b([A-HJ-NP-Z2-9]{5})-?([A-HJ-NP-Z2-9]{5})\b');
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
    test('FINDING: 172.16–31.x private addresses get https (a LAN server there would not answer)', () {
      expect(Session.cleanServer('172.16.0.10:8080'), 'https://172.16.0.10:8080');
    });
    test('FINDING: "HTTP://" in capitals is treated as no scheme', () {
      expect(Session.cleanServer('HTTP://192.168.1.80:8080'), 'https://HTTP://192.168.1.80:8080');
    });
  });

  group('Api.labelFor (api.dart)', () {
    test('names waiting changes', () {
      expect(Api.labelFor('/api/expenses/1/withdraw'), 'Withdraw claim');
      expect(Api.labelFor('/api/expenses/1/submit'), 'Submit claim');
      expect(Api.labelFor('/api/notifications/read-all'), 'Mark notifications read');
    });
    test('FINDING: a receipt photo waiting to send is labelled only "Change"', () {
      expect(Api.labelFor('/api/receipts'), 'Change');
      expect(Api.labelFor('/api/receipts/1/review'), 'Change');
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
    test('FINDING: created falls back to "now" when the date is missing or bad', () {
      final before = DateTime.now();
      expect(rc({'created_at': 'garbage'}).created.isBefore(before), isFalse);
    });
    test('FINDING: a non-numeric total crashes (cast error) instead of showing "—"', () {
      expect(() => rc({'amount': '12.50'}).total, throwsA(isA<TypeError>()));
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
    test('FINDING: accepts L, which the server never uses (ordinary text can be taken for a code)', () {
      expect(alphabet.contains('L'), isFalse);
      expect(clip.hasMatch('THANK-SMALL'), isTrue);
      expect(clip.hasMatch('walks-parks'.toUpperCase()), isTrue);
    });
  });

  group('Outbox (offline_store.dart)', () {
    test('FINDING: nothing sets Outbox.sender, so flush() never sends anything', () async {
      final o = Outbox.i;
      expect(o.sender, isNull);
      await o.add(item('k1'));
      expect(o.waiting, 1);
      expect(await o.flush(), 0);
      expect(o.waiting, 1, reason: 'the receipt stays waiting forever');
      await o.clear();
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
