// منظومة كنترول الدراسات العليا V2.1
// الدخول بحساب Google، المزامنة مع Cloud Firestore، تعدد الكنترولات، والصلاحيات لكل كنترول.
// يعتمد على الجسر window.__ctl الذي يعرّفه index.html للوصول إلى rows و settings ودوال العرض.
import { firebaseConfig } from './firebase-config.js';

const SDK = window.FIREBASE_SDK_BASE || 'https://www.gstatic.com/firebasejs/10.12.2/';

const ROLES = {
  admin: 'مدير النظام',
  gradstaff: 'موظف دراسات عليا',
  control: 'عضو كنترول',
  reviewer: 'مراجع'
};
const MEMBER_ROLES = ['gradstaff', 'control', 'reviewer'];
// يجب أن تطابق قواعد firestore.rules؛ القواعد هي خط الحماية الفعلي.
const PERMS = {
  admin:     { addRows: true, editRows: true, deleteRows: true, import: true, scores: true, settings: true, users: true },
  gradstaff: { addRows: true, editRows: true, deleteRows: true, import: true, scores: false, settings: true, users: false },
  control:   { addRows: false, editRows: false, deleteRows: false, import: false, scores: true, settings: false, users: false },
  reviewer:  { addRows: false, editRows: false, deleteRows: false, import: false, scores: false, settings: false, users: false },
  none:      { addRows: false, editRows: false, deleteRows: false, import: false, scores: false, settings: false, users: false }
};
const FIELDS = ['id', 'name', 'dept', 'course', 'score'];
const SETTING_KEYS = ['institute', 'degree', 'semester', 'year', 'members', 'head', 'vice', 'dean', 'order'];
const BATCH_LIMIT = 400;
const AUDIT_DETAIL_LIMIT = 25;
const LAST_CONTROL_KEY = 'control-last-cid';

const C = window.__ctl;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let fb, auth, db;
let me = null;                  // { email, name }
let isAdmin = false;
let memberships = {};           // { cid: role } للمستخدم غير المدير
let controls = [];              // [{ id, name }] الكنترولات المتاحة للمستخدم
let cid = null;                 // الكنترول الحالي
let role = null;                // الصلاحية داخل الكنترول الحالي
let perms = PERMS.none;
let base = new Map(), baseSettings = {};
let userUnsub = [], controlsUnsub = [], dataUnsub = [], adminUnsub = [];
let ordSeq = 0, settingsTimer = null, pending = 0, lastError = '';
let controlsKey = '';

// ---------- شاشة الدخول ----------
function gate(state, text = '') {
  document.body.dataset.auth = state;
  $('gateMsg').textContent = text;
}

function configured() {
  const c = firebaseConfig || {};
  return c.apiKey && c.projectId && c.appId && !/YOUR_/.test(c.apiKey + c.projectId + c.appId);
}

async function init() {
  if (!C) return gate('error', 'تعذر تهيئة التطبيق: ملف index.html غير متوافق مع cloud.js.');
  if (!configured()) return gate('error', 'لم يتم ضبط الاتصال بقاعدة البيانات بعد. ضع إعدادات مشروع Firebase في ملف firebase-config.js.');
  try {
    const [app, a, f] = await Promise.all([
      import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')
    ]);
    fb = { ...a, ...f };
    const instance = app.initializeApp(firebaseConfig);
    auth = a.getAuth(instance);
    auth.languageCode = 'ar';
    db = f.getFirestore(instance);
  } catch (e) {
    console.error(e);
    return gate('error', 'تعذر تحميل خدمات Google. تحقق من الاتصال بالإنترنت ثم أعد تحميل الصفحة.');
  }
  fb.getRedirectResult(auth).catch(showAuthError);
  fb.onAuthStateChanged(auth, onUser);
}

async function signIn() {
  const provider = new fb.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  gate('signin', 'جارٍ فتح نافذة Google…');
  try {
    await fb.signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') return fb.signInWithRedirect(auth, provider);
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return gate('signin');
    showAuthError(e);
  }
}

