/*
 * المحبرة — واجهة بيانات عامة ولوحة معلم محمية.
 * شغّل setupSecurity() من محرر Apps Script مرة واحدة قبل نشر هذا الإصدار.
 */
const REACTIONS = ['like', 'love', 'thanks', 'applause', 'star'];
const BANNER_MARKER = '[[MIHBARA_FEATURED_BANNER]]';
const TICKER_ONLY_MARKER = '[[MIHBARA_TICKER_ONLY]]';
const REACTION_PREFIX = '[[MIHBARA_REACTIONS:';
const PUBLIC_CACHE_KEY = 'MIHBARA_PUBLIC_DATA_V2';
const PUBLIC_CACHE_TTL_SEC = 60;
const PUBLIC_CACHE_CHUNK = 85000;
const STAT_KINDS = ['view', 'attachment', 'link'];
const AUTH_MAX_FAILS = 5;
const AUTH_LOCK_SEC = 600;
const HASH_ITERATIONS = 500;

function safeText_(value) {
  const s = String(value == null ? '' : value);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function getScriptCache_() {
  try {
    return typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null;
  } catch (e) {
    return null;
  }
}

function invalidatePublicCache_() {
  const cache = getScriptCache_();
  if (!cache) return;
  try {
    const count = Number(cache.get(PUBLIC_CACHE_KEY + ':n') || '0');
    const keys = [PUBLIC_CACHE_KEY, PUBLIC_CACHE_KEY + ':n'];
    for (let i = 0; i < count; i++) keys.push(PUBLIC_CACHE_KEY + ':' + i);
    cache.removeAll(keys);
  } catch (e) {}
}

function checkRateLimit_(bucket, maxRequests, windowSec) {
  const cache = getScriptCache_();
  if (!cache) return true;
  const key = 'RL_' + bucket;
  try {
    const current = Number(cache.get(key) || '0');
    if (current >= maxRequests) return false;
    cache.put(key, String(current + 1), windowSec);
    return true;
  } catch (e) {
    return true;
  }
}

function doGet(e) { return handleRequest(e, false); }
function doPost(e) { return handleRequest(e, true); }

function handleRequest(e, isPost) {
  const p = (e && e.parameter) || {};
  const action = String(p.action || '');
  try {
    if (!action) return json({ status: 'error', message: 'No action specified' });
    if (action === 'loadData' && !isPost) return json(loadPublicData(p));
    if (action === 'noticeImage' && !isPost) return json(noticeImage_(p.id));
    if (isPost && action === 'countView') {
      const statLock = LockService.getScriptLock();
      statLock.waitLock(10000);
      try { return json(countView_(p)); }
      finally { statLock.releaseLock(); }
    }
    if (action === 'authLogin' && isPost) return json(authLogin(String(p.password || '')));
    if (isPost && (action === 'addComment' || action === 'reactNotice')) {
      const publicLock = LockService.getScriptLock();
      publicLock.waitLock(10000);
      try { return json(action === 'addComment' ? addComment(p) : reactNotice(p)); }
      finally { publicLock.releaseLock(); }
    }

    const adminActions = ['teacherLoadData', 'saveNotices', 'saveQueries', 'updateQuery',
      'deleteNotice', 'deleteQuery', 'changePassword', 'saveNoticeItem', 'teacherStudents'];
    if (!isPost || adminActions.indexOf(action) < 0) {
      return json({ status: 'error', message: 'Invalid action' });
    }
    if (!verifyToken(String(p.token || ''))) {
      return json({ status: 'error', code: 'AUTH_REQUIRED', message: 'Authentication required' });
    }

    if (action === 'teacherStudents') return json(teacherStudents_());

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      switch (action) {
        case 'teacherLoadData': return json(loadTeacherData());
        case 'saveNotices': return json(saveNotices(p.data));
        case 'saveNoticeItem': return json(saveNoticeItem_(p.data));
        case 'saveQueries': return json(saveQueries(p.data));
        case 'updateQuery': return json(updateQuery(p.id, p.status, p.reply));
        case 'deleteNotice': return json(deleteNotice(p.id));
        case 'deleteQuery': return json(deleteQuery(p.id));
        case 'changePassword': return json(changePassword(p.newPassword));
      }
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    console.error('Mihbara request failed',action);
    return json({ status: 'error', message: 'تعذر إتمام العملية. تحقق من الاتصال أو حاول تحديث البيانات.' });
  }
  return json({ status: 'error', message: 'Invalid action' });
}

function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function hashString_(text) {
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = ((h1 * 33) ^ c) >>> 0;
    h2 = ((h2 * 31) + c) >>> 0;
  }
  return h1.toString(36) + '-' + h2.toString(36) + '-' + text.length.toString(36);
}

