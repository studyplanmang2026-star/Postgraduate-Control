// منظومة كنترول الدراسات العليا V2.3
// الدخول بحساب Google، المزامنة مع Cloud Firestore، تعدد الكنترولات، والصلاحيات لكل كنترول،
// ومراحل الكنترول (قبل الرصد / جاري الرصد / النتيجة معتمدة).
// يعتمد على الجسر window.__ctl الذي يعرّفه index.html للوصول إلى rows و settings ودوال العرض.
import { firebaseConfig } from './firebase-config.js';

const SDK = window.FIREBASE_SDK_BASE || 'https://www.gstatic.com/firebasejs/10.12.2/';

const ROLES = {
  admin: 'مدير النظام',
  chief: 'رئيس الكنترول',
  gradstaff: 'موظف دراسات عليا',
  control: 'عضو كنترول',
  reviewer: 'مراجع'
};
const MEMBER_ROLES = ['chief', 'gradstaff', 'control', 'reviewer'];
// يجب أن تطابق قواعد firestore.rules؛ القواعد هي خط الحماية الفعلي.
const PERMS = {
  admin:     { addRows: true, editRows: true, deleteRows: true, import: true, scores: true, settings: true, users: true },
  chief:     { addRows: true, editRows: true, deleteRows: true, import: true, scores: true, settings: true, users: false },
  gradstaff: { addRows: true, editRows: true, deleteRows: true, import: true, scores: false, settings: true, users: false },
  control:   { addRows: false, editRows: false, deleteRows: false, import: true, scores: true, settings: false, users: false },
  reviewer:  { addRows: false, editRows: false, deleteRows: false, import: false, scores: false, settings: false, users: false },
  none:      { addRows: false, editRows: false, deleteRows: false, import: false, scores: false, settings: false, users: false }
};
const FIELDS = ['id', 'name', 'dept', 'course', 'score'];
const SETTING_KEYS = ['institute', 'degree', 'semester', 'year', 'members', 'head', 'vice', 'dean', 'order'];
const DEFAULT_LISTS = { semesters: ['الفصل الخريفي', 'الفصل الربيعي', 'الفصل الصيفي'], years: ['2026/2027', '2027/2028'] };
const BATCH_LIMIT = 400;
const AUDIT_DETAIL_LIMIT = 25;
const LAST_CONTROL_KEY = 'control-last-cid';

// كنترولات قرار عميد المعهد رقم (10) بتاريخ 6/12/2026 — الفصل الدراسي الأول (الخريف 2026) 2026/2027
const DECREE_CONTROLS = [
  { name: 'كنترول الدكتوراه', degree: 'درجة الدكتوراه', head: 'د/ حسنى السيد أحمد أبو عيد',
    members: ['أ.د/ إسماعيل علي إسماعيل', 'أ.د/ رضا السعيد محمد أحمد', 'د/ وائل أحمد طه الجارحي', 'د/ محمد عبد الحميد الشناوي'] },
  { name: 'كنترول الماجستير', degree: 'درجة الماجستير', head: 'أ.د/ ممدوح محمد الحطاب',
    members: ['د/ نعمات محمود العبد', 'د/ أسامة علي السحراوي', 'د/ نهلة مختار فتوح', 'د/ أشرف محمد نوفل'] },
  { name: 'كنترول الدبلوم – دبلوم الجودة الشاملة', degree: 'الدبلوم', head: 'أ.د/ أشرف عبد الحميد زهران',
    members: ['أ.د/ محمد أحمد الحويطى', 'د/ محمد كامل فتاح', 'د/ أحمد جمال الدين عبد الحميد'] },
  { name: 'كنترول دبلوم السلامة والصحة المهنية', degree: 'دبلوم السلامة والصحة المهنية', head: 'أ.د/ وليد محمد بسيونى درويش',
    members: ['أ.د/ هدى عبد الرحمن جلال', 'د/ منار محمد أبو النصر النباع', 'د/ أسماء سعيد الأسرج', 'د/ قنديل عبد الحي علي عطيه', 'د/ هبه محمود الشافعي'] },
  { name: 'كنترول ماجستير السلامة والصحة المهنية', degree: 'ماجستير السلامة والصحة المهنية', head: 'د/ حازم حجازي محمد',
    members: ['أ.د/ صبري إبراهيم منصور شاهين', 'د/ علي حسن صالح', 'د/ عصام جمال سليم', 'د/ محمد فاروق محمد أحمد'] }
];
const DECREE_SEMESTER = 'الفصل الخريفي', DECREE_YEAR = '2026/2027';

