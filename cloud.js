// منظومة كنترول الدراسات العليا V2.0
// طبقة الدخول بحساب Google والمزامنة مع Cloud Firestore والصلاحيات.
// يعتمد على الجسر window.__ctl الذي يعرّفه index.html للوصول إلى rows و settings ودوال العرض.
import { firebaseConfig } from './firebase-config.js';

const SDK = window.FIREBASE_SDK_BASE || 'https://www.gstatic.com/firebasejs/10.12.2/';

export const ROLES = {
  admin: 'مدير النظام',
  gradstaff: 'موظف دراسات عليا',
  control: 'عضو كنترول',
  reviewer: 'مراجع'
};
// يجب أن تطابق هذه المصفوفة قواعد firestore.rules؛ القواعد هي خط الحماية الفعلي.
const PERMS = {
  admin:     { addRows: true, editRows: true, deleteRows: true, import: true, scores: true, settings: true, users: true },
  gradstaff: { addRows: true, editRows: true, deleteRows: true, import: true, scores: false, settings: true, users: false },
  control:   { addRows: false, editRows: false, deleteRows: false, import: false, scores: true, settings: false, users: false },
  reviewer:  { addRows: false, editRows: false, deleteRows: false, import: false, scores: false, settings: false, users: false }
};
const FIELDS = ['id', 'name', 'dept', 'course', 'score'];
const SETTING_KEYS = ['institute', 'degree', 'semester', 'year', 'members', 'head', 'vice', 'dean', 'order'];
const BATCH_LIMIT = 400;          // أقل من حد Firestore (500 عملية لكل دفعة)
const AUDIT_DETAIL_LIMIT = 25;    // أكثر من ذلك يسجل كعملية جماعية واحدة