function cachePutChunked_(cache, key, encoded) {
  const chunks = Math.ceil(encoded.length / PUBLIC_CACHE_CHUNK);
  const entries = {};
  entries[key + ':n'] = String(chunks);
  for (let i = 0; i < chunks; i++) {
    entries[key + ':' + i] = encoded.slice(i * PUBLIC_CACHE_CHUNK, (i + 1) * PUBLIC_CACHE_CHUNK);
  }
  cache.putAll(entries, PUBLIC_CACHE_TTL_SEC);
}

function cacheGetChunked_(cache, key) {
  const count = Number(cache.get(key + ':n') || '0');
  if (!count) return cache.get(key);
  const keys = [];
  for (let i = 0; i < count; i++) keys.push(key + ':' + i);
  const parts = cache.getAll(keys);
  let joined = '';
  for (let i = 0; i < count; i++) {
    if (parts[key + ':' + i] == null) return null;
    joined += parts[key + ':' + i];
  }
  return joined;
}

function publicNotice_(n) {
  // المرفقات منفصلة: لا تُرسل الصورة مع البيانات النصية، بل تُجلب عند الطلب.
  return { id: n.id, type: n.type, cls: n.cls, title: n.title, det: n.det,
    date: n.date, img: '', hasImg: Boolean(String(n.img || '').trim()) };
}

function loadPublicData(params) {
  const p = params || {};
  const limit = Math.min(200, Math.max(0, parseInt(p.limit, 10) || 0));
  const before = Number(p.before) || 0;
  const cache = getScriptCache_();
  if (cache && !limit) {
    try {
      const cached = cacheGetChunked_(cache, PUBLIC_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (p.hash && parsed.hash === String(p.hash)) return { status: 'success', unchanged: true, hash: parsed.hash };
        return parsed;
      }
    } catch (e) {}
  }
  const all = readSheets();
  const visible = all.notices.filter(function(n) { return noticeVisible_(n.det); });
  const total = visible.length;
  const allIds = new Set(visible.map(function(n) { return String(n.id); }));
  const allComments = all.queries.filter(function(q) {
    const match = String(q.student || '').match(/^@post:(\d+)$/);
    return match && allIds.has(match[1]) && String(q.status || '') !== 'pending';
  });
  // البصمة على البيانات الكاملة دائمًا، حتى مع الدفعات.
  const hash = hashString_(JSON.stringify({ notices: visible.map(publicNotice_), queries: allComments }));
  let notices = visible;
  if (limit) {
    notices = notices.slice().sort(function(a, b) { return Number(b.id) - Number(a.id); });
    if (before) notices = notices.filter(function(n) { return Number(n.id) < before; });
    notices = notices.slice(0, limit);
  }
  const visibleIds = new Set(notices.map(function(n) { return String(n.id); }));
  const comments = allComments.filter(function(q) {
    return visibleIds.has(String(q.student).match(/^@post:(\d+)$/)[1]);
  });
  const data = { notices: notices.map(publicNotice_), queries: comments };
  if (!limit && p.hash && String(p.hash) === hash) return { status: 'success', unchanged: true, hash: hash };
  const response = { status: 'success', hash: hash, total: total, data: data };
  if (cache && !limit) {
    try { cachePutChunked_(cache, PUBLIC_CACHE_KEY, JSON.stringify(response)); } catch (e) {}
  }
  return response;
}

