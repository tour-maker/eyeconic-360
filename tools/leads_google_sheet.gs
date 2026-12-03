/**
 * Free lead store: a Google Sheet. Only our server (with the secret) can write or read.
 *  1. Make a Google Sheet. Extensions > Apps Script. Paste this file.
 *  2. Project settings > Script properties: add SECRET = a long random password.
 *  3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Copy the /exec URL.
 *  4. In Vercel > Settings > Environment variables: LEADS_WEBHOOK_URL = that URL, LEADS_SECRET = the same password. Redeploy.
 */
var HEAD = ['id', 'createdAt', 'updatedAt', 'name', 'phone', 'email', 'consent', 'room', 'choices'];
function sheet_() {
  var s = SpreadsheetApp.getActive().getSheetByName('Leads') || SpreadsheetApp.getActive().insertSheet('Leads');
  if (s.getLastRow() === 0) s.appendRow(HEAD);
  return s;
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
// a cell that starts like a formula is stored as plain text
function safe_(v) { v = String(v == null ? '' : v); return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
function doGet() { return out_({ ok: false }); }
function doPost(e) {
  var b;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false }); }
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || b.secret !== secret) return out_({ ok: false });
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var s = sheet_(), rows = s.getDataRange().getValues();
    if (b.op === 'list') {
      return out_({ ok: true, leads: rows.slice(1).map(function (r) {
        return { id: r[0], createdAt: String(r[1]), updatedAt: String(r[2]), name: String(r[3]), phone: String(r[4]), email: String(r[5]), consent: true, room: String(r[7]), choices: String(r[8] || '').split('\n').filter(String) };
      }) });
    }
    if (b.op === 'save') {
      var l = b.lead, row = HEAD.map(function (k) { return safe_(k === 'choices' ? (l.choices || []).join('\n') : l[k]); });
      for (var i = 1; i < rows.length; i++) if (rows[i][0] === l.id) {
        if (String(rows[i][2]) <= l.updatedAt) s.getRange(i + 1, 1, 1, HEAD.length).setNumberFormat('@').setValues([row]);
        return out_({ ok: true });
      }
      s.getRange(s.getLastRow() + 1, 1, 1, HEAD.length).setNumberFormat('@').setValues([row]);
      return out_({ ok: true });
    }
    return out_({ ok: false });
  } finally { lock.releaseLock(); }
}