const C = window.__ctl;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let fb, auth, db;
let me = null, role = null, perms = PERMS.reviewer;
let base = new Map();             // آخر حالة معروفة من الخادم لكل تسجيل
let baseSettings = {};
let userUnsub = [], dataUnsub = [];
let ordSeq = 0, settingsTimer = null, pending = 0, lastError = '';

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
  if (!configured()) {
    return gate('error', 'لم يتم ضبط الاتصال بقاعدة البيانات بعد. على مسؤول النظام وضع إعدادات مشروع Firebase في ملف firebase-config.js (راجع README).');
  }
  try {
    const [app, a, f] = await Promise.all([
      import(SDK + 'firebase-app.js'),
      import(SDK + 'firebase-auth.js'),
      import(SDK + 'firebase-firestore.js')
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
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      return fb.signInWithRedirect(auth, provider);
    }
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

function onUser(u) {
  stop(userUnsub); stop(dataUnsub);
  me = null; role = null; perms = PERMS.reviewer;
  resetLocal();
  applyRoleUI();
  if (!u) return gate('signin');
  const email = String(u.email || '').toLowerCase();
  if (!email || !u.emailVerified) return gate('denied', 'لا يمكن استخدام هذا الحساب لأن بريده غير موثق لدى Google.');
  me = { email, name: u.displayName || email };
  gate('loading', 'جارٍ التحقق من صلاحيات ' + email + ' …');
  userUnsub.push(fb.onSnapshot(fb.doc(db, 'users', email), snap => {
    const d = snap.exists() ? snap.data() : null;
    const r = d && d.active !== false && PERMS[d.role] ? d.role : null;
    if (!r) {
      stop(dataUnsub); role = null; perms = PERMS.reviewer; resetLocal(); applyRoleUI();
      return gate('denied', 'الحساب ' + email + ' غير مصرح له بالدخول إلى المنظومة. اطلب من مدير النظام إضافته وتحديد صلاحيته.');
    }
    if (d.name) me.name = d.name;
    if (r !== role) { role = r; perms = PERMS[r]; startData(); }
    applyRoleUI();
    gate('ready');
  }, err => gate('denied', 'تعذر قراءة صلاحيات الحساب (' + (err.code || err.message) + ').')));
}

// ---------- المزامنة ----------
function startData() {
  stop(dataUnsub);
  base = new Map();
  setStatus('loading');
  dataUnsub.push(fb.onSnapshot(fb.collection(db, 'rows'), applyRows, syncError));
  dataUnsub.push(fb.onSnapshot(fb.doc(db, 'meta', 'settings'), applySettings, syncError));
  if (perms.users) {
    dataUnsub.push(fb.onSnapshot(fb.collection(db, 'users'), drawUsers, syncError));
    dataUnsub.push(fb.onSnapshot(fb.query(fb.collection(db, 'audit'), fb.orderBy('at', 'desc'), fb.limit(200)), drawAudit, syncError));
  }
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
  // الحفاظ على موضع المؤشر إذا كان المستخدم يرصد درجة أثناء وصول تحديث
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

// تُستدعى من save() في index.html بعد أي تعديل محلي: تقارن البيانات بآخر حالة من الخادم وترسل الفرق فقط.
function cloudSave() {
  if (!role || !db) return;
  flushRows();
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(flushSettings, 700);
}

function flushRows() {
  const ops = [], audit = [], seen = new Set();
  let denied = false, stripped = 0;
  for (const r of C.rows) {
    if (!r._id) {
      if (!perms.addRows) { denied = true; continue; }
      const ref = fb.doc(fb.collection(db, 'rows'));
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
    if (!b) continue; // حُذف من جهاز آخر
    const changed = FIELDS.filter(k => String(r[k] ?? '') !== b[k]);
    if (!changed.length) continue;
    if (!changed.every(k => k === 'score' ? perms.scores : perms.editRows)) { denied = true; continue; }
    const upd = {}, from = b.score;
    for (const k of changed) upd[k] = String(r[k] ?? '');
    ops.push(['update', fb.doc(db, 'rows', r._id), { ...upd, ...stamp() }]);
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
    ops.push(['delete', fb.doc(db, 'rows', id)]);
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

// يظهر التنبيه بعد رسالة الواجهة الأصلية (مثل «تمت الإضافة») بدل أن تمحوه
function notifyAfter(text, replace = false) {
  setTimeout(() => {
    const cur = $('notice').classList.contains('hidden') ? '' : $('notice').textContent;
    C.msg(replace || !cur || cur === text ? text : cur + '\n' + text);
  }, 0);
}

function flushSettings() {
  if (!role || !perms.settings) return;
  const s = C.settings, upd = {};
  for (const k of SETTING_KEYS) {
    if (typeof s[k] === 'string' && s[k] !== (baseSettings[k] ?? C.defaults[k])) upd[k] = s[k];
  }
  const keys = Object.keys(upd);
  if (!keys.length) return;
  Object.assign(baseSettings, upd);
  commit([['merge', fb.doc(db, 'meta', 'settings'), { ...upd, ...stamp() }]],
    [{ action: 'settings', detail: keys.join('، ') }]);
}

async function commit(ops, audit) {
  if (role === 'reviewer') return;
  let entries = audit;
  if (audit.length > AUDIT_DETAIL_LIMIT) {
    const n = a => audit.filter(x => x.action === a).length;
    entries = [{ action: 'bulk', count: audit.length,
      detail: 'إضافة ' + n('add') + '، حذف ' + n('delete') + '، تعديل ' + (n('edit') + n('score')) }];
  }
  const all = ops.concat(entries.map(a => ['set', fb.doc(fb.collection(db, 'audit')), {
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
  el.textContent = {
    loading: 'جارٍ تحميل البيانات…',
    saving: 'جارٍ الحفظ…',
    saved: 'تم الحفظ ✓',
    error: 'خطأ في المزامنة: ' + lastError
  }[s] || '';
}

window.addEventListener('beforeunload', e => { if (pending) { e.preventDefault(); e.returnValue = ''; } });

// ---------- واجهة الصلاحيات ----------
function applyRoleUI() {
  document.body.dataset.role = role || '';
  for (const k of Object.keys(PERMS.admin)) document.body.classList.toggle('can-' + k, !!(role && perms[k]));
  $('userName').textContent = me ? me.name : '';
  $('userEmail').textContent = me ? me.email : '';
  $('userRole').textContent = role ? ROLES[role] : '';
  $('userAvatar').textContent = me ? (me.name.trim()[0] || '?') : '';
  if (!perms.users && !$('users').classList.contains('hidden')) {
    $('nav').querySelector('[data-tab="entry"]').click();
  }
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

// ---------- إدارة المستخدمين ----------
const fmtTime = t => {
  try { return t ? t.toDate().toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) : '…'; }
  catch (e) { return ''; }
};
const roleOptions = sel => Object.entries(ROLES)
  .map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v}</option>`).join('');

let usersCache = [];
function drawUsers(snap) {
  usersCache = [];
  snap.forEach(d => usersCache.push({ email: d.id, ...d.data() }));
  usersCache.sort((a, b) => Object.keys(ROLES).indexOf(a.role) - Object.keys(ROLES).indexOf(b.role) || a.email.localeCompare(b.email));
  $('userRows').innerHTML = usersCache.map(u => {
    const self = u.email === me.email, active = u.active !== false;
    return `<tr class="${active ? '' : 'inactive'}"><td>${esc(u.name || '—')}${self ? ' <small class="muted">(أنت)</small>' : ''}</td>
      <td dir="ltr">${esc(u.email)}</td>
      <td><select data-user-role="${esc(u.email)}" ${self ? 'disabled' : ''}>${roleOptions(u.role)}</select></td>
      <td class="${active ? 'good' : 'bad'}">${active ? 'مفعّل' : 'موقوف'}</td>
      <td>${self ? '<small class="muted">يُعدَّل من Firebase Console</small>' :
        `<button data-user-toggle="${esc(u.email)}">${active ? 'إيقاف' : 'تفعيل'}</button> <button class="danger" data-user-del="${esc(u.email)}">حذف</button>`}</td></tr>`;
  }).join('') || '<tr><td colspan="5">لا يوجد مستخدمون.</td></tr>';
}

const AUDIT_NAMES = { add: 'إضافة تسجيل', edit: 'تعديل بيانات', score: 'رصد درجة', delete: 'حذف تسجيل', bulk: 'عملية جماعية', settings: 'إعدادات الكشف' };
function drawAudit(snap) {
  const out = [];
  snap.forEach(d => {
    const a = d.data();
    out.push(`<tr><td>${esc(fmtTime(a.at))}</td><td dir="ltr">${esc(a.by)}</td><td>${esc(AUDIT_NAMES[a.action] || a.action)}${a.detail ? '<br><small class="muted">' + esc(a.detail) + '</small>' : ''}</td><td>${esc(a.name)}</td><td>${esc(a.course)}</td><td>${esc(a.from)}</td><td>${esc(a.to)}</td></tr>`);
  });
  $('auditRows').innerHTML = out.join('') || '<tr><td colspan="7">لا توجد عمليات مسجلة.</td></tr>';
}

async function saveUser(email, data) {
  email = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('بريد إلكتروني غير صالح');
  if (email === me.email) throw Error('لا يمكنك تعديل صلاحية حسابك من التطبيق.');
  const prev = usersCache.find(u => u.email === email) || {};
  await fb.setDoc(fb.doc(db, 'users', email), {
    email,
    name: String(data.name ?? prev.name ?? '').trim().slice(0, 120),
    role: data.role ?? prev.role ?? 'reviewer',
    active: data.active ?? prev.active ?? true,
    ...stamp()
  });
}

function userError(e) {
  console.error(e);
  C.msg('تعذر تحديث المستخدم: ' + (e.code === 'permission-denied' ? 'لا تملك صلاحية.' : e.message));
}

function bindUI() {
  $('googleSignIn').onclick = signIn;
  $('gateSignOut').onclick = () => fb && fb.signOut(auth);
  $('signOut').onclick = () => {
    if (pending && !confirm('توجد تعديلات لم يكتمل حفظها بعد. تسجيل الخروج الآن؟')) return;
    fb.signOut(auth);
  };
  $('userForm').onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      await saveUser(v.email, { name: v.name, role: v.role, active: true });
      e.target.reset();
      C.msg('تم حفظ المستخدم ' + v.email.trim().toLowerCase() + ' بصلاحية ' + ROLES[v.role] + '.');
    } catch (err) { userError(err); }
  };
  $('userRows').onchange = e => {
    const email = e.target.dataset.userRole;
    if (email) saveUser(email, { role: e.target.value }).catch(userError);
  };
  $('userRows').onclick = e => {
    const d = e.target.dataset;
    if (d.userToggle) {
      const u = usersCache.find(x => x.email === d.userToggle);
      saveUser(d.userToggle, { active: !(u && u.active !== false) }).catch(userError);
    }
    if (d.userDel && confirm('حذف المستخدم ' + d.userDel + ' وإلغاء وصوله نهائيًا؟')) {
      fb.deleteDoc(fb.doc(db, 'users', d.userDel)).catch(userError);
    }
  };
  $('newUserRole').innerHTML = roleOptions('control');
}

bindUI();
init();