function noticeImage_(id) {
  const wanted = String(id || '');
  if (!/^\d+$/.test(wanted)) return { status: 'error', message: 'Invalid id' };
  const all = readSheets();
  const notice = all.notices.find(function(n) { return String(n.id) === wanted; });
  if (!notice || !noticeVisible_(notice.det)) return { status: 'error', message: 'Not found' };
  return { status: 'success', id: notice.id, img: String(notice.img || '') };
}

function statsSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('stats');
  if (!sheet) {
    sheet = ss.insertSheet('stats');
    sheet.appendRow(['noticeId', 'views', 'attachments', 'links']);
  }
  return sheet;
}

function readStats_() {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('stats');
    if (!sheet) return {};
    const rows = sheet.getDataRange().getValues(), stats = {};
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][0] === '' || rows[i][0] == null) continue;
      stats[String(rows[i][0])] = {
        views: Number(rows[i][1]) || 0,
        attachments: Number(rows[i][2]) || 0,
        links: Number(rows[i][3]) || 0
      };
    }
    return stats;
  } catch (e) { return {}; }
}

function countView_(p) {
  const id = String(p.noticeId || ''), kind = String(p.kind || 'view');
  if (!/^\d+$/.test(id) || STAT_KINDS.indexOf(kind) < 0) return { status: 'error', message: 'Invalid stat' };
  if (!checkRateLimit_('stat', 900, 60)) return { status: 'success', counted: false };
  const all = readSheets();
  const notice = all.notices.find(function(n) { return String(n.id) === id; });
  if (!notice || !noticeVisible_(notice.det)) return { status: 'error', message: 'Not found' };
  const sheet = statsSheet_();
  const rows = sheet.getDataRange().getValues();
  const column = kind === 'view' ? 2 : kind === 'attachment' ? 3 : 4;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === id) {
      sheet.getRange(i + 1, column).setValue((Number(rows[i][column - 1]) || 0) + 1);
      return { status: 'success', counted: true };
    }
  }
  const row = [Number(id), 0, 0, 0];
  row[column - 1] = 1;
  sheet.appendRow(row);
  return { status: 'success', counted: true };
}

function loadTeacherData() {
  const all = readSheets();
  return { status: 'success', data: {
    notices: all.notices, queries: all.queries, nId: all.nId, qId: all.qId,
    noticeFeatures: 3, stats: readStats_()
  }};
}

function readSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const noticesSheet = ss.getSheetByName('notices');
  const queriesSheet = ss.getSheetByName('queries');
  const settingsSheet = ss.getSheetByName('settings');
  if (!noticesSheet || !queriesSheet || !settingsSheet) throw new Error('Required sheet is missing');

  const nd = noticesSheet.getDataRange().getValues();
  const notices = [];
  for (let i = 1; i < nd.length; i++) {
    if (nd[i][0] !== '' && nd[i][0] != null) notices.push({
      id: nd[i][0], type: nd[i][1], cls: nd[i][2], title: nd[i][3],
      det: nd[i][4], date: nd[i][5], img: nd[i][6] || ''
    });
  }
  const qd = queriesSheet.getDataRange().getValues();
  const queries = [];
  for (let i = 1; i < qd.length; i++) {
    if (qd[i][0] !== '' && qd[i][0] != null) queries.push({
      id: qd[i][0], name: qd[i][1], student: qd[i][2], cls: qd[i][3],
      msg: qd[i][4], date: qd[i][5], status: qd[i][6], reply: qd[i][7]
    });
  }
  const sd = settingsSheet.getDataRange().getValues();
  const settings = {};
  for (let i = 1; i < sd.length; i++) if (sd[i][0]) settings[String(sd[i][0])] = sd[i][1];
  return { notices: notices, queries: queries,
    nId: parseInt(settings.nId, 10) || 100, qId: parseInt(settings.qId, 10) || 100 };
}

