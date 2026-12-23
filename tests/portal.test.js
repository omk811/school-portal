'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backend = require('../backend/Code.gs');
const participation = require('../participation/apps-script/Code.gs');

function loadConfig() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'config.js'), 'utf8');
  const sandbox = { window: {}, URL };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.MihbaraConfig;
}

test('backend safeText_ neutralizes spreadsheet formula injection', () => {
  assert.equal(backend.safeText_('=SUM(A1:A10)'), "'=SUM(A1:A10)");
  assert.equal(backend.safeText_('+1+1'), "'+1+1");
  assert.equal(backend.safeText_('-2*3'), "'-2*3");
  assert.equal(backend.safeText_('@IMPORTXML("https://x")'), "'@IMPORTXML(\"https://x\")");
  assert.equal(backend.safeText_('ملاحظة عادية للطلاب'), 'ملاحظة عادية للطلاب');
  assert.equal(backend.safeText_(null), '');
});

test('backend constantTimeEqual compares strings accurately', () => {
  assert.equal(backend.constantTimeEqual('secret123', 'secret123'), true);
  assert.equal(backend.constantTimeEqual('secret123', 'secret124'), false);
  assert.equal(backend.constantTimeEqual('short', 'longer'), false);
  assert.equal(backend.constantTimeEqual(123, '123'), false);
});

test('backend noticeVisible_ respects scheduled publish timestamps', () => {
  const past = Date.now() - 60000;
  const future = Date.now() + 600000;
  assert.equal(backend.noticeVisible_('نص عادي'), true);
  assert.equal(backend.noticeVisible_(`نص [[MIHBARA_META:publish=${past}]]`), true);
  assert.equal(backend.noticeVisible_(`نص [[MIHBARA_META:publish=${future}]]`), false);
});

test('backend validateNoticeCells_ rejects oversized cells', () => {
  assert.doesNotThrow(() => backend.validateNoticeCells_([1, 'homework', '5A', 'عنوان', 'تفاصيل', '01/12/2026', '']));
  assert.throws(() => backend.validateNoticeCells_([1, 'homework', '5A', 'عنوان', 'تفاصيل', '01/12/2026', 'x'.repeat(50001)]));
});

test('config safeImageUrl allows https and data:image and blocks unsafe protocols', () => {
  const cfg = loadConfig();
  assert.equal(cfg.safeImageUrl('https://example.com/pic.png'), 'https://example.com/pic.png');
  assert.equal(cfg.safeImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(cfg.safeImageUrl('javascript:alert(1)'), '');
  assert.equal(cfg.safeImageUrl('http://example.com/insecure.png'), '');
  assert.equal(cfg.safeImageUrl('data:text/html;base64,PHNjcmlwdD4='), '');
  assert.equal(cfg.safeImageUrl(''), '');
});

test('participation applyRecord records cycle edits, prevents duplicates, and supports undo', () => {
  let state = participation.emptyState();
  const slots = [1, 1, 1, null, null, null, null, null, null, null];
  const reqId = 'req-12345678901234567890';

  state = participation.applyRecord(state, {
    action: 'save',
    requestId: reqId,
    version: 0,
    record: {
      date: '2026-12-04',
      participation: null,
      cycleEdits: [{ index: 0, slots, manualComplete: false, result: null }]
    }
  });

  assert.equal(state.version, 1);
  assert.equal(participation.progress(state).current, 3);
  assert.equal(participation.progress(state).total, 3);

  // Idempotent duplicate requestId should return same state
  const dup = participation.applyRecord(state, {
    action: 'save',
    requestId: reqId,
    version: 0,
    record: {
      date: '2026-12-04',
      participation: null,
      cycleEdits: [{ index: 0, slots, manualComplete: false, result: null }]
    }
  });
  assert.strictEqual(dup, state);

  // Undo removes last participation record
  const undone = participation.applyRecord(state, {
    action: 'undo',
    requestId: 'req-undo-1234567890123456',
    version: 1
  });
  assert.equal(undone.version, 2);
  assert.equal(participation.progress(undone).total, 0);
});

test('private roster restricts classes and fields',()=>{
 const got=backend.rosterRows_([[],['1','طالب افتراضي','الخامس','1','٩١٢٣٤٥٦٧'],['2','خارج النطاق','الخامس','4','91234567'],['3','خارج النطاق','السادس','1','91234567'],['4','بدون رقم','الخامس','2','javascript:alert(1)']]);
 assert.equal(got.length,2);
 assert.deepEqual(Object.keys(got[0]).sort(),['name','phone','section']);
 assert.equal(got[0].phone,'+96891234567');
 assert.equal(got[1].phone,'');
});

test('public notice separates attachments from text payload', () => {
  const got = backend.publicNotice_({id: 7, type: 'homework', cls: '5B', title: 'واجب', det: 'نص', date: '2026-12-23', img: 'data:image/webp;base64,AAAA'});
  assert.equal(got.img, '');
  assert.equal(got.hasImg, true);
  assert.equal(backend.publicNotice_({id: 8, img: ''}).hasImg, false);
});

test('data hash is stable and changes with content', () => {
  assert.equal(backend.hashString_('المحبرة'), backend.hashString_('المحبرة'));
  assert.notEqual(backend.hashString_('المحبرة'), backend.hashString_('المحبرة!'));
});

test('notice meta marker round-trips term, times and live lesson', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'notice-meta.js'), 'utf8');
  const sandbox = {window: {}, Intl, Date, URL};
  vm.runInNewContext(code, sandbox);
  const meta = sandbox.window.MihbaraMeta;
  const marker = meta.marker({due: '2026-12-24', event: 'exam', term: '2026-sem1',
    start: '08:00', end: '10:00', live: 1766500000000,
    liveUrl: 'https://www.youtube.com/live/abc?si=x=y'});
  const read = meta.read('نص المنشور\n' + marker);
  assert.equal(read.term, '2026-sem1');
  assert.equal(read.start, '08:00');
  assert.equal(read.end, '10:00');
  assert.equal(read.live, 1766500000000);
  assert.equal(read.liveUrl, 'https://www.youtube.com/live/abc?si=x=y');
  assert.equal(meta.read('[[MIHBARA_META:liveUrl=javascript%3Aalert(1)]]').liveUrl, '');
});