function showAuthError(e) {
  if (!e) return;
  console.error(e);
  const known = {
    'auth/unauthorized-domain': 'هذا النطاق غير مضاف في Firebase > Authentication > Settings > Authorized domains.',
    'auth/network-request-failed': 'تعذر الاتصال بالإنترنت.',
    'auth/operation-not-allowed': 'الدخول بحساب Google غير مفعّل في مشروع Firebase.',
    'auth/web-storage-unsupported': 'المتصفح يمنع التخزين اللازم لتسجيل الدخول. استخدم Chrome أو Safari مباشرة.'
  };
  gate('signin', 'تعذر تسجيل الدخول: ' + (known[e.code] || e.code || e.message));
}

function stop(list) { while (list.length) { try { list.pop()(); } catch (e) { /* ignore */ } } }

function resetLocal() {
  base = new Map(); baseSettings = {};
  C.rows = [];
  C.settings = { ...C.defaults };
  C.setFields(); C.render();
}

function stopAll() { stop(userUnsub); stop(controlsUnsub); stop(dataUnsub); stop(adminUnsub); }

function onUser(u) {
  stopAll();
  me = null; isAdmin = false; memberships = {}; controls = []; cid = null; role = null; perms = PERMS.none; controlsKey = '';
  resetLocal();
  applyRoleUI();
  if (!u) return gate('signin');
  const email = String(u.email || '').toLowerCase();
  if (!email || !u.emailVerified) return gate('denied', 'لا يمكن استخدام هذا الحساب لأن بريده غير موثق لدى Google.');
  me = { email, name: u.displayName || email };
  gate('loading', 'جارٍ التحقق من صلاحيات ' + email + ' …');
  userUnsub.push(fb.onSnapshot(fb.doc(db, 'users', email), onProfile,
    err => gate('denied', 'تعذر قراءة صلاحيات الحساب (' + (err.code || err.message) + ').')));
}

function denied(text) {
  stop(controlsUnsub); stop(dataUnsub); stop(adminUnsub);
  isAdmin = false; memberships = {}; controls = []; cid = null; role = null; perms = PERMS.none; controlsKey = '';
  resetLocal(); applyRoleUI();
  gate('denied', text);
}

function onProfile(snap) {
  const d = snap.exists() ? snap.data() : null;
  if (!d || d.active === false) {
    return denied('الحساب ' + me.email + ' غير مصرح له بالدخول إلى المنظومة. اطلب من مدير النظام إضافته وتحديد الكنترول وصلاحيته.');
  }
  if (d.name) me.name = d.name;
  const admin = d.role === 'admin';
  const map = {};
  if (!admin && d.controls && typeof d.controls === 'object') {
    for (const [k, v] of Object.entries(d.controls)) if (MEMBER_ROLES.includes(v)) map[k] = v;
  }
  if (!admin && !Object.keys(map).length) {
    return denied('الحساب ' + me.email + ' غير مُعيَّن في أي كنترول بعد. اطلب من مدير النظام إضافتك إلى الكنترول وتحديد صلاحيتك.');
  }
  const adminChanged = admin !== isAdmin;
  isAdmin = admin; memberships = map;
  const key = admin ? '*' : Object.keys(map).sort().join(',');
  if (key !== controlsKey || adminChanged) { controlsKey = key; listenControls(); }
  if (adminChanged) listenAdmin();
  gate('ready');
  if (cid) setRoleFor(cid); else applyRoleUI();
}