function authLogin(password) {
  const cache = getScriptCache_();
  if (cache) {
    const lockUntil = Number(cache.get('AUTH_LOCK_UNTIL') || '0');
    if (lockUntil > Date.now()) {
      return {
        status: 'error',
        code: 'TOO_MANY_ATTEMPTS',
        message: 'تم تعليق تسجيل الدخول مؤقتاً بسبب محاولات متكررة. حاول بعد 10 دقائق.'
      };
    }
  }
  const props = PropertiesService.getScriptProperties();
  const hash = props.getProperty('ADMIN_PASSWORD_HASH');
  const salt = props.getProperty('ADMIN_PASSWORD_SALT');
  if (!hash || !salt || !props.getProperty('TOKEN_SIGNING_SECRET')) {
    return { status: 'error', code: 'SETUP_REQUIRED', message: 'Run setupSecurity() in Apps Script first.' };
  }
  if (!verifyPasswordHash_(password, salt, hash)) {
    if (cache) {
      const fails = Number(cache.get('AUTH_FAIL_COUNT') || '0') + 1;
      cache.put('AUTH_FAIL_COUNT', String(fails), AUTH_LOCK_SEC);
      if (fails >= AUTH_MAX_FAILS) {
        cache.put('AUTH_LOCK_UNTIL', String(Date.now() + AUTH_LOCK_SEC * 1000), AUTH_LOCK_SEC);
      }
    }
    return { status: 'error', code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' };
  }
  if (cache) {
    try { cache.removeAll(['AUTH_FAIL_COUNT', 'AUTH_LOCK_UNTIL']); } catch (e) {}
  }
  const version = Number(props.getProperty('AUTH_VERSION') || '1');
  const payload = b64url(JSON.stringify({
    role: 'teacher', exp: Date.now() + 6 * 60 * 60 * 1000,
    ver: version, nonce: Utilities.getUuid()
  }));
  const signature = b64url(Utilities.computeHmacSha256Signature(
    payload, props.getProperty('TOKEN_SIGNING_SECRET')));
  return { status: 'success', token: payload + '.' + signature, expiresIn: 21600 };
}

function verifyToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('TOKEN_SIGNING_SECRET');
    if (!secret) return false;
    const expected = b64url(Utilities.computeHmacSha256Signature(parts[0], secret));
    if (!constantTimeEqual(expected, parts[1])) return false;
    const payload = JSON.parse(Utilities.newBlob(
      Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
    return payload.role === 'teacher' &&
      Number(payload.exp) > Date.now() &&
      Number(payload.ver) === Number(props.getProperty('AUTH_VERSION') || '1');
  } catch (error) { return false; }
}

function hashPassword(password, salt) {
  const pepper = PropertiesService.getScriptProperties().getProperty('PASSWORD_PEPPER');
  return b64url(Utilities.computeHmacSha256Signature(salt + '|' + password, pepper));
}

function hashPasswordV2_(password, salt) {
  const pepper = PropertiesService.getScriptProperties().getProperty('PASSWORD_PEPPER');
  let digest = b64url(Utilities.computeHmacSha256Signature(salt + '|' + password, pepper));
  for (let i = 1; i < HASH_ITERATIONS; i++) {
    digest = b64url(Utilities.computeHmacSha256Signature(digest + '|' + salt, pepper));
  }
  return 'v2:' + HASH_ITERATIONS + ':' + digest;
}

function verifyPasswordHash_(password, salt, storedHash) {
  const expected = String(storedHash || '');
  if (expected.indexOf('v2:') === 0) {
    const parts = expected.split(':');
    const rounds = Number(parts[1]);
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5000 || !parts[2]) return false;
    const pepper = PropertiesService.getScriptProperties().getProperty('PASSWORD_PEPPER');
    let digest = b64url(Utilities.computeHmacSha256Signature(salt + '|' + password, pepper));
    for (let i = 1; i < rounds; i++) {
      digest = b64url(Utilities.computeHmacSha256Signature(digest + '|' + salt, pepper));
    }
    return constantTimeEqual('v2:' + rounds + ':' + digest, expected);
  }
  return constantTimeEqual(hashPassword(password, salt), expected);
}