// كنترول تجريبي للتدريب وشرح المخرجات — أسماء الطلاب وهمية بالكامل (مولّدة بخلط أجزاء أسماء، ولا تطابق أي طالب حقيقي)،
// والأقسام وأسماء المقررات من بيان طلاب حقيقي للمعهد.
const DEMO_NAME = 'كنترول تجريبي';
// [رقم الطالب، الاسم، القسم، المقررات، الدرجات]
const DEMO_STUDENTS = [
  ["2026101","الهام عبد الحميد عمر حماده","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["التخطيط الاستراتيجى","إدارة الكوارث البيئية","معايير المحاسبة المالية"],["91","35","47"]],
  ["2026102","محمود فتحى سليم أبو السعود","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["تحليل القوائم المالية","التخلص من النفايات ومجالجتها","معايير المحاسبة المالية","تلوث البيئة واثره علي الصحة العامة"],["50","68","96","69"]],
  ["2026103","منال عبد الحميد سعيد بورويص","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["معايير المحاسبة المالية","التخلص من النفايات ومجالجتها","إدارة الكوارث البيئية","تلوث البيئة واثره علي الصحة العامة"],["94","87","63","70"]],
  ["2026104","غادة إبراهيم مكاوي امام","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["تلوث البيئة واثره علي الصحة العامة","معايير المحاسبة المالية","التخطيط الاستراتيجى"],["78","69","59"]],
  ["2026105","علاء حسن متولي عمارة","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["معايير المحاسبة المالية","تحليل القوائم المالية","التخلص من النفايات ومجالجتها","التخطيط الاستراتيجى"],["51","82","66","94"]],
  ["2026106","علاء عبدالرحمن جمعه بورويص","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["تلوث البيئة واثره علي الصحة العامة","إدارة الكوارث البيئية","تحليل القوائم المالية","التخطيط الاستراتيجى"],["83","89","90","53"]],
  ["2026107","غادة محمد عبدالرازق حماده","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["إدارة الكوارث البيئية","تلوث البيئة واثره علي الصحة العامة","التخلص من النفايات ومجالجتها","معايير المحاسبة المالية"],["84","86","94","65"]],
  ["2026108","غادة أحمد فؤاد الشناوي","قسم التنمية المتواصلة للبيئة وإدارة مشروعاتها",["تحليل القوائم المالية","تلوث البيئة واثره علي الصحة العامة","معايير المحاسبة المالية"],["61","85","48"]],
  ["2026109","مروة عبدالرحمن على الخولى","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["الكساء الاخضر","إدارة الموارد المائية","المراجعة والتقويم البيئي للمشروعات","النبات ككاشف بيئي"],["93","62","88","94"]],
  ["2026110","عمر نبيل سيد خربوش","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["تكنولوجيا تدوير المخلفات البيئية","النبات ككاشف بيئي","المراجعة والتقويم البيئي للمشروعات","الكساء الاخضر"],["67","88","62","72"]],
  ["2026111","عبدالرحمن سعيد شريف مكاوي","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["إدارة الموارد المائية","تكنولوجيا تدوير المخلفات البيئية","الكساء الاخضر","النبات ككاشف بيئي"],["78","83","87","60"]],
  ["2026112","مروة فتحى ناصر حماده","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["النبات ككاشف بيئي","الكساء الاخضر","تكنولوجيا تدوير المخلفات البيئية","المراجعة والتقويم البيئي للمشروعات"],["63","85","66","61"]],
  ["2026113","عمر عبدالرحمن عويس علي","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["النبات ككاشف بيئي","تقويم النظم والتوازن البيئى","الكساء الاخضر"],["56","85","83"]],
  ["2026114","يحيى امحمد عثمان عمارة","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["النبات ككاشف بيئي","المراجعة والتقويم البيئي للمشروعات","الكساء الاخضر","تقويم النظم والتوازن البيئى"],["70","97","62","58"]],
  ["2026115","نزار محمد جمعه عبدالغفار","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["المراجعة والتقويم البيئي للمشروعات","النبات ككاشف بيئي","إدارة الموارد المائية","تكنولوجيا تدوير المخلفات البيئية"],["64","73","91","95"]],
  ["2026116","نزار عبدالرحمن حنفي حسن","قسم تقويم الموارد الطبيعية والتخطيط لتنميتها",["إدارة الموارد المائية","تقويم النظم والتوازن البيئى","الكساء الاخضر"],["88","57","87"]],
  ["2026117","محمود نبيل جمعه عبد العال","قسم مسوح الموارد الطبيعية فى النظم البيئية",["إدارة الموارد المائية","الفلزات الثقيلة فى البيئة","التخفيف من الكوارث البيئية"],["85","87","83"]],
  ["2026118","احمد نبيل سيد علي","قسم مسوح الموارد الطبيعية فى النظم البيئية",["إدارة الموارد المائية","الفلزات الثقيلة فى البيئة","التخفيف من الكوارث البيئية","القياسات والمؤشرات البيئية"],["74","82","84","69"]],
  ["2026119","محمود هشام مليجى موسى","قسم مسوح الموارد الطبيعية فى النظم البيئية",["منتجات بيئية","إدارة الموارد المائية","موارد الطاقة المتجددة","القياسات والمؤشرات البيئية"],["99","95","77","70"]],
  ["2026120","محمود حسن فراج عمارة","قسم مسوح الموارد الطبيعية فى النظم البيئية",["التخفيف من الكوارث البيئية","الفلزات الثقيلة فى البيئة","القياسات والمؤشرات البيئية","منتجات بيئية"],["غ","99","62","37"]],
  ["2026121","محمود عاطف عمر جاويش","قسم مسوح الموارد الطبيعية فى النظم البيئية",["إدارة الموارد المائية","موارد الطاقة المتجددة","منتجات بيئية","القياسات والمؤشرات البيئية"],["60","88","61","72"]],
  ["2026122","أحمد امحمد عبدالرازق البسيونى","قسم مسوح الموارد الطبيعية فى النظم البيئية",["التخفيف من الكوارث البيئية","موارد الطاقة المتجددة","الفلزات الثقيلة فى البيئة"],["74","71","85"]],
  ["2026123","أحمد محمود على امام","قسم مسوح الموارد الطبيعية فى النظم البيئية",["القياسات والمؤشرات البيئية","التخفيف من الكوارث البيئية","الفلزات الثقيلة فى البيئة","إدارة الموارد المائية"],["87","45","94","73"]],
  ["2026124","علاء هشام فراج مدخلى","قسم مسوح الموارد الطبيعية فى النظم البيئية",["إدارة الموارد المائية","موارد الطاقة المتجددة","القياسات والمؤشرات البيئية"],["81","88","60"]]
];
const DEMO_SETTINGS = {
  degree: 'درجة الماجستير',
  head: 'د/ رئيس الكنترول (تجريبي)',
  members: ['د/ عضو الكنترول الأول (تجريبي)', 'د/ عضو الكنترول الثاني (تجريبي)', 'د/ عضو الكنترول الثالث (تجريبي)'].join('\n')
};
const demoRows = () => DEMO_STUDENTS.flatMap(([id, name, dept, courses, scores]) =>
  courses.map((course, i) => ({ id, name, dept, course, score: scores[i] })));

const C = window.__ctl;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let fb, auth, db;
let me = null;                  // { email, name }
let isAdmin = false;
let memberships = {};           // { cid: role } للمستخدم غير المدير
let controls = [];              // [{ id, name, semester, year, graded, locked, lockedBy, lockedAt }]
let cid = null;                 // الكنترول الحالي
let role = null;                // الصلاحية داخل الكنترول الحالي
let perms = PERMS.none;
let lists = { ...DEFAULT_LISTS };
let base = new Map(), baseSettings = {};
let userUnsub = [], controlsUnsub = [], dataUnsub = [], adminUnsub = [];
let ordSeq = 0, settingsTimer = null, pending = 0, lastError = '';
let importing = false;          // استيراد ملف جارٍ: يسمح بالاستبدال الكامل لمن له صلاحية الاستيراد
let controlsKey = '', editingControl = null;

const label = c => c ? [c.name, c.semester, c.year].filter(Boolean).join(' – ') : '';
const current = () => controls.find(c => c.id === cid) || null;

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
function controlFromDoc(d) {
  const x = d.data() || {};
  return {
    id: d.id, name: String(x.name || d.id), semester: String(x.semester || ''), year: String(x.year || ''),
    graded: x.graded === true, locked: x.locked === true, lockedBy: String(x.lockedBy || ''), lockedAt: x.lockedAt || null
  };
}

function listenControls() {
  stop(controlsUnsub);
  if (isAdmin) {
    controlsUnsub.push(fb.onSnapshot(fb.collection(db, 'controls'), snap => {
      const list = [];
      snap.forEach(d => list.push(controlFromDoc(d)));
      setControls(list);
    }, syncError));
  } else {
    const found = new Map();
    for (const id of Object.keys(memberships)) {
      controlsUnsub.push(fb.onSnapshot(fb.doc(db, 'controls', id), d => {
        if (d.exists()) found.set(id, controlFromDoc(d)); else found.delete(id);
        setControls([...found.values()]);
      }, () => { found.delete(id); setControls([...found.values()]); }));
    }
  }
}

function setControls(list) {
  controls = list.sort((a, b) => label(a).localeCompare(label(b), 'ar'));
  copySources = null;
  const sel = $('controlSelect');
  sel.innerHTML = controls.map(c => `<option value="${esc(c.id)}">${esc(label(c))}</option>`).join('')
    || '<option value="">لا يوجد كنترول</option>';
  drawControlsAdmin();
  drawUsersTable();
  if (cid && controls.some(c => c.id === cid)) {
    sel.value = cid; updateControlTitle(); applyControlToSettings(); refreshPerms(); return;
  }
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
  drawControlsAdmin();
}

function setRoleFor(id) {
  role = !id ? (isAdmin ? 'admin' : null) : isAdmin ? 'admin' : (memberships[id] || null);
  if (id && !role) { // أُزيل المستخدم من هذا الكنترول
    const next = controls.find(c => memberships[c.id]);
    if (next) return selectControl(next.id);
  }
  refreshPerms();
}

// بدأ الرصد إذا سُجّلت أي درجة في الكنترول (على الخادم أو محليًا)
function gradingStarted() {
  const c = current();
  if (c && c.graded) return true;
  for (const b of base.values()) if (b.score !== '') return true;
  return false;
}

function refreshPerms() {
  const c = current();
  const p = { ...(cid && role ? PERMS[role] : PERMS.none) };
  if (c && c.locked) {
    for (const k of Object.keys(p)) if (k !== 'users') p[k] = false;
  } else if (role === 'gradstaff' && gradingStarted()) {
    p.addRows = false; p.deleteRows = false; p.import = false;
  }
  perms = p;
  applyRoleUI();
  drawStatus();
  drawDemoPanel();
}

function updateControlTitle() {
  const c = current();
  $('auditTitle').textContent = 'سجل التعديلات' + (c ? ' — ' + label(c) : '');
  document.title = (c ? label(c) + ' | ' : '') + 'كنترول الدراسات العليا — مشكاة';
}

function ctlPath(...p) { return ['controls', cid, ...p]; }

// الفصل والعام في رأس الكشف يتبعان بيانات الكنترول
function applyControlToSettings() {
  const c = current();
  if (!c) return;
  let changed = false;
  if (c.semester && C.settings.semester !== c.semester) { C.settings.semester = c.semester; changed = true; }
  if (c.year && C.settings.year !== c.year) { C.settings.year = c.year; changed = true; }
  const ae = document.activeElement;
  if (changed && !(ae && ae.dataset && ae.dataset.setting)) C.setFields();
}

// ---------- مرحلة الكنترول واعتماد النتيجة ----------
const fmtTime = t => {
  try { return t ? t.toDate().toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) : ''; }
  catch (e) { return ''; }
};

function drawStatus() {
  const box = $('controlStatus');
  if (!box) return;
  const c = current();
  box.classList.toggle('hidden', !c);
  if (!c) return;
  const graded = gradingStarted();
  const stage = c.locked ? 'locked' : graded ? 'grading' : 'before';
  box.dataset.stage = stage;
  $('ctlStage').textContent = { before: 'قبل الرصد', grading: 'جاري رصد الدرجات', locked: 'النتيجة معتمدة 🔒' }[stage];
  let text = {
    before: 'يمكن لموظف الدراسات العليا إضافة الطلاب وحذفهم وإعادة رفع ملف Excel.',
    grading: 'بدأ الرصد: إضافة الطلاب وحذفهم وإعادة رفع ملف Excel أصبحت من صلاحية رئيس الكنترول ومدير النظام.',
    locked: 'الكنترول مغلق بعد اعتماد النتيجة' + (c.lockedBy ? ' (' + c.lockedBy + (fmtTime(c.lockedAt) ? ' — ' + fmtTime(c.lockedAt) : '') + ')' : '') + '. لا يمكن تعديل البيانات إلا بعد فك الاعتماد من مدير النظام.'
  }[stage];
  $('ctlStageText').textContent = text;
  $('lockBtn').classList.toggle('hidden', c.locked || !(role === 'chief' || role === 'admin'));
  $('unlockBtn').classList.toggle('hidden', !c.locked || !isAdmin);
}

async function setLocked(lock) {
  const c = current();
  if (!c) return;
  if (lock) {
    if (pending) { C.msg('انتظر حتى يكتمل حفظ التعديلات ثم أعد المحاولة.'); return; }
    if (C.rows.some(r => r.score === '')) {
      if (!confirm('توجد درجات غير مرصودة في هذا الكنترول. اعتماد النتيجة رغم ذلك؟')) return;
    }
    if (!confirm('اعتماد النتيجة النهائية لـ «' + label(c) + '»؟\nبعد الاعتماد يُغلق الكنترول ولا يمكن تعديل الدرجات أو الطلاب أو بيانات الكشف إلا بعد فك الاعتماد من مدير النظام.')) return;
  } else if (!confirm('فك اعتماد النتيجة وإعادة فتح «' + label(c) + '» للتعديل؟')) return;
  const batch = fb.writeBatch(db);
  batch.update(fb.doc(db, 'controls', c.id), lock
    ? { locked: true, lockedBy: me.email, lockedAt: fb.serverTimestamp(), ...stamp() }
    : { locked: false, lockedBy: '', lockedAt: null, ...stamp() });
  batch.set(fb.doc(fb.collection(db, 'controls', c.id, 'audit')), {
    action: lock ? 'lock' : 'unlock', rowId: '', name: '', course: '', from: '', to: '', count: 0,
    detail: lock ? 'اعتماد النتيجة النهائية وإغلاق الكنترول' : 'فك اعتماد النتيجة', by: me.email, at: fb.serverTimestamp()
  });
  try {
    await batch.commit();
    C.msg(lock ? 'تم اعتماد النتيجة النهائية وإغلاق الكنترول.' : 'تم فك الاعتماد؛ الكنترول مفتوح للتعديل.');
  } catch (e) { adminError(e); }
}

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
  adminUnsub.push(fb.onSnapshot(fb.doc(db, 'meta', 'lists'), snap => {
    const d = snap.exists() ? snap.data() : {};
    lists = {
      semesters: Array.isArray(d.semesters) ? d.semesters.map(String) : [...DEFAULT_LISTS.semesters],
      years: Array.isArray(d.years) ? d.years.map(String) : [...DEFAULT_LISTS.years]
    };
    drawLists();
  }, () => { lists = { ...DEFAULT_LISTS }; drawLists(); }));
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
  refreshPerms();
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
  const c = current();
  if (c && c.semester) C.settings.semester = c.semester;
  if (c && c.year) C.settings.year = c.year;
  C.settings.dean = C.settings.vice; // عميد المعهد هو نفسه وكيل المعهد في كل الكنترولات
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
  const canAdd = perms.addRows || (importing && perms.import);
  const canDelete = perms.deleteRows || (importing && perms.import);
  importing = false;
  for (const r of C.rows) {
    if (!r._id) {
      if (!canAdd) { denied = true; continue; }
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
    if (!canDelete) { denied = true; continue; }
    ops.push(['delete', fb.doc(db, ...ctlPath('rows', id))]);
    base.delete(id);
    audit.push({ action: 'delete', rowId: id, name: b.name, course: b.course, from: b.score });
  }
  // علامة «بدأ الرصد» على الكنترول: تُرفع مع أول درجة، ويعيدها رئيس الكنترول أو المدير إذا خلا الكنترول من الدرجات
  const c = current();
  if (c && ops.length) {
    let hasScore = false;
    for (const b of base.values()) if (b.score !== '') { hasScore = true; break; }
    if (hasScore && !c.graded && perms.scores) {
      ops.push(['update', fb.doc(db, 'controls', c.id), { graded: true, ...stamp() }]); c.graded = true;
    } else if (!hasScore && c.graded && (role === 'chief' || role === 'admin')) {
      ops.push(['update', fb.doc(db, 'controls', c.id), { graded: false, ...stamp() }]); c.graded = false;
    }
  }
  if (denied) {
    C.rows = rowsFromBase();
    C.render();
    const why = c && c.locked ? 'الكنترول مغلق بعد اعتماد النتيجة.'
      : role === 'gradstaff' && gradingStarted() ? 'بدأ رصد الدرجات؛ إضافة الطلاب وحذفهم من صلاحية رئيس الكنترول.'
      : 'صلاحية «' + ROLES[role] + '» لا تسمح بهذا الإجراء.';
    notifyAfter(why + ' تمت استعادة البيانات المحفوظة.', true);
  } else if (stripped) {
    C.render();
    notifyAfter('تم حفظ ' + stripped + ' تسجيل دون درجات؛ رصد الدرجات من صلاحيات عضو الكنترول ورئيس الكنترول ومدير النظام.');
  }
  if (ops.length) commit(ops, audit);
  refreshPerms();
}

function notifyAfter(text, replace = false) {
  setTimeout(() => {
    const cur = $('notice').classList.contains('hidden') ? '' : $('notice').textContent;
    C.msg(replace || !cur || cur === text ? text : cur + '\n' + text);
  }, 0);
}

function flushSettings() {
  if (!role || !perms.settings || !cid) return;
  const c = current();
  const s = C.settings, upd = {};
  for (const k of SETTING_KEYS) {
    if ((k === 'semester' && c && c.semester) || (k === 'year' && c && c.year)) continue; // يتبعان الكنترول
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
  const c = current();
  document.body.classList.toggle('ctl-locked', !!(c && c.locked));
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
  const c = current();
  for (const el of $('settingFields').querySelectorAll('[data-setting]')) {
    const fixed = (el.dataset.setting === 'semester' && c && c.semester) || (el.dataset.setting === 'year' && c && c.year);
    el.disabled = ro || !!fixed || el.dataset.setting === 'dean'; // العميد يتبع خانة الوكيل
    if (fixed) el.title = 'يتبع بيانات الكنترول؛ يُعدَّل من تبويب «المستخدمون والكنترولات».';
  }
}
window.afterDrawRows = afterDrawRows;
window.afterSetFields = afterSetFields;
window.cloudSave = cloudSave;

// يُستدعى من index.html بعد قراءة ملف الاستيراد وقبل استبدال البيانات
// ملف 4 أعمدة (بدون درجات): المدير، رئيس الكنترول، موظف الدراسات العليا (قبل الرصد)، عضو الكنترول
// ملف 5 أعمدة (بدرجات): المدير، رئيس الكنترول، عضو الكنترول
window.beforeImport = next => {
  if (!role || !cid) { C.msg('افتح كنترولًا أولًا ثم أعد الاستيراد.'); return false; }
  const c = current();
  if (!perms.import) {
    C.msg(c && c.locked ? 'الكنترول مغلق بعد اعتماد النتيجة؛ لا يمكن الاستيراد.'
      : role === 'gradstaff' && gradingStarted() ? 'بدأ رصد الدرجات؛ الاستيراد الآن من صلاحية رئيس الكنترول وعضو الكنترول ومدير النظام.'
      : 'صلاحية «' + ROLES[role] + '» لا تسمح بالاستيراد.');
    return false;
  }
  const scored = next.filter(r => r.score !== '').length;
  if (scored && !perms.scores) {
    C.msg('الملف فيه ' + scored + ' درجة (ملف 5 أعمدة). استيراد الدرجات من صلاحية مدير النظام ورئيس الكنترول وعضو الكنترول فقط.\nاحذف عمود الدرجة أو اترك خاناته فارغة، ثم أعد الاستيراد.');
    return false;
  }
  importing = true;
  setTimeout(() => { importing = false; }, 0); // إذا أُلغي الاستيراد عند سؤال الاستبدال
  return true;
};

// ملف Excel فارغ: شيت واحد اسمه Base بالأعمدة الخمسة
function downloadTemplate() {
  const c = current();
  const name = 'نموذج استيراد الطلاب' + (c ? ' - ' + c.name.replace(/^كنترول\s+/, '') : '') + '.xlsx';
  window.download(name.replace(/[\\/:*?"<>|]/g, '-'), buildXlsx(5, [], 30), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

// كشفا الكنترول التجريبي: بدون درجات (4 أعمدة) وبالدرجات (5 أعمدة)
function downloadDemo(cols) {
  const rows = demoRows().map(r => [r.id, r.name, r.dept, r.course, r.score].slice(0, cols));
  const name = cols === 5 ? 'كنترول تجريبي - كشف الطلاب بالدرجات.xlsx' : 'كنترول تجريبي - كشف الطلاب بدون درجات.xlsx';
  window.download(name, buildXlsx(cols, rows, 0), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

// يبني ملف XLSX فيه شيت واحد اسمه Base: صف العناوين ثم البيانات ثم صفوف فارغة بحدود
function buildXlsx(cols, data, blankRows) {
  const xe = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const heads = ['رقم الطالب', 'اسم الطالب', 'القسم', 'المقرر', 'الدرجة'].slice(0, cols);
  const widths = [14, 34, 46, 40, 10].slice(0, cols);
  const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const P = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const col = i => String.fromCharCode(65 + i);
  const headCells = heads.map((h, i) => `<c r="${col(i)}1" t="inlineStr" s="1"><is><t>${xe(h)}</t></is></c>`).join('');
  const dataRows = data.map((r, k) => `<row r="${k + 2}">${r.map((v, i) => `<c r="${col(i)}${k + 2}" t="inlineStr" s="2"><is><t>${xe(v)}</t></is></c>`).join('')}</row>`).join('');
  const bodyRows = dataRows + Array.from({ length: blankRows }, (_, j) => { const k = data.length + j; return `<row r="${k + 2}">${heads.map((_, i) => `<c r="${col(i)}${k + 2}" s="2"/>`).join('')}</row>`; }).join('');
  const files = {
    '[Content_Types].xml': `${decl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `${decl}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${decl}<workbook xmlns="${S}" xmlns:r="${R}"><sheets><sheet name="Base" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${decl}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${decl}<styleSheet xmlns="${S}"><fonts count="2"><font><sz val="12"/><name val="Arial"/></font><font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B1D3F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF9AA7B4"/></left><right style="thin"><color rgb="FF9AA7B4"/></right><top style="thin"><color rgb="FF9AA7B4"/></top><bottom style="thin"><color rgb="FF9AA7B4"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `${decl}<worksheet xmlns="${S}" xmlns:r="${R}"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1" ht="24" customHeight="1">${headCells}</row>${bodyRows}</sheetData></worksheet>`
  };
  return window.zip(files);
}

// ---------- لوحة الكنترول التجريبي ----------
const isDemo = c => !!c && c.name === DEMO_NAME;
let copySources = null;
async function loadCopySources() {
  const sel = $('demoCopyFrom');
  try {
    const snap = await fb.getDocs(fb.collection(db, 'controls'));
    const list = [];
    snap.forEach(d => { const c = controlFromDoc(d); if (!isDemo(c)) list.push(c); });
    list.sort((a, b) => label(a).localeCompare(label(b), 'ar'));
    copySources = list;
    sel.innerHTML = list.length ? list.map(c => `<option value="${esc(c.id)}">${esc(label(c))}</option>`).join('') : '<option value="">لا توجد كنترولات أخرى</option>';
  } catch (e) {
    console.error(e);
    sel.innerHTML = '<option value="">تعذر تحميل قائمة الكنترولات</option>';
  }
}
function drawDemoPanel() {
  const c = current(), show = isDemo(c);
  $('demoPanel').classList.toggle('hidden', !show);
  if (show && !copySources && db) loadCopySources();
}
async function copySettingsFrom(srcId) {
  if (!srcId) return;
  if (!perms.settings) { C.msg('استيراد إعدادات الكشف يحتاج صلاحية تعديل بيانات الكشف في الكنترول التجريبي.'); return; }
  const src = (copySources || []).find(c => c.id === srcId);
  try {
    const snap = await fb.getDoc(fb.doc(db, 'controls', srcId, 'meta', 'settings'));
    const d = snap.exists() ? snap.data() : {};
    const keys = ['institute', 'degree', 'members', 'head', 'vice', 'dean', 'order'];
    const picked = {};
    for (const k of keys) if (typeof d[k] === 'string') picked[k] = d[k];
    if (!Object.keys(picked).length) { C.msg('لا توجد إعدادات كشف محفوظة في «' + (src ? label(src) : srcId) + '».'); return; }
    if (!confirm('استبدال بيانات رأس وتذييل الكشف في الكنترول التجريبي ببيانات «' + (src ? label(src) : '') + '»؟\n(الفصل الدراسي والعام الجامعي يبقيان كما في الكنترول التجريبي)')) return;
    C.settings = { ...C.settings, ...picked };
    C.setFields();
    cloudSave();
    C.msg('تم استيراد إعدادات الكشف من «' + (src ? label(src) : '') + '»: ' + Object.keys(picked).length + ' بيانات. راجعها في تبويب «إعدادات الكشف».');
  } catch (e) { adminError(e); }
}

// ---------- إدارة الكنترولات والقوائم والمستخدمين (مدير النظام) ----------
const memberRoleOptions = sel => '<option value="">—</option>' + MEMBER_ROLES
  .map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${ROLES[k]}</option>`).join('');

let usersCache = [];
function drawUsers(snap) {
  usersCache = [];
  snap.forEach(d => usersCache.push({ email: d.id, ...d.data() }));
  usersCache.sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1) || a.email.localeCompare(b.email));
  drawUsersTable();
}

// اسم مختصر للكنترول في بطاقات المستخدمين: بدون كلمة «كنترول»، ومع الفصل والعام فقط إذا اختلفا بين الكنترولات
function shortLabel(c) {
  const name = c.name.replace(/^كنترول\s+/, '');
  const periods = new Set(controls.map(x => x.semester + '|' + x.year));
  if (periods.size <= 1) return name;
  const sem = (c.semester || '').replace(/^الفصل\s+/, '');
  const yr = (c.year || '').replace(/^20(\d\d)\/20(\d\d)$/, '$1/$2');
  return [name, [sem, yr].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}

function drawUsersTable() {
  if (!isAdmin || !me) return;
  $('userRows').innerHTML = usersCache.map(u => {
    const self = u.email === me.email, active = u.active !== false, admin = u.role === 'admin';
    const map = u.controls && typeof u.controls === 'object' ? u.controls : {};
    const ctls = admin
      ? '<div class="uc-all">مدير النظام: كل الصلاحيات في كل الكنترولات</div>'
      : '<div class="uc-ctls">' + (controls.map(c => `<label class="uc-ctl${map[c.id] ? ' on' : ''}" title="${esc(label(c))}"><span>${esc(shortLabel(c))}</span><select data-user-ctl="${esc(c.id)}" data-user="${esc(u.email)}">${memberRoleOptions(map[c.id])}</select></label>`).join('')
        || '<span class="muted">أنشئ كنترولًا أولًا.</span>') + '</div>';
    return `<div class="user-card${admin ? ' admin' : ''}${active ? '' : ' inactive'}"><div class="uc-head">
      <div class="uc-who"><b>${esc(u.name || '—')}${self ? ' <small class="muted" style="display:inline">(أنت)</small>' : ''}</b><small dir="ltr">${esc(u.email)}</small></div>
      <select data-user-type="${esc(u.email)}" ${self ? 'disabled' : ''} aria-label="نوع الحساب"><option value="member" ${admin ? '' : 'selected'}>مستخدم</option><option value="admin" ${admin ? 'selected' : ''}>مدير النظام</option></select>
      <span class="uc-state ${active ? 'good' : 'bad'}">${active ? 'مفعّل' : 'موقوف'}</span>
      <div class="uc-actions">${self ? '<small class="muted">يُعدَّل من Firebase Console</small>' :
        `<button data-user-toggle="${esc(u.email)}">${active ? 'إيقاف' : 'تفعيل'}</button><button class="danger" data-user-del="${esc(u.email)}">حذف</button>`}</div>
      </div>${ctls}</div>`;
  }).join('') || '<p class="muted">لا يوجد مستخدمون.</p>';
  $('newUserControl').innerHTML = controls.map(c => `<option value="${esc(c.id)}" ${c.id === cid ? 'selected' : ''}>${esc(label(c))}</option>`).join('')
    || '<option value="">أنشئ كنترولًا أولًا</option>';
}

function stageLabel(c) {
  return c.locked ? '<span class="stage-chip locked">النتيجة معتمدة 🔒</span>'
    : c.graded ? '<span class="stage-chip grading">جاري الرصد</span>'
    : '<span class="stage-chip before">قبل الرصد</span>';
}

function drawControlsAdmin() {
  if (!isAdmin) return;
  $('controlRows').innerHTML = controls.map(c => `<tr${c.id === cid ? ' class="current"' : ''}>
    <td>${esc(c.name)}${c.id === cid ? ' <small class="muted">(المفتوح حاليًا)</small>' : ''}</td><td>${esc(c.semester || '—')}</td><td>${esc(c.year || '—')}</td><td>${stageLabel(c)}</td>
    <td><button data-ctl-open="${esc(c.id)}">فتح</button> <button data-ctl-edit="${esc(c.id)}">تعديل</button> <button class="danger" data-ctl-del="${esc(c.id)}">حذف</button></td></tr>`).join('')
    || '<tr><td colspan="5">لا يوجد أي كنترول. أضف الكنترول الأول من النموذج أعلاه، أو أنشئ كنترولات قرار التشكيل.</td></tr>';
  $('seedDemo').classList.toggle('hidden', controls.some(c => c.name === DEMO_NAME));
  const missing = DECREE_CONTROLS.filter(d => !controls.some(c => c.name === d.name && c.semester === DECREE_SEMESTER && c.year === DECREE_YEAR));
  $('seedControls').classList.toggle('hidden', !missing.length);
  $('seedControls').textContent = 'إنشاء كنترولات قرار التشكيل (' + missing.length + ') — ' + DECREE_SEMESTER + ' ' + DECREE_YEAR;
}

function fillSelect(sel, values, keep) {
  const v = keep ?? sel.value;
  const all = [...values];
  if (v && !all.includes(v)) all.push(v);
  sel.innerHTML = all.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  if (v) sel.value = v;
}

function drawLists() {
  fillSelect($('ctlSemester'), lists.semesters);
  fillSelect($('ctlYear'), lists.years);
  updateFullName();
  if (!isAdmin) return;
  const chips = (kind, arr) => arr.map((v, i) => `<li><span>${esc(v)}</span><button type="button" data-list="${kind}" data-edit-i="${i}" title="تعديل">✎</button><button type="button" class="danger" data-list="${kind}" data-del-i="${i}" title="حذف">✕</button></li>`).join('')
    || '<li class="muted">القائمة فارغة</li>';
  $('semesterList').innerHTML = chips('semesters', lists.semesters);
  $('yearList').innerHTML = chips('years', lists.years);
}

async function saveLists(next) {
  await fb.setDoc(fb.doc(db, 'meta', 'lists'), { semesters: next.semesters, years: next.years, ...stamp() });
}

function updateFullName() {
  const f = $('controlForm');
  if (!f) return;
  const name = f.elements.name.value.trim();
  $('ctlFullName').textContent = name ? 'الاسم الكامل للكنترول: ' + [name, f.elements.semester.value, f.elements.year.value].filter(Boolean).join(' – ') : '';
}

const AUDIT_NAMES = { add: 'إضافة تسجيل', edit: 'تعديل بيانات', score: 'رصد درجة', delete: 'حذف تسجيل', bulk: 'عملية جماعية', settings: 'إعدادات الكشف', lock: 'اعتماد النتيجة', unlock: 'فك الاعتماد' };
function drawAudit(snap) {
  const out = [];
  snap.forEach(d => {
    const a = d.data();
    out.push(`<tr><td>${esc(fmtTime(a.at) || '…')}</td><td dir="ltr">${esc(a.by)}</td><td>${esc(AUDIT_NAMES[a.action] || a.action)}${a.detail ? '<br><small class="muted">' + esc(a.detail) + '</small>' : ''}</td><td>${esc(a.name)}</td><td>${esc(a.course)}</td><td>${esc(a.from)}</td><td>${esc(a.to)}</td></tr>`);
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

async function createControl({ name, semester, year, degree, head, members }) {
  name = String(name || '').trim().slice(0, 120);
  if (!name) throw Error('اكتب اسم الكنترول');
  if (!semester || !year) throw Error('اختر الفصل الدراسي والعام الجامعي');
  if (controls.some(c => c.name === name && c.semester === semester && c.year === year)) throw Error('يوجد كنترول بنفس الاسم والفصل والعام');
  const ref = fb.doc(fb.collection(db, 'controls'));
  await fb.setDoc(ref, { name, semester, year, graded: false, locked: false, ...stamp() });
  const s = { semester, year };
  if (degree) s.degree = String(degree).trim();
  if (head) s.head = String(head).trim();
  if (members) s.members = String(members).split('\n').map(x => x.trim()).filter(Boolean).join('\n');
  await fb.setDoc(fb.doc(db, 'controls', ref.id, 'meta', 'settings'), { ...s, ...stamp() });
  return ref.id;
}

async function deleteControl(id) {
  const c = controls.find(x => x.id === id);
  if (!c) return;
  const rows = await fb.getDocs(fb.collection(db, 'controls', id, 'rows'));
  const n = rows.size;
  if (n) {
    if (!confirm('«' + label(c) + '» يحتوي على ' + n + ' تسجيل.\nهل حفظت نسخة احتياطية منه؟ سيتم حذف الكنترول وكل تسجيلاته نهائيًا.')) return;
    if (prompt('للتأكيد اكتب كلمة: حذف') !== 'حذف') { C.msg('لم يتم الحذف.'); return; }
  } else if (!confirm('حذف الكنترول «' + label(c) + '» وإلغاء تعيين جميع المستخدمين فيه؟')) return;
  if (c.locked) await fb.updateDoc(fb.doc(db, 'controls', id), { locked: false, lockedBy: '', lockedAt: null, ...stamp() });
  const refs = []; rows.forEach(d => refs.push(d.ref));
  for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
    const batch = fb.writeBatch(db);
    for (const r of refs.slice(i, i + BATCH_LIMIT)) batch.delete(r);
    await batch.commit();
  }
  for (const u of usersCache) {
    if (u.email !== me.email && u.controls && u.controls[id]) {
      const next = { ...u.controls }; delete next[id];
      await saveUser(u.email, { controls: next });
    }
  }
  await fb.deleteDoc(fb.doc(db, 'controls', id, 'meta', 'settings')).catch(() => {});
  await fb.deleteDoc(fb.doc(db, 'controls', id));
  C.msg('تم حذف الكنترول «' + label(c) + '»' + (n ? ' و' + n + ' تسجيل' : '') + '.');
}

function startEdit(id) {
  const c = controls.find(x => x.id === id);
  const f = $('controlForm');
  if (!c) return;
  editingControl = id;
  f.elements.name.value = c.name;
  fillSelect(f.elements.semester, lists.semesters, c.semester);
  fillSelect(f.elements.year, lists.years, c.year);
  document.body.classList.add('editing-control');
  $('ctlSubmit').textContent = 'حفظ تعديل الكنترول';
  $('ctlCancel').classList.remove('hidden');
  updateFullName();
  f.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function endEdit() {
  editingControl = null;
  $('controlForm').reset();
  drawLists();
  document.body.classList.remove('editing-control');
  $('ctlSubmit').textContent = 'إنشاء كنترول';
  $('ctlCancel').classList.add('hidden');
  updateFullName();
}

function bindUI() {
  $('googleSignIn').onclick = signIn;
  $('gateSignOut').onclick = () => fb && fb.signOut(auth);
  $('signOut').onclick = () => {
    if (pending && !confirm('توجد تعديلات لم يكتمل حفظها بعد. تسجيل الخروج الآن؟')) return;
    fb.signOut(auth);
  };
  $('controlSelect').onchange = e => selectControl(e.target.value);
  // أزرار أسفل سجل الرصد: استيراد ملف Excel وحذف البيانات المستوردة
  $('entryImport').onclick = () => {
    if (!perms.import) { C.msg('لا تملك صلاحية الاستيراد في هذه المرحلة.'); return; }
    $('importFile').click();
  };
  $('entryTemplate').onclick = downloadTemplate;
  $('dataTemplate').onclick = downloadTemplate;
  $('entryClear').onclick = () => {
    if (!perms.deleteRows) { C.msg('لا تملك صلاحية حذف البيانات في هذه المرحلة.'); return; }
    const n = C.rows.length;
    if (!n) { C.msg('لا توجد بيانات لحذفها في هذا الكنترول.'); return; }
    const students = new Set(C.rows.map(r => r.dept + '\u0001' + r.name)).size;
    const scored = C.rows.filter(r => r.score !== '').length;
    const c = current();
    if (!confirm('سيتم حذف جميع البيانات المستوردة من «' + label(c) + '»:\n• ' + n + ' تسجيل لـ ' + students + ' طالب'
      + (scored ? '\n• منها ' + scored + ' درجة مرصودة ستُحذف أيضًا' : '')
      + '\n\nهل حفظت نسخة احتياطية JSON من تبويب «الاستيراد والنسخ الاحتياطي»؟ متابعة الحذف؟')) return;
    if (scored && !confirm('تأكيد أخير: حذف ' + n + ' تسجيل بما فيها ' + scored + ' درجة مرصودة؟ لا يمكن التراجع إلا من النسخة الاحتياطية.')) return;
    C.rows = [];
    cloudSave();
    C.render();
    C.msg('تم حذف ' + n + ' تسجيل من الكنترول. يمكنك الآن استيراد ملف Excel جديد.');
  };
  $('lockBtn').onclick = () => setLocked(true);
  $('unlockBtn').onclick = () => setLocked(false);

  fillSelect($('ctlSemester'), lists.semesters);
  fillSelect($('ctlYear'), lists.years);
  $('controlForm').oninput = updateFullName;
  $('controlForm').onchange = updateFullName;
  $('ctlCancel').onclick = endEdit;
  $('controlForm').onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      if (editingControl) {
        const name = String(v.name || '').trim().slice(0, 120);
        if (!name) throw Error('اكتب اسم الكنترول');
        if (controls.some(c => c.id !== editingControl && c.name === name && c.semester === v.semester && c.year === v.year)) throw Error('يوجد كنترول بنفس الاسم والفصل والعام');
        await fb.updateDoc(fb.doc(db, 'controls', editingControl), { name, semester: v.semester, year: v.year, ...stamp() });
        endEdit();
        C.msg('تم حفظ تعديل الكنترول.');
        return;
      }
      const id = await createControl(v);
      endEdit();
      C.msg('تم إنشاء الكنترول. حدّد المستخدمين وصلاحياتهم فيه من الجدول أدناه.');
      if (!cid) selectControl(id);
    } catch (err) { adminError(err); }
  };
  $('seedControls').onclick = async () => {
    const missing = DECREE_CONTROLS.filter(d => !controls.some(c => c.name === d.name && c.semester === DECREE_SEMESTER && c.year === DECREE_YEAR));
    if (!missing.length) return;
    if (!confirm('سيتم إنشاء ' + missing.length + ' كنترول للفصل الخريفي 2026/2027 من قرار التشكيل:\n• ' + missing.map(d => d.name).join('\n• ') + '\n\nمع رئيس وأعضاء كل كنترول في بيانات رأس وتذييل الكشف. متابعة؟')) return;
    try {
      for (const d of missing) await createControl({ ...d, semester: DECREE_SEMESTER, year: DECREE_YEAR, members: d.members.join('\n') });
      C.msg('تم إنشاء ' + missing.length + ' كنترول. عيّن المستخدمين وصلاحياتهم في كل كنترول من الجدول أدناه.');
    } catch (err) { adminError(err); }
  };
  $('seedDemo').onclick = async () => {
    if (controls.some(c => c.name === DEMO_NAME)) return;
    if (!confirm('سيتم إنشاء «' + DEMO_NAME + ' – ' + DECREE_SEMESTER + ' – ' + DECREE_YEAR + '» فارغًا للتدريب.\n'
      + 'بداخله تجد كشفين جاهزين للتنزيل ببيانات وهمية (' + DEMO_STUDENTS.length + ' طالبًا، ' + demoRows().length + ' تسجيلًا): بدون درجات وبالدرجات،\n'
      + 'ويمكن استيراد إعدادات الكشف من أي كنترول موجود.\n\nعيّن المتدربين فيه من جدول المستخدمين. متابعة؟')) return;
    try {
      const id = await createControl({ name: DEMO_NAME, semester: DECREE_SEMESTER, year: DECREE_YEAR, ...DEMO_SETTINGS });
      selectControl(id);
      $('nav').querySelector('[data-tab="entry"]').click();
      C.msg('تم إنشاء «' + DEMO_NAME + '» وفتحه. ابدأ من لوحة التدريب أعلى صفحة الرصد.');
    } catch (err) { adminError(err); }
  };
  $('demoDl4').onclick = () => downloadDemo(4);
  $('demoDl5').onclick = () => downloadDemo(5);
  $('demoCopyBtn').onclick = () => copySettingsFrom($('demoCopyFrom').value);
  $('controlRows').onclick = async e => {
    const d = e.target.dataset;
    try {
      if (d.ctlOpen) { selectControl(d.ctlOpen); $('nav').querySelector('[data-tab="entry"]').click(); }
      if (d.ctlEdit) startEdit(d.ctlEdit);
      if (d.ctlDel) await deleteControl(d.ctlDel);
    } catch (err) { adminError(err); }
  };

  const addTo = kind => async e => {
    e.preventDefault();
    const v = e.target.elements.v.value.trim();
    if (!v) return;
    if (kind === 'years' && !/^\d{4}\/\d{4}$/.test(v)) { C.msg('اكتب العام الجامعي بالصيغة 2028/2029'); return; }
    if (lists[kind].includes(v)) { C.msg('القيمة موجودة بالفعل'); return; }
    const next = { ...lists, [kind]: [...lists[kind], v] };
    if (kind === 'years') next.years.sort();
    try { await saveLists(next); e.target.reset(); } catch (err) { adminError(err); }
  };
  $('semesterForm').onsubmit = addTo('semesters');
  $('yearForm').onsubmit = addTo('years');
  const listClick = async e => {
    const d = e.target.dataset;
    if (!d.list) return;
    const kind = d.list, arr = [...lists[kind]];
    try {
      if (d.editI !== undefined) {
        const old = arr[+d.editI];
        const v = prompt('تعديل القيمة', old);
        if (!v || !v.trim() || v.trim() === old) return;
        if (kind === 'years' && !/^\d{4}\/\d{4}$/.test(v.trim())) { C.msg('اكتب العام الجامعي بالصيغة 2028/2029'); return; }
        arr[+d.editI] = v.trim();
        await saveLists({ ...lists, [kind]: arr });
      }
      if (d.delI !== undefined) {
        const old = arr[+d.delI];
        if (!confirm('حذف «' + old + '» من القائمة؟ (لا يؤثر على الكنترولات الموجودة)')) return;
        arr.splice(+d.delI, 1);
        await saveLists({ ...lists, [kind]: arr });
      }
    } catch (err) { adminError(err); }
  };
  $('semesterList').onclick = listClick;
  $('yearList').onclick = listClick;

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
        : 'تم حفظ ' + email + ' بصلاحية ' + ROLES[v.role] + ' في ' + (c ? label(c) : 'الكنترول') + '.');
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