// ---------- الكنترولات ----------
function listenControls() {
  stop(controlsUnsub);
  if (isAdmin) {
    controlsUnsub.push(fb.onSnapshot(fb.collection(db, 'controls'), snap => {
      const list = [];
      snap.forEach(d => list.push({ id: d.id, name: String(d.data().name || d.id) }));
      setControls(list);
    }, syncError));
  } else {
    const found = new Map();
    const ids = Object.keys(memberships);
    for (const id of ids) {
      controlsUnsub.push(fb.onSnapshot(fb.doc(db, 'controls', id), d => {
        if (d.exists()) found.set(id, { id, name: String(d.data().name || id) }); else found.delete(id);
        setControls([...found.values()]);
      }, () => { found.delete(id); setControls([...found.values()]); }));
    }
  }
}

function setControls(list) {
  controls = list.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const sel = $('controlSelect');
  sel.innerHTML = controls.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')
    || '<option value="">لا يوجد كنترول</option>';
  drawControlsAdmin();
  drawUsersTable();
  if (cid && controls.some(c => c.id === cid)) { sel.value = cid; updateControlTitle(); return; }
  let saved = '';
  try { saved = localStorage.getItem(LAST_CONTROL_KEY) || ''; } catch (e) { /* ignore */ }
  const next = controls.find(c => c.id === saved) || controls[0];
  selectControl(next ? next.id : null);
}

function selectControl(id) {
  if (pending && cid && id !== cid) C.msg('تنبيه: قد لا تكون آخر تعديلات الكنترول السابق قد حُفظت بعد.');
  stop(dataUnsub);
  clearTimeout(settingsTimer);
  cid = id || null;
  resetLocal();
  if (cid) { try { localStorage.setItem(LAST_CONTROL_KEY, cid); } catch (e) { /* ignore */ } }
  $('controlSelect').value = cid || '';
  setRoleFor(cid);
  if (cid) startData();
  else {
    setStatus('');
    if (isAdmin) C.msg('لا يوجد أي كنترول بعد. أنشئ كنترولًا من تبويب «المستخدمون والكنترولات».');
  }
  updateControlTitle();
}

function setRoleFor(id) {
  role = !id ? (isAdmin ? 'admin' : null) : isAdmin ? 'admin' : (memberships[id] || null);
  perms = id && role ? PERMS[role] : PERMS.none;
  if (id && !role) { // أُزيل المستخدم من هذا الكنترول
    const next = controls.find(c => memberships[c.id]);
    if (next) return selectControl(next.id);
  }
  applyRoleUI();
}

function updateControlTitle() {
  const c = controls.find(x => x.id === cid);
  $('auditTitle').textContent = 'سجل التعديلات' + (c ? ' — ' + c.name : '');
  document.title = (c ? c.name + ' | ' : '') + 'كنترول الدراسات العليا';
}

function ctlPath(...p) { return ['controls', cid, ...p]; }

// ---------- المزامنة ----------
function startData() {
  stop(dataUnsub);
  base = new Map();
  setStatus('loading');
  const at = cid;
  const guard = fn => snap => { if (at === cid) fn(snap); };
  dataUnsub.push(fb.onSnapshot(fb.collection(db, ...ctlPath('rows')), guard(applyRows), syncError));
  dataUnsub.push(fb.onSnapshot(fb.doc(db, ...ctlPath('meta', 'settings')), guard(applySettings), syncError));
  if (isAdmin) {
    dataUnsub.push(fb.onSnapshot(fb.query(fb.collection(db, ...ctlPath('audit')), fb.orderBy('at', 'desc'), fb.limit(200)), guard(drawAudit), syncError));
  }
}

function listenAdmin() {
  stop(adminUnsub);
  if (isAdmin) adminUnsub.push(fb.onSnapshot(fb.collection(db, 'users'), drawUsers, syncError));
}

function syncError(err) {
  console.error(err);
  lastError = err.code === 'permission-denied' ? 'لا تملك صلاحية القراءة.' : (err.code || err.message);
  setStatus('error');
}

function rowsFromBase() {
  return [...base.values()].sort((a, b) => a._ord - b._ord || (a._id < b._id ? -1 : 1))
    .map(b => { const r = { _id: b._id }; for (const k of FIELDS) r[k] = b[k]; return r; });
}