function b64url(value) {
  const bytes = typeof value === 'string'
    ? Utilities.newBlob(value).getBytes()
    : value;
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, '');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* Run once from the Apps Script editor. The temporary password is written only
 * to the private execution log; copy it, then change it from the teacher panel. */
function setupSecurity() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('ADMIN_PASSWORD_HASH')) {
    Logger.log('Security is already initialized.');
    return;
  }
  const temporaryPassword = Utilities.getUuid().replace(/-/g, '') +
    Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  const salt = Utilities.getUuid() + Utilities.getUuid();
  const pepper = Utilities.getUuid() + Utilities.getUuid();
  props.setProperties({
    TOKEN_SIGNING_SECRET: Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid(),
    PASSWORD_PEPPER: pepper,
    ADMIN_PASSWORD_SALT: salt,
    AUTH_VERSION: '1'
  });
  props.setProperty('ADMIN_PASSWORD_HASH', hashPasswordV2_(temporaryPassword, salt));
  removeLegacyPassword_();
  Logger.log('Temporary teacher password (copy privately): ' + temporaryPassword);
}

function removeLegacyPassword_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('settings');
  if (!sheet) return;
  const rows = sheet.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0]).toLowerCase() === 'password') sheet.deleteRow(i + 1);
  }
}

function changePassword(newPassword) {
  const password = String(newPassword || '');
  if (password.length < 12 || password.length > 200) {
    return { status: 'error', message: 'Use a password between 12 and 200 characters.' };
  }
  const props = PropertiesService.getScriptProperties();
  const salt = Utilities.getUuid() + Utilities.getUuid();
  props.setProperties({
    ADMIN_PASSWORD_SALT: salt,
    ADMIN_PASSWORD_HASH: hashPasswordV2_(password, salt),
    AUTH_VERSION: String(Number(props.getProperty('AUTH_VERSION') || '1') + 1)
  });
  return { status: 'success', message: 'Password changed. Sign in again.' };
}

function validateNoticeCells_(record) {
  record.forEach(function(value,index) {
    if (String(value == null ? '' : value).length > 50000) {
      throw Error(index === 6 ? 'الصورة تتجاوز حد التخزين. أعد إرفاقها بعد الضغط.' : 'أحد حقول الملاحظة يتجاوز حد التخزين.');
    }
  });
}
function saveNotices(noticesJson) {
  const notices = JSON.parse(noticesJson || '[]');
  if (!Array.isArray(notices) || notices.length > 500) throw new Error('Invalid notices list');
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('notices');
  if (!sheet) throw new Error('Notices sheet is missing');
  const last = sheet.getLastRow();
  const rows = notices.map(function(n) {
    return [n.id, n.type, n.cls, safeText_(n.title || ''), safeText_(n.det || ''), n.date || '', n.img || ''];
  });
  // Validate the complete batch before changing any existing notice.
  rows.forEach(validateNoticeCells_);
  if (rows.length) {
    const needed = rows.length + 1;
    const capacity = sheet.getMaxRows();
    if (needed > capacity) sheet.insertRowsAfter(capacity, needed - capacity);
    sheet.getRange(2, 1, rows.length, 7).setValues(rows);
  }
  // Clear obsolete records only after the new batch has succeeded.
  if (last > rows.length + 1) sheet.getRange(rows.length + 2, 1, last - rows.length - 1, 7).clearContent();
  const maxId = notices.length ? Math.max.apply(null, notices.map(function(n) {
    return Number(n.id) || 0;
  })) : 100;
  updateSetting('nId', maxId + 1);
  invalidatePublicCache_();
  return { status: 'success' };
}

function saveQueries(queriesJson) {
  const queries = JSON.parse(queriesJson || '[]');
  if (!Array.isArray(queries) || queries.length > 3000) throw new Error('Invalid queries list');
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('queries');
  if (!sheet) throw new Error('Queries sheet is missing');
  const last = sheet.getLastRow();
  if (queries.length) {
    const rows = queries.map(function(q) {
      const student = /^@post:\d+$/.test(String(q.student || '')) ? String(q.student) : safeText_(q.student || '');
      return [q.id, safeText_(q.name || ''), student, q.cls, safeText_(q.msg || ''), q.date, q.status || 'new', safeText_(q.reply || '')];
    });
    rows.forEach(function(row){if(row.some(function(cell){return String(cell==null?'':cell).length>50000;}))throw Error('Query cell exceeds limit');});
    const capacity=sheet.getMaxRows();if(rows.length+1>capacity)sheet.insertRowsAfter(capacity,rows.length+1-capacity);
    sheet.getRange(2, 1, rows.length, 8).setValues(rows);
  }
  if(last>queries.length+1)sheet.getRange(queries.length+2,1,last-queries.length-1,8).clearContent();
  const maxId = queries.length ? Math.max.apply(null, queries.map(function(q) {
    return Number(q.id) || 0;
  })) : 100;
  updateSetting('qId', maxId + 1);
  invalidatePublicCache_();
  return { status: 'success' };
}

function addComment(p) {
  if (!checkRateLimit_('COMMENT', 20, 60)) {
    return { status: 'error', code: 'RATE_LIMITED', message: 'يرجى الانتظار قليلاً قبل إرسال تعليق جديد.' };
  }
  const name = String(p.name || '').trim();
  const cls = String(p.cls || '');
  const msg = String(p.msg || '').trim();
  const noticeId = String(p.noticeId || '');
  if (name.length < 2 || name.length > 80 || msg.length < 1 || msg.length > 500 ||
      ['5A', '5B', '5C'].indexOf(cls) < 0 || !/^\d+$/.test(noticeId)) {
    return { status: 'error', message: 'Invalid comment' };
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const noticeRows = ss.getSheetByName('notices').getDataRange().getValues();
  if (!noticeRows.slice(1).some(function(row) { return String(row[0]) === noticeId && noticeVisible_(row[4]) && (row[2]==='all'||row[2]===cls) && !/\[\[MIHBARA_META:[^\]]*\bdue=\d{4}-\d{2}-\d{2}/.test(String(row[4]||'')); })) {
    return { status: 'error', message: 'Notice not found' };
  }
  const sheet = ss.getSheetByName('queries');
  const id = nextId_('qId', sheet);
  const date = Utilities.formatDate(new Date(), 'Asia/Muscat', 'dd/MM/yyyy HH:mm');
  const q = { id: id, name: name, student: '@post:' + noticeId, cls: cls,
    msg: msg, date: date, status: 'pending', reply: '' }; // إشراف قبل النشر: لا يظهر للزوار حتى يعتمده المعلم
  sheet.appendRow([q.id, safeText_(q.name), q.student, q.cls, safeText_(q.msg), q.date, q.status, q.reply]);
  invalidatePublicCache_();
  return { status: 'success', comment: q };
}

function reactNotice(p) {
  if (!checkRateLimit_('REACT', 60, 60)) {
    return { status: 'error', code: 'RATE_LIMITED', message: 'يرجى المحاولة بعد لحظات.' };
  }
  const noticeId = String(p.noticeId || '');
  const reaction = String(p.reaction || '');
  const previous = String(p.previous || '');
  if (!/^\d+$/.test(noticeId) || REACTIONS.indexOf(reaction) < 0 ||
      (previous && REACTIONS.indexOf(previous) < 0)) return { status: 'error', message: 'Invalid reaction' };

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('notices');
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) !== noticeId) continue;
    if (!noticeVisible_(rows[i][4])) return { status: 'error', message: 'Notice not found' };
    const det = String(rows[i][4] || '');
    const oldMarker = det.match(/\[\[MIHBARA_REACTIONS:([^\]]*)\]\]/);
    const counts = {};
    if (oldMarker) oldMarker[1].split(';').forEach(function(part) {
      const bits = part.split('=');
      if (REACTIONS.indexOf(bits[0]) >= 0) counts[bits[0]] = Math.max(0, Number(bits[1]) || 0);
    });
    if (previous) counts[previous] = Math.max(0, (counts[previous] || 0) - 1);
    if (previous !== reaction) counts[reaction] = (counts[reaction] || 0) + 1;
    const markerData = REACTIONS.map(function(key) {
      return (counts[key] || 0) > 0 ? key + '=' + Math.floor(counts[key]) : '';
    }).filter(Boolean).join(';');
    const marker = markerData ? REACTION_PREFIX + markerData + ']]' : '';
    const details = det.replace(/\[\[MIHBARA_REACTIONS:[^\]]*\]\]/g, '').trim();
    sheet.getRange(i + 1, 5).setValue(safeText_([details, marker].filter(Boolean).join('\n')));
    invalidatePublicCache_();
    return { status: 'success' };
  }
  return { status: 'error', message: 'Notice not found' };
}