function applyRows(snap) {
  base = new Map();
  snap.forEach(d => {
    const x = d.data(), b = { _id: d.id, _ord: Number(x.ord) || 0 };
    for (const k of FIELDS) b[k] = String(x[k] ?? '');
    base.set(d.id, b);
    if (b._ord > ordSeq) ordSeq = b._ord;
  });
  const ae = document.activeElement;
  const focus = ae && ae.dataset && ae.dataset.score !== undefined
    ? { id: C.rows[+ae.dataset.score]?._id, value: ae.value, s: ae.selectionStart, e: ae.selectionEnd }
    : null;
  C.rows = rowsFromBase();
  C.render();
  if (focus && focus.id) {
    const i = C.rows.findIndex(r => r._id === focus.id);
    const el = i >= 0 && $('gradeRows').querySelector('[data-score="' + i + '"]');
    if (el) { el.value = focus.value; el.focus(); try { el.setSelectionRange(focus.s, focus.e); } catch (e) { /* ignore */ } }
  }
  if (!pending) setStatus(snap.metadata.hasPendingWrites ? 'saving' : 'saved');
}

function applySettings(snap) {
  const d = snap.exists() ? snap.data() : {};
  baseSettings = {};
  for (const k of SETTING_KEYS) if (typeof d[k] === 'string') baseSettings[k] = d[k];
  C.settings = { ...C.defaults, ...baseSettings };
  const ae = document.activeElement;
  if (!(ae && ae.dataset && ae.dataset.setting)) C.setFields();
}

function nextOrd() { ordSeq = Math.max(ordSeq + 1, Date.now()); return ordSeq; }
function stamp() { return { updatedBy: me.email, updatedAt: fb.serverTimestamp() }; }

// تُستدعى من save() في index.html بعد أي تعديل محلي: ترسل الفرق فقط إلى الكنترول الحالي.
function cloudSave() {
  if (!role || !db || !cid) return;
  flushRows();
  clearTimeout(settingsTimer);
  const at = cid;
  settingsTimer = setTimeout(() => { if (at === cid) flushSettings(); }, 700);
}

function flushRows() {
  const ops = [], audit = [], seen = new Set();
  let denied = false, stripped = 0;
  for (const r of C.rows) {
    if (!r._id) {
      if (!perms.addRows) { denied = true; continue; }
      const ref = fb.doc(fb.collection(db, ...ctlPath('rows')));
      const data = {};
      for (const k of FIELDS) data[k] = String(r[k] ?? '');
      if (!perms.scores && data.score) { data.score = ''; r.score = ''; stripped++; }
      const ord = nextOrd();
      r._id = ref.id;
      ops.push(['set', ref, { ...data, ord, ...stamp() }]);
      base.set(ref.id, { _id: ref.id, _ord: ord, ...data });
      audit.push({ action: 'add', rowId: ref.id, name: data.name, course: data.course, to: data.score });
      seen.add(ref.id);
      continue;
    }
    seen.add(r._id);
    const b = base.get(r._id);
    if (!b) continue;
    const changed = FIELDS.filter(k => String(r[k] ?? '') !== b[k]);
    if (!changed.length) continue;
    if (!changed.every(k => k === 'score' ? perms.scores : perms.editRows)) { denied = true; continue; }
    const upd = {}, from = b.score;
    for (const k of changed) upd[k] = String(r[k] ?? '');
    ops.push(['update', fb.doc(db, ...ctlPath('rows', r._id)), { ...upd, ...stamp() }]);
    Object.assign(b, upd);
    const scoreOnly = changed.length === 1 && changed[0] === 'score';
    audit.push({
      action: scoreOnly ? 'score' : 'edit', rowId: r._id, name: b.name, course: b.course,
      from: changed.includes('score') ? from : '', to: changed.includes('score') ? b.score : '',
      detail: scoreOnly ? '' : changed.join('، ')
    });
  }
  for (const [id, b] of [...base]) {
    if (seen.has(id)) continue;
    if (!perms.deleteRows) { denied = true; continue; }
    ops.push(['delete', fb.doc(db, ...ctlPath('rows', id))]);
    base.delete(id);
    audit.push({ action: 'delete', rowId: id, name: b.name, course: b.course, from: b.score });
  }
  if (denied) {
    C.rows = rowsFromBase();
    C.render();
    notifyAfter('صلاحية «' + ROLES[role] + '» لا تسمح بهذا الإجراء. تمت استعادة البيانات المحفوظة.', true);
  } else if (stripped) {
    C.render();
    notifyAfter('تم حفظ ' + stripped + ' تسجيل دون درجات؛ رصد الدرجات من صلاحيات عضو الكنترول ومدير النظام.');
  }
  if (ops.length) commit(ops, audit);
}