function updateQuery(id, status, reply) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('queries');
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === String(id)) {
    sheet.getRange(i + 1, 7).setValue(status);
    sheet.getRange(i + 1, 8).setValue(safeText_(reply || ''));
    invalidatePublicCache_();
    return { status: 'success' };
  }
  return { status: 'error', message: 'Query not found' };
}

function deleteNotice(id) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('notices');
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === String(id)) {
    sheet.deleteRow(i + 1);
    invalidatePublicCache_();
    return { status: 'success' };
  }
  return { status: 'error', message: 'Notice not found' };
}

function deleteQuery(id) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('queries');
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === String(id)) {
    sheet.deleteRow(i + 1);
    invalidatePublicCache_();
    return { status: 'success' };
  }
  return { status: 'error', message: 'Query not found' };
}

function nextId_(key, sheet) {
  const settings = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('settings');
  const data = settings.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === key) {
    const id = Math.max(Number(data[i][1]) || 100, sheet.getLastRow() + 100);
    settings.getRange(i + 1, 2).setValue(id + 1);
    return id;
  }
  const id = sheet.getLastRow() + 100;
  settings.appendRow([key, id + 1]);
  return id;
}

function updateSetting(key, value) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('settings');
  if (!sheet) throw new Error('Settings sheet is missing');
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === key) {
    sheet.getRange(i + 1, 2).setValue(value);
    return;
  }
  sheet.appendRow([key, value]);
}

function initializeSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('notices')) {
    const sheet = ss.insertSheet('notices');
    sheet.appendRow(['id', 'type', 'cls', 'title', 'det', 'date', 'img']);
  }
  if (!ss.getSheetByName('queries')) {
    const sheet = ss.insertSheet('queries');
    sheet.appendRow(['id', 'name', 'student', 'cls', 'msg', 'date', 'status', 'reply']);
  }
  if (!ss.getSheetByName('settings')) {
    const sheet = ss.insertSheet('settings');
    sheet.appendRow(['key', 'value']);
    sheet.appendRow(['nId', '100']);
    sheet.appendRow(['qId', '100']);
  }
}
/* نشر مجدول على الخادم؛ لا تُعاد المنشورات المؤجلة في الواجهة العامة. */
function noticeVisible_(det) {
  const text = String(det || '');
  const matches = Array.from(text.matchAll(/\[\[MIHBARA_META:([^\]]*)\]\]/g));
  const last = matches.length ? matches[matches.length-1][1] : '';
  const value=last.match(/(?:^|;)publish=(\d+)(?:;|$)/);
  return !value || Number(value[1]) <= Date.now();
}
function saveNoticeItem_(raw) {
  const n=JSON.parse(raw||'{}');
  const title=String(n.title||'').trim(), type=String(n.type||''), cls=String(n.cls||'');
  if (!title || title.length>500 || ['homework','activity','alert','announcement'].indexOf(type)<0 ||
      ['all','5A','5B','5C'].indexOf(cls)<0) throw Error('Invalid notice');
  const sheet=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('notices');
  const rows=sheet.getDataRange().getValues();
  const requested=String(n.id||'');
  const index=requested?rows.findIndex(function(row,i){return i>0&&String(row[0])===requested;}):-1;
  if(requested&&index<1) throw Error('Notice not found');
  if(!requested&&rows.length>=501)throw Error('Maximum notices reached');
  const id=requested?rows[index][0]:Math.max(100,readSheets().nId,...rows.slice(1).map(function(r){return Number(r[0])||0;}))+1;
  const old=index>0?String(rows[index][4]||''):'';
  const preserved=[BANNER_MARKER,TICKER_ONLY_MARKER].filter(function(m){return old.indexOf(m)>=0;});
  const rx=old.match(/\[\[MIHBARA_REACTIONS:[^\]]*\]\]/);
  if(rx)preserved.push(rx[0]);
  let det=String(n.det||'').split(BANNER_MARKER).join('').split(TICKER_ONLY_MARKER).join('')
    .replace(/\[\[MIHBARA_REACTIONS:[^\]]*\]\]/g,'').trim();
  det=[det,...preserved].filter(Boolean).join('\n');
  const date=index>0?rows[index][5]:Utilities.formatDate(new Date(),'Asia/Muscat','dd/MM/yyyy HH:mm');
  const image=String(n.img||'');
  // Plain text titles/details, including text that begins with spreadsheet formula syntax.
  const record=[id,type,cls,safeText_(title),safeText_(det),date,image];
  validateNoticeCells_(record); // قبل إدراج أي صف أو تعديل سجل قائم
  if(index>0)sheet.getRange(index+1,1,1,7).setValues([record]);
  else {
    sheet.insertRowBefore(2);
    sheet.getRange(2,1,1,7).setValues([record]);
    updateSetting('nId',Number(id)+1);
  }
  invalidatePublicCache_();
  return {status:'success',id:id};
}