function notifyAfter(text, replace = false) {
  setTimeout(() => {
    const cur = $('notice').classList.contains('hidden') ? '' : $('notice').textContent;
    C.msg(replace || !cur || cur === text ? text : cur + '\n' + text);
  }, 0);
}

function flushSettings() {
  if (!role || !perms.settings || !cid) return;
  const s = C.settings, upd = {};
  for (const k of SETTING_KEYS) {
    if (typeof s[k] === 'string' && s[k] !== (baseSettings[k] ?? C.defaults[k])) upd[k] = s[k];
  }
  const keys = Object.keys(upd);
  if (!keys.length) return;
  Object.assign(baseSettings, upd);
  commit([['merge', fb.doc(db, ...ctlPath('meta', 'settings')), { ...upd, ...stamp() }]],
    [{ action: 'settings', detail: keys.join('، ') }]);
}

async function commit(ops, audit) {
  if (!cid || role === 'reviewer') return;
  let entries = audit;
  if (audit.length > AUDIT_DETAIL_LIMIT) {
    const n = a => audit.filter(x => x.action === a).length;
    entries = [{ action: 'bulk', count: audit.length,
      detail: 'إضافة ' + n('add') + '، حذف ' + n('delete') + '، تعديل ' + (n('edit') + n('score')) }];
  }
  const all = ops.concat(entries.map(a => ['set', fb.doc(fb.collection(db, ...ctlPath('audit'))), {
    action: a.action, rowId: a.rowId || '', name: a.name || '', course: a.course || '',
    from: a.from || '', to: a.to || '', count: a.count || 0, detail: a.detail || '',
    by: me.email, at: fb.serverTimestamp()
  }]));
  pending++;
  setStatus('saving');
  try {
    for (let i = 0; i < all.length; i += BATCH_LIMIT) {
      const batch = fb.writeBatch(db);
      for (const [type, ref, data] of all.slice(i, i + BATCH_LIMIT)) {
        if (type === 'delete') batch.delete(ref);
        else if (type === 'update') batch.update(ref, data);
        else if (type === 'merge') batch.set(ref, data, { merge: true });
        else batch.set(ref, data);
      }
      await batch.commit();
    }
    pending--;
    if (!pending) setStatus('saved');
  } catch (e) {
    pending--;
    console.error(e);
    lastError = e.code === 'permission-denied' ? 'رفض الخادم العملية لعدم وجود صلاحية.' : (e.code || e.message);
    setStatus('error');
    C.msg('تعذر الحفظ: ' + lastError + ' ستُعرض آخر بيانات محفوظة على الخادم.');
  }
}

function setStatus(s) {
  const el = $('syncStatus');
  if (!el) return;
  el.dataset.state = s;
  el.textContent = { loading: 'جارٍ تحميل البيانات…', saving: 'جارٍ الحفظ…', saved: 'تم الحفظ ✓', error: 'خطأ في المزامنة: ' + lastError }[s] || '';
}

window.addEventListener('beforeunload', e => { if (pending) { e.preventDefault(); e.returnValue = ''; } });