function rosterPhone_(value) {
 const p=String(value||'').trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[\s()-]/g,'');
 if (/^[0-9]{8}$/.test(p)) return '+968'+p;
 if (/^968[0-9]{8}$/.test(p)) return '+'+p;
 if (/^00968[0-9]{8}$/.test(p)) return '+'+p.slice(2);
 if (/^\+[1-9][0-9]{6,14}$/.test(p)) return p;
 return '';
}
function rosterRows_(rows) {
 return rows.slice(1).filter(r=>String(r[0]||'').trim()&&String(r[1]||'').trim()&&String(r[2]||'').trim()==='الخامس'&&['1','2','3'].includes(String(r[3]||'').trim()))
 .map(r=>({name:String(r[1]).trim(),section:String(r[3]).trim(),phone:rosterPhone_(r[4])}))
 .sort((a,b)=>a.section.localeCompare(b.section)||a.name.localeCompare(b.name,'ar'));
}
function teacherStudents_() {
 const id=String(PropertiesService.getScriptProperties().getProperty('SAAD_STUDENTS_SPREADSHEET_ID')||'').trim();
 if(!id)return {status:'error',code:'ROSTER_SETUP_REQUIRED',message:'يلزم ربط جدول الطلبة في إعدادات الخادم.'};
 try {
 const sheet=SpreadsheetApp.openById(id).getSheetByName('الطلاب');
 if(!sheet||sheet.getLastColumn()<5||sheet.getLastRow()<1)throw Error('Invalid roster');
 return {status:'success',students:rosterRows_(sheet.getRange(1,1,sheet.getLastRow(),5).getDisplayValues()),updatedAt:new Date().toISOString()};
 }catch(e){return {status:'error',code:'ROSTER_UNAVAILABLE',message:'تعذر قراءة سجل الطلبة. تحقق من صلاحيات الخادم.'};}
}

if (typeof module !== 'undefined') {
  module.exports = {
    safeText_: safeText_,
    constantTimeEqual: constantTimeEqual,
    noticeVisible_: noticeVisible_,
    validateNoticeCells_: validateNoticeCells_,
    rosterRows_: rosterRows_,
    rosterPhone_: rosterPhone_,
    checkRateLimit_: checkRateLimit_,
    hashString_: hashString_,
    publicNotice_: publicNotice_
  };
}