// ---------- واجهة الصلاحيات ----------
function applyRoleUI() {
  document.body.dataset.role = role || '';
  for (const k of Object.keys(PERMS.admin)) {
    const on = k === 'users' ? isAdmin : !!(role && perms[k]);
    document.body.classList.toggle('can-' + k, on);
  }
  document.body.classList.toggle('multi-control', controls.length > 1 || isAdmin);
  document.body.classList.toggle('no-control', !cid);
  $('userName').textContent = me ? me.name : '';
  $('userEmail').textContent = me ? me.email : '';
  $('userRole').textContent = role ? ROLES[role] : '';
  $('userAvatar').textContent = me ? (me.name.trim()[0] || '?') : '';
  if (!isAdmin && !$('users').classList.contains('hidden')) $('nav').querySelector('[data-tab="entry"]').click();
  afterDrawRows();
  afterSetFields();
}

function afterDrawRows() {
  const ro = !(role && perms.scores);
  for (const el of $('gradeRows').querySelectorAll('[data-score]')) {
    el.readOnly = ro;
    if (ro) el.tabIndex = -1; else el.removeAttribute('tabindex');
  }
}
function afterSetFields() {
  const ro = !(role && perms.settings);
  for (const el of $('settingFields').querySelectorAll('[data-setting]')) el.disabled = ro;
}
window.afterDrawRows = afterDrawRows;
window.afterSetFields = afterSetFields;
window.cloudSave = cloudSave;

// ---------- إدارة الكنترولات والمستخدمين (مدير النظام) ----------
const fmtTime = t => {
  try { return t ? t.toDate().toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) : '…'; }
  catch (e) { return ''; }
};
const memberRoleOptions = sel => '<option value="">—</option>' + MEMBER_ROLES
  .map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${ROLES[k]}</option>`).join('');

let usersCache = [];
function drawUsers(snap) {
  usersCache = [];
  snap.forEach(d => usersCache.push({ email: d.id, ...d.data() }));
  usersCache.sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1) || a.email.localeCompare(b.email));
  drawUsersTable();
}

function drawUsersTable() {
  if (!isAdmin || !me) return;
  $('userHead').innerHTML = '<th>الاسم</th><th>البريد</th><th>نوع الحساب</th>'
    + controls.map(c => `<th>${esc(c.name)}</th>`).join('') + '<th>الحالة</th><th>إجراء</th>';
  $('userRows').innerHTML = usersCache.map(u => {
    const self = u.email === me.email, active = u.active !== false, admin = u.role === 'admin';
    const map = u.controls && typeof u.controls === 'object' ? u.controls : {};
    const cells = controls.map(c => admin
      ? '<td class="muted">كل الصلاحيات</td>'
      : `<td><select data-user-ctl="${esc(c.id)}" data-user="${esc(u.email)}">${memberRoleOptions(map[c.id])}</select></td>`).join('');
    return `<tr class="${active ? '' : 'inactive'}"><td>${esc(u.name || '—')}${self ? ' <small class="muted">(أنت)</small>' : ''}</td>
      <td dir="ltr">${esc(u.email)}</td>
      <td><select data-user-type="${esc(u.email)}" ${self ? 'disabled' : ''}><option value="member" ${admin ? '' : 'selected'}>مستخدم</option><option value="admin" ${admin ? 'selected' : ''}>مدير النظام</option></select></td>
      ${cells}
      <td class="${active ? 'good' : 'bad'}">${active ? 'مفعّل' : 'موقوف'}</td>
      <td>${self ? '<small class="muted">يُعدَّل من Firebase Console</small>' :
        `<button data-user-toggle="${esc(u.email)}">${active ? 'إيقاف' : 'تفعيل'}</button> <button class="danger" data-user-del="${esc(u.email)}">حذف</button>`}</td></tr>`;
  }).join('') || `<tr><td colspan="${controls.length + 5}">لا يوجد مستخدمون.</td></tr>`;
  $('newUserControl').innerHTML = controls.map(c => `<option value="${esc(c.id)}" ${c.id === cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')
    || '<option value="">أنشئ كنترولًا أولًا</option>';
}

function drawControlsAdmin() {
  if (!isAdmin) return;
  $('controlRows').innerHTML = controls.map(c => `<tr${c.id === cid ? ' class="current"' : ''}><td>${esc(c.name)}${c.id === cid ? ' <small class="muted">(المفتوح حاليًا)</small>' : ''}</td>
    <td><button data-ctl-open="${esc(c.id)}">فتح</button> <button data-ctl-rename="${esc(c.id)}">إعادة تسمية</button> <button class="danger" data-ctl-del="${esc(c.id)}">حذف</button></td></tr>`).join('')
    || '<tr><td colspan="2">لا يوجد أي كنترول. أضف الكنترول الأول من النموذج أعلاه.</td></tr>';
}

const AUDIT_NAMES = { add: 'إضافة تسجيل', edit: 'تعديل بيانات', score: 'رصد درجة', delete: 'حذف تسجيل', bulk: 'عملية جماعية', settings: 'إعدادات الكشف' };
function drawAudit(snap) {
  const out = [];
  snap.forEach(d => {
    const a = d.data();
    out.push(`<tr><td>${esc(fmtTime(a.at))}</td><td dir="ltr">${esc(a.by)}</td><td>${esc(AUDIT_NAMES[a.action] || a.action)}${a.detail ? '<br><small class="muted">' + esc(a.detail) + '</small>' : ''}</td><td>${esc(a.name)}</td><td>${esc(a.course)}</td><td>${esc(a.from)}</td><td>${esc(a.to)}</td></tr>`);
  });
  $('auditRows').innerHTML = out.join('') || '<tr><td colspan="7">لا توجد عمليات مسجلة في هذا الكنترول.</td></tr>';
}

async function saveUser(email, data) {
  email = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('بريد إلكتروني غير صالح');
  if (email === me.email) throw Error('لا يمكنك تعديل حسابك من التطبيق.');
  const prev = usersCache.find(u => u.email === email) || {};
  const prevControls = prev.controls && typeof prev.controls === 'object' ? prev.controls : {};
  const nextControls = {};
  for (const [k, v] of Object.entries(data.controls ?? prevControls)) if (MEMBER_ROLES.includes(v)) nextControls[k] = v;
  await fb.setDoc(fb.doc(db, 'users', email), {
    email,
    name: String(data.name ?? prev.name ?? '').trim().slice(0, 120),
    role: (data.role ?? prev.role) === 'admin' ? 'admin' : 'member',
    active: data.active ?? prev.active ?? true,
    controls: nextControls,
    ...stamp()
  });
}

function adminError(e) {
  console.error(e);
  C.msg('تعذر تنفيذ العملية: ' + (e.code === 'permission-denied' ? 'لا تملك صلاحية.' : e.message));
}

async function addControl(name) {
  name = String(name || '').trim().slice(0, 120);
  if (!name) throw Error('اكتب اسم الكنترول');
  if (controls.some(c => c.name === name)) throw Error('يوجد كنترول بنفس الاسم');
  const ref = fb.doc(fb.collection(db, 'controls'));
  await fb.setDoc(ref, { name, ...stamp() });
  return ref.id;
}

async function deleteControl(id) {
  const c = controls.find(x => x.id === id);
  if (!c) return;
  const rows = await fb.getDocs(fb.query(fb.collection(db, 'controls', id, 'rows'), fb.limit(1)));
  if (rows.size) throw Error('لا يمكن حذف «' + c.name + '» لأنه يحتوي على تسجيلات. افتحه واحفظ نسخة احتياطية ثم امسح التسجيلات أولًا.');
  if (!confirm('حذف الكنترول «' + c.name + '» وإلغاء تعيين جميع المستخدمين فيه؟')) return;
  for (const u of usersCache) {
    if (u.email !== me.email && u.controls && u.controls[id]) {
      const next = { ...u.controls }; delete next[id];
      await saveUser(u.email, { controls: next });
    }
  }
  await fb.deleteDoc(fb.doc(db, 'controls', id, 'meta', 'settings')).catch(() => {});
  await fb.deleteDoc(fb.doc(db, 'controls', id));
  C.msg('تم حذف الكنترول «' + c.name + '».');
}

function bindUI() {
  $('googleSignIn').onclick = signIn;
  $('gateSignOut').onclick = () => fb && fb.signOut(auth);
  $('signOut').onclick = () => {
    if (pending && !confirm('توجد تعديلات لم يكتمل حفظها بعد. تسجيل الخروج الآن؟')) return;
    fb.signOut(auth);
  };
  $('controlSelect').onchange = e => selectControl(e.target.value);

  $('controlForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const id = await addControl(e.target.elements.name.value);
      e.target.reset();
      C.msg('تم إنشاء الكنترول. حدّد المستخدمين وصلاحياتهم فيه من الجدول أدناه.');
      if (!cid) selectControl(id);
    } catch (err) { adminError(err); }
  };
  $('controlRows').onclick = async e => {
    const d = e.target.dataset;
    try {
      if (d.ctlOpen) { selectControl(d.ctlOpen); $('nav').querySelector('[data-tab="entry"]').click(); }
      if (d.ctlRename) {
        const c = controls.find(x => x.id === d.ctlRename);
        const name = prompt('الاسم الجديد للكنترول', c ? c.name : '');
        if (name && name.trim()) await fb.setDoc(fb.doc(db, 'controls', d.ctlRename), { name: name.trim().slice(0, 120), ...stamp() });
      }
      if (d.ctlDel) await deleteControl(d.ctlDel);
    } catch (err) { adminError(err); }
  };

  $('userForm').onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      const email = String(v.email || '').trim().toLowerCase();
      const prev = usersCache.find(u => u.email === email);
      const map = { ...(prev && prev.controls ? prev.controls : {}) };
      if (v.type !== 'admin') {
        if (!v.control) throw Error('أنشئ كنترولًا أولًا ثم أضف المستخدمين إليه.');
        map[v.control] = v.role;
      }
      await saveUser(email, { name: v.name || (prev && prev.name) || '', role: v.type, active: true, controls: map });
      const c = controls.find(x => x.id === v.control);
      e.target.reset();
      drawUsersTable();
      C.msg(v.type === 'admin' ? 'تم حفظ ' + email + ' كمدير نظام لجميع الكنترولات.'
        : 'تم حفظ ' + email + ' بصلاحية ' + ROLES[v.role] + ' في ' + (c ? c.name : 'الكنترول') + '.');
    } catch (err) { adminError(err); }
  };
  $('userRows').onchange = e => {
    const d = e.target.dataset;
    if (d.userType) saveUser(d.userType, { role: e.target.value }).catch(adminError);
    if (d.userCtl) {
      const u = usersCache.find(x => x.email === d.user);
      const map = { ...(u && u.controls ? u.controls : {}) };
      if (e.target.value) map[d.userCtl] = e.target.value; else delete map[d.userCtl];
      saveUser(d.user, { controls: map }).catch(adminError);
    }
  };
  $('userRows').onclick = e => {
    const d = e.target.dataset;
    if (d.userToggle) {
      const u = usersCache.find(x => x.email === d.userToggle);
      saveUser(d.userToggle, { active: !(u && u.active !== false) }).catch(adminError);
    }
    if (d.userDel && confirm('حذف المستخدم ' + d.userDel + ' وإلغاء وصوله إلى جميع الكنترولات؟')) {
      fb.deleteDoc(fb.doc(db, 'users', d.userDel)).catch(adminError);
    }
  };
  $('newUserType').onchange = e => document.body.classList.toggle('new-admin', e.target.value === 'admin');
}

bindUI();
init();
