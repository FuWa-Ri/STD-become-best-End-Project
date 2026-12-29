/**
 * STDinternship — Core Application Logic (Supabase-backed)
 */
const ROLE = { student: 'นักเรียน / ผู้ฝึกงาน', teacher: 'อาจารย์นิเทศก์', admin: 'ผู้ดูแลระบบ' };
const THEME_KEY = 'internflow_theme';
const BUCKET = 'internship-files';
const TARGET_HOURS = 320;

const cfg = window.STD_SUPABASE_CONFIG || {};
// ต้องอ่าน URL ก่อนที่ Supabase จะล้างค่าในลิงก์จากอีเมล
let isRecovery = /[?&]recovery=1|type=recovery/.test(location.search + location.hash);
const linkFailed = /error_code=|error=access_denied/.test(location.search + location.hash);
const db = window.supabase.createClient(cfg.url, cfg.publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

// Local state mirrored from Supabase
const state = {
  authUser: null,
  profile: null,
  profiles: [],
  logs: [],
  reports: [],
  departments: []
};

// Utility Helpers
const $ = (s, p = document) => p.querySelector(s);
const $$ = (s, p = document) => [...p.querySelectorAll(s)];
const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const esc = s => { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; };
const formatDate = d => d ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium' }).format(new Date(`${d}T00:00:00`)) : '';
const safeUrl = u => { try { const r = String(u || '').trim(); return r ? new URL(/^https?:\/\//i.test(r) ? r : `https://${r}`).href : ''; } catch { return ''; } };
const today = () => localISO(new Date());
const localISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// การลาเก็บในตาราง logs เดิม: ชั่วโมงเป็น 0 และช่องแผนกเป็นประเภทการลา
const LEAVE_TYPES = ['ลาป่วย', 'ลากิจ'];
const isLeave = l => LEAVE_TYPES.includes(l.location) && !Number(l.hours);
const hoursOf = l => isLeave(l) ? 0 : Number(l.hours) || 8;
const sumHours = ls => ls.reduce((s, l) => s + hoursOf(l), 0);
const currentUser = () => state.profile;
const departments = () => state.departments;
const userFor = id => state.profiles.find(u => u.id === id);

// Toast & Theme
let toastTimer;
function toast(msg, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

const SVG_ATTR = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICON_SUN = `<svg ${SVG_ATTR}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
const ICON_MOON = `<svg ${SVG_ATTR}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`;

function setTheme(theme) {
  document.body.classList.toggle('light', theme === 'light');
  localStorage.setItem(THEME_KEY, theme);
  const icon = theme === 'light' ? ICON_MOON : ICON_SUN;
  ['#theme-toggle', '#auth-theme-toggle'].forEach(sel => { const b = $(sel); if (b) { b.innerHTML = icon; b.setAttribute('aria-pressed', String(theme === 'light')); } });
}

const initials = name => (name || '').trim().split(/\s+/).slice(0, 2).map(v => v[0]).join('').toUpperCase() || '?';

// Data mapping (DB snake_case -> app camelCase)
function mapProfile(p) {
  return {
    id: p.id, email: p.email || '', name: p.name || '', department: p.department || '',
    role: p.role || 'student', workplace: p.workplace || '', workplaceMap: p.workplace_map || '',
    avatar: p.avatar_url || '', createdAt: p.created_at || new Date().toISOString()
  };
}
function mapLog(l) {
  return {
    id: l.id, userId: l.user_id, date: l.date, hours: Number(l.hours),
    location: l.location || '', detail: l.detail || '', image: l.image_url || '', createdAt: l.created_at
  };
}
function mapReport(r) {
  return {
    id: r.id, userId: r.user_id, week: String(r.week), summary: r.summary || '', link: r.link || '',
    status: r.status || 'pending', feedback: r.feedback || '', submittedAt: r.submitted_at || new Date().toISOString()
  };
}

// Auth and data loading
async function loadDepartments() {
  const { data, error } = await db.from('departments').select('name').order('name');
  if (error) throw error;
  state.departments = (data || []).map(d => d.name);
}

async function loadProfiles() {
  const { data, error } = await db.from('profiles').select('*').order('created_at', { ascending: true });
  if (error) throw error;
  state.profiles = (data || []).map(mapProfile);
  state.profile = state.profiles.find(p => p.id === state.authUser?.id) || null;
}

async function loadReports() {
  const { data, error } = await db.from('reports').select('*').order('submitted_at', { ascending: false });
  if (error) throw error;
  state.reports = (data || []).map(mapReport);
}

async function loadLogs() {
  const { data, error } = await db.from('logs').select('*').order('date', { ascending: false });
  if (error) throw error;
  state.logs = (data || []).map(mapLog);
}

async function loadData() {
  await loadDepartments();
  await loadProfiles();
  if (!state.profile) return;
  await Promise.all([loadLogs(), loadReports(), loadPeriod()]);
}

async function refreshData() {
  if (!state.profile) return loadData();
  await Promise.all([loadLogs(), loadReports(), loadProfiles()]);
}

function showAuth() {
  $('#app-screen').classList.add('hidden');
  $('#auth-screen').classList.remove('hidden');
}

async function enterApp() {
  const { data: { session } } = await db.auth.getSession();
  if (!session?.user) return showAuth();
  state.authUser = session.user;
  try {
    await loadData();
  } catch (err) {
    console.error(err);
    toast('โหลดข้อมูลไม่สำเร็จ: ' + (err.message || 'unknown error'), 6000);
    return showAuth();
  }
  if (!state.profile) {
    toast('ไม่พบบัญชีผู้ใช้ในระบบ กรุณาติดต่อผู้ดูแลระบบ');
    await db.auth.signOut();
    showAuth();
    return;
  }
  $('#auth-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');
  showApp();
}

// Auth Controls
function switchAuthTab(tab) {
  const card = $('.cinematic-card');
  const next = $(`#${tab}-panel`);
  const changed = next?.classList.contains('hidden');
  const from = card?.offsetHeight; // วัดก่อนยกเลิก เพื่อให้กดสลับรัวๆ แล้วไม่กระตุก
  ['login', 'register', 'forgot', 'reset'].forEach(name => $(`#${name}-panel`)?.classList.toggle('hidden', tab !== name));
  $('.auth-tabs')?.classList.toggle('hidden', tab === 'reset');
  $$('[data-auth-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.authTab === tab));

  if (!changed || !card?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  card.getAnimations().forEach(a => a.cancel());
  const to = card.offsetHeight;
  card.animate(
    [{ height: `${from}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }],
    { duration: 350, easing: 'cubic-bezier(.4, 0, .2, 1)' }
  );
  next.animate(
    [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
    { duration: 250, delay: 100, easing: 'ease-out', fill: 'backwards' }
  );
}

function renderDepartmentOptions() {
  const sel = $('#register-department');
  if (sel) sel.innerHTML = '<option value="">เลือกแผนกวิชา / สาขา</option>' + departments().map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
}

$$('[data-auth-tab]').forEach(btn => btn.addEventListener('click', () => switchAuthTab(btn.dataset.authTab)));
$$('[data-auth-jump]').forEach(btn => btn.addEventListener('click', () => switchAuthTab(btn.dataset.authJump)));
$('#auth-theme-toggle')?.addEventListener('click', () => setTheme(document.body.classList.contains('light') ? 'dark' : 'light'));
// ขนาดตัวอักษร: จำค่าที่เลือกไว้ในเครื่อง
function setFontSize(size) {
  if (!['100', '112.5', '125'].includes(size)) size = '100';
  document.documentElement.style.fontSize = `${size}%`;
  $$('[data-font]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.font === size)));
  try { localStorage.setItem('std-font-size', size); } catch {}
}
$$('[data-font]').forEach(b => b.addEventListener('click', () => setFontSize(b.dataset.font)));
let savedFontSize = '100';
try { savedFontSize = localStorage.getItem('std-font-size') || '100'; } catch {}
setFontSize(savedFontSize);

$('#landing-scroll-top')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

// Password Toggle
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-password-toggle]');
  if (!btn) return;
  const input = $(`#${btn.dataset.passwordToggle}`);
  input.type = input.type === 'password' ? 'text' : 'password';
  btn.setAttribute('aria-label', input.type === 'password' ? 'แสดงรหัสผ่าน' : 'ซ่อนรหัสผ่าน');
});

// Remember emails previously used on this device for login suggestions.
const RECENT_EMAILS_KEY = 'internflow_recent_emails';
const readRecentEmails = () => { try { return JSON.parse(localStorage.getItem(RECENT_EMAILS_KEY)) || []; } catch { return []; } };
function rememberEmail(email) {
  if (!email) return;
  const list = readRecentEmails().filter(e => e !== email);
  list.unshift(email);
  try { localStorage.setItem(RECENT_EMAILS_KEY, JSON.stringify(list.slice(0, 6))); } catch {}
  renderEmailSuggestions();
}
function renderEmailSuggestions() {
  const dl = $('#login-email-suggestions');
  if (!dl) return;
  dl.innerHTML = readRecentEmails().map(e => `<option value="${esc(e)}"></option>`).join('');
}
renderEmailSuggestions();

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter || $('#login-form button[type=submit]');
  const email = $('#login-email').value.trim().toLowerCase();
  const password = $('#login-password').value;
  btn.disabled = true;
  const { error } = await db.auth.signInWithPassword({ email, password });
  btn.disabled = false;
  if (error) return toast('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  rememberEmail(email);
  await enterApp();
});

// ลืมรหัสผ่าน
$$('[data-auth-jump-to]').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.authJumpTo === 'forgot') $('#forgot-email').value = $('#login-email').value;
  switchAuthTab(b.dataset.authJumpTo);
}));
$('#forgot-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.target.querySelector('[type=submit]');
  btn.disabled = true;
  const { error } = await db.auth.resetPasswordForEmail($('#forgot-email').value.trim().toLowerCase(), {
    redirectTo: `${location.origin}${location.pathname}?recovery=1`
  });
  btn.disabled = false;
  if (error) { console.error(error); return toast('ส่งอีเมลไม่สำเร็จ กรุณารอสักครู่แล้วลองใหม่', 6000); }
  toast('ถ้าอีเมลนี้มีบัญชี ระบบจะส่งลิงก์ให้ กรุณาตรวจกล่องจดหมายและจดหมายขยะ', 8000);
  switchAuthTab('login');
});
$('#reset-form').addEventListener('submit', async e => {
  e.preventDefault();
  const password = $('#reset-password').value;
  if (password !== $('#reset-confirm').value) return toast('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
  const btn = e.target.querySelector('[type=submit]');
  btn.disabled = true;
  const { error } = await db.auth.updateUser({ password });
  btn.disabled = false;
  if (error) { console.error(error); return toast('เปลี่ยนรหัสผ่านไม่สำเร็จ ลองใช้รหัสอื่นหรือขอลิงก์ใหม่', 6000); }
  isRecovery = false;
  history.replaceState(null, '', location.pathname);
  e.target.reset();
  await db.auth.signOut();
  switchAuthTab('login');
  toast('ตั้งรหัสผ่านใหม่แล้ว กรุณาเข้าสู่ระบบ', 6000);
});

$('#register-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter || $('#register-form button[type=submit]');
  const email = $('#register-email').value.trim().toLowerCase();
  const password = $('#register-password').value;
  const name = $('#register-name').value.trim();
  const department = $('#register-department').value;
  if (!department) return toast('กรุณาเลือกแผนกวิชา / สาขา');
  btn.disabled = true;
  const { data, error } = await db.auth.signUp({ email, password, options: { data: { name, department } } });
  btn.disabled = false;
  if (error) {
    if (/already registered|already been registered/i.test(error.message)) return toast('อีเมลนี้ถูกใช้งานแล้ว');
    return toast('สมัครไม่สำเร็จ: ' + error.message);
  }
  if (!data.session) {
    $('#register-form').reset();
    rememberEmail(email);
    switchAuthTab('login');
    toast('สมัครสำเร็จ กรุณาคลิก link ยืนยันอีเมลก่อนเข้าสู่ระบบ', 6000);
    return;
  }
  rememberEmail(email);
  await enterApp();
  toast('สร้างบัญชีสำเร็จแล้ว');
});

$('#logout-button').addEventListener('click', async () => {
  await db.auth.signOut();
  state.authUser = null; state.profile = null; state.profiles = []; state.logs = []; state.reports = [];
  showAuth();
  $('#login-form').reset(); switchAuthTab('login');
});

$('.user-menu')?.addEventListener('click', () => { activeView = 'settings'; renderNav(); renderView(); });
$('#theme-toggle').addEventListener('click', () => setTheme(document.body.classList.contains('light') ? 'dark' : 'light'));

// Navigation Icons & Menu Definitions
const svg = p => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  home: svg('<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>'),
  daily: svg('<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>'),
  reports: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>'),
  review: svg('<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>'),
  logs: svg('<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>'),
  users: svg('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  departments: svg('<rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><line x1="9" y1="22" x2="9" y2="22.01"/><line x1="15" y1="22" x2="15" y2="22.01"/><line x1="9" y1="6" x2="9" y2="6.01"/><line x1="15" y1="6" x2="15" y2="6.01"/><line x1="9" y1="10" x2="9" y2="10.01"/><line x1="15" y1="10" x2="15" y2="10.01"/><line x1="9" y1="14" x2="9" y2="14.01"/><line x1="15" y1="14" x2="15" y2="14.01"/><line x1="9" y1="18" x2="9" y2="18.01"/><line x1="15" y1="18" x2="15" y2="18.01"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>')
};

const menus = {
  student: [['home', ICONS.home, 'ภาพรวม'], ['daily', ICONS.daily, 'บันทึกงานประจำวัน'], ['reports', ICONS.reports, 'รายงานประจำสัปดาห์'], ['settings', ICONS.settings, 'ตั้งค่าบัญชี']],
  teacher: [['home', ICONS.home, 'ภาพรวม'], ['review', ICONS.review, 'ตรวจรายงานนักเรียน'], ['logs', ICONS.logs, 'บันทึกงานนักเรียน'], ['settings', ICONS.settings, 'ตั้งค่าบัญชี']],
  admin: [['home', ICONS.home, 'ภาพรวมระบบ'], ['review', ICONS.review, 'จัดการรายงาน'], ['logs', ICONS.logs, 'บันทึกงานทั้งหมด'], ['users', ICONS.users, 'จัดการบัญชี'], ['departments', ICONS.departments, 'จัดการแผนกวิชา'], ['settings', ICONS.settings, 'ตั้งค่าบัญชี']]
};

const pageInfo = {
  home: ['ภาพรวมการฝึกงาน', 'ติดตามข้อมูลและสถานะล่าสุดได้ในที่เดียว'],
  daily: ['บันทึกงานประจำวัน', 'บันทึกภารกิจของคุณในแต่ละวัน'],
  reports: ['รายงานประจำสัปดาห์', 'ส่งรายงานและติดตามผลการตรวจ'],
  review: ['ตรวจรายงานนักเรียน', 'ให้ความเห็น อนุมัติ หรือส่งกลับเพื่อแก้ไข'],
  logs: ['บันทึกงานทั้งหมด', 'ดูแลและจัดการข้อมูลการปฏิบัติงานทุกบัญชี'],
  users: ['จัดการบัญชีผู้ใช้งาน', 'กำหนดบทบาทและดูแลสิทธิ์ในระบบ'],
  departments: ['จัดการแผนกวิชา', 'เพิ่ม ลบ และติดตามจำนวนผู้ใช้งานในแต่ละแผนก'],
  settings: ['ตั้งค่าบัญชี', 'อัปเดตข้อมูลโปรไฟล์และความปลอดภัยของบัญชี']
};

let activeView = 'home';
function showApp() {
  const user = currentUser();
  if (!user) { showAuth(); return; }
  $('#user-name').textContent = user.name;
  $('#user-avatar').innerHTML = user.avatar ? `<img src="${user.avatar}" alt="รูปโปรไฟล์">` : initials(user.name);
  $('#current-role').textContent = user.department ? `${ROLE[user.role]} · ${user.department}` : ROLE[user.role];
  activeView = 'home'; renderNav(); renderView();
}

function renderNav() {
  const user = currentUser();
  if (!user) return;
  $('#sidebar').innerHTML = menus[user.role].map(([id, icon, lbl]) => `<button class="nav-btn ${id === activeView ? 'active' : ''}" data-view="${id}"><span class="nav-icon">${icon}</span><span>${lbl}</span></button>`).join('');
  $$('[data-view]').forEach(btn => btn.addEventListener('click', () => { activeView = btn.dataset.view; renderNav(); renderView(); }));
}

function renderView() {
  const [title, sub] = pageInfo[activeView];
  $('#page-title').textContent = title; $('#page-subtitle').textContent = sub;
  const followUp = activeView === 'home' && currentUser().role !== 'student' ? followUpHTML() : '';
  $('#content').innerHTML = `<div class="view">${followUp}${views[activeView]()}</div>`;
  bindView();
}

// Ring / donut chart (SVG)
function ringChart(segments, total, centerBig, centerSmall, label) {
  const sum = segments.reduce((s, x) => s + x.value, 0);
  const full = total || sum;
  const multi = segments.filter(x => x.value > 0).length > 1;
  let acc = 0;
  const arcs = full > 0 ? segments.filter(x => x.value > 0).map(x => {
    const len = Math.max(0, Math.min(100 - acc, (x.value / full) * 100));
    const draw = multi ? Math.max(0, len - 1.2) : len;
    const arc = `<circle class="ring-seg ${x.cls}" cx="50" cy="50" r="42" pathLength="100" stroke-dasharray="${draw} ${100 - draw}" stroke-dashoffset="${-acc}"></circle>`;
    acc += len; return arc;
  }).join('') : '';
  return `<div class="ring" role="img" aria-label="${esc(label)}">
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring-track" cx="50" cy="50" r="42" pathLength="100"></circle>${arcs}</svg>
    <div class="ring-center"><strong>${centerBig}</strong><span>${centerSmall}</span></div>
  </div>`;
}
function ringLegend(items) {
  return `<ul class="ring-legend">${items.map(i => `<li><i class="dot ${i.cls}"></i><span>${i.label}</span><strong>${i.value}</strong></li>`).join('')}</ul>`;
}
function reportStatusCounts(reports) {
  return [
    { cls: 'seg-success', label: 'อนุมัติแล้ว', value: reports.filter(r => r.status === 'approved').length },
    { cls: 'seg-warning', label: 'รอตรวจ', value: reports.filter(r => r.status !== 'approved' && r.status !== 'revision').length },
    { cls: 'seg-danger', label: 'ส่งกลับให้แก้ไข', value: reports.filter(r => r.status === 'revision').length }
  ];
}
function reportDonutCard(reports, title) {
  const st = reportStatusCounts(reports), n = reports.length, ok = st[0].value;
  const label = `${title}: ` + st.map(s => `${s.label} ${s.value}`).join(', ');
  return `<div class="card ring-card">
    <h2>${title}</h2>
    <div class="ring-body">
      ${ringChart(st, 0, n, 'รายงานทั้งหมด', label)}
      <div class="ring-side">${n ? ringLegend(st) : '<p class="card-subtitle">ยังไม่มีรายงานที่ส่งเข้ามา</p>'}${n ? `<p class="ring-note">อนุมัติแล้ว ${Math.round(ok / n * 100)}%</p>` : ''}</div>
    </div>
  </div>`;
}

// Overview helpers
function welcomeCard(user, text, cta) {
  const h = new Date().getHours();
  const hello = h < 12 ? 'สวัสดีตอนเช้า' : h < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
  const first = (user.name || '').trim().split(/\s+/)[0] || 'คุณ';
  const date = new Intl.DateTimeFormat('th-TH', { dateStyle: 'full' }).format(new Date());
  return `<div class="card welcome">
    <div class="welcome-text"><span class="welcome-date">${esc(date)}</span><h2>${hello}, ${esc(first)}</h2><p>${text}</p></div>
    ${cta ? `<button class="btn ${cta.primary ? 'btn-primary' : 'btn-outline'}" data-go="${cta.go}">${cta.label}</button>` : ''}
  </div>`;
}

function weekBarsCard(logs) {
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (6 - i)); return d; });
  const data = days.map(d => ({ d, iso: localISO(d), hours: sumHours(logs.filter(l => l.date === localISO(d))) }));
  const max = Math.max(8, ...data.map(x => x.hours)), total = data.reduce((s, x) => s + x.hours, 0);
  const label = 'ชั่วโมงฝึกงาน 7 วันล่าสุด: ' + data.map(x => `${new Intl.DateTimeFormat('th-TH', { weekday: 'long' }).format(x.d)} ${x.hours} ชั่วโมง`).join(', ');
  return `<div class="card">
    <div class="card-title-row"><div><h2>ชั่วโมงฝึกงาน 7 วันล่าสุด</h2><p class="card-subtitle">รวม ${total} ชม. ในสัปดาห์นี้</p></div></div>
    <div class="week-bars" role="img" aria-label="${esc(label)}">
      ${data.map((x, i) => `<div class="week-col ${i === 6 ? 'is-today' : ''}"><span class="week-val">${x.hours || ''}</span><div class="week-track"><div class="week-fill" style="height:${x.hours ? Math.max(6, x.hours / max * 100) : 0}%"></div></div><span class="week-day">${new Intl.DateTimeFormat('th-TH', { weekday: 'short' }).format(x.d)}</span></div>`).join('')}
    </div>
  </div>`;
}

function recentLogsCard(logs, title, subtitle, showName, go) {
  const rows = [...logs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  return `<div class="card">
    <div class="card-title-row"><div><h2>${title}</h2><p class="card-subtitle">${subtitle}</p></div>${go ? `<button class="btn btn-outline btn-small" data-go="${go}">ดูทั้งหมด</button>` : ''}</div>
    ${rows.length ? `<ul class="mini-list">${rows.map(l => `<li>
      <div class="mini-head"><strong>${formatDate(l.date)}</strong><span class="hour-badge">${isLeave(l) ? esc(l.location) : `${esc(hoursOf(l))} ชม.`}</span>${showName ? `<span class="mini-who">${esc(userFor(l.userId)?.name || '')}</span>` : ''}</div>
      <p>${esc(String(l.detail || '').slice(0, 110))}${String(l.detail || '').length > 110 ? '…' : ''}</p></li>`).join('')}</ul>` : '<div class="empty">ยังไม่มีบันทึกงาน</div>'}
  </div>`;
}

// Views
const views = {
  home() {
    const user = currentUser(), logs = state.logs, reports = state.reports;
    const ownLogs = logs.filter(l => l.userId === user.id), ownReports = reports.filter(r => r.userId === user.id);
    if (user.role === 'student') {
      const totalHours = sumHours(ownLogs), passHours = targetHours();
      const percent = Math.min(100, Math.round((totalHours / passHours) * 100));
      const loggedToday = ownLogs.some(l => l.date === localISO(new Date()));
      const welcome = loggedToday
        ? welcomeCard(user, `บันทึกงานวันนี้แล้ว เหลืออีก ${Math.max(0, passHours - totalHours)} ชม. ถึงเป้าหมาย ${passHours} ชม.`, { go: 'reports', label: 'ส่งรายงานประจำสัปดาห์' })
        : welcomeCard(user, 'วันนี้ยังไม่ได้บันทึกงาน ใช้เวลาไม่กี่นาทีเพื่อให้ชั่วโมงสะสมครบถ้วน', { go: 'daily', label: '+ บันทึกงานวันนี้', primary: true });
      const workplace = `
        <div class="card workplace-card${user.workplace ? '' : ' is-required'}">
          ${user.workplace ? `
            <div class="workplace-header">
              <div><span class="workplace-tag">สถานที่ฝึกงานปัจจุบัน</span><h3 class="workplace-title">${esc(user.workplace)}</h3></div>
              <div class="workplace-actions">
                ${safeUrl(user.workplaceMap) ? `<a href="${esc(safeUrl(user.workplaceMap))}" target="_blank" rel="noopener noreferrer" class="btn btn-small btn-map">เปิดแผนที่ Google Maps ↗</a>` : ''}
                <button class="btn btn-outline btn-small" data-go="settings">แก้ไขข้อมูล</button>
              </div>
            </div>
          ` : `
            <div class="workplace-empty">
              <div><h2>ระบุสถานที่ฝึกงานก่อนเริ่มบันทึก</h2><p>กรอกชื่อบริษัทและลิงก์ Google Maps แล้วจึงลงบันทึกงานประจำวันได้</p></div>
              <button class="btn btn-primary" data-go="settings">ระบุสถานที่ฝึกงาน</button>
            </div>
          `}
        </div>`;
      return `
        ${user.workplace ? welcome : workplace}
        ${periodCardHTML()}
        <div class="summary-grid">
          <div class="card ring-card${period().start && period().end ? '' : ' is-locked'}">
            ${period().start && period().end ? '' : '<div class="lock-note" role="note"><strong>ล็อกอยู่</strong><span>ระบุวันที่เริ่ม/สิ้นสุดการฝึกงานด้านบนก่อน</span></div>'}
            <h2>ความคืบหน้าชั่วโมงฝึกงาน</h2>
            <div class="ring-body">
              ${ringChart([{ value: Math.min(totalHours, passHours), cls: 'seg-primary' }], passHours, percent + '%', `${totalHours} / ${passHours} ชม.`, `ชั่วโมงฝึกงานสะสม ${totalHours} จาก ${passHours} ชั่วโมง คิดเป็น ${percent} เปอร์เซ็นต์`)}
              <div class="ring-side">
                ${ringLegend([{ cls: 'seg-primary', label: 'สะสมแล้ว', value: totalHours + ' ชม.' }, { cls: 'seg-track', label: 'คงเหลือ', value: Math.max(0, passHours - totalHours) + ' ชม.' }])}
                <p class="ring-note">ฝึกงาน ${ownLogs.filter(l => !isLeave(l)).length} วัน · ลา ${ownLogs.filter(isLeave).length} วัน</p>
              </div>
            </div>
          </div>
          ${reportDonutCard(ownReports, 'สถานะรายงานของฉัน')}
        </div>
        <div class="summary-grid">
          ${weekBarsCard(ownLogs)}
          ${recentLogsCard(ownLogs, 'บันทึกงานล่าสุด', 'งานที่คุณบันทึกไว้ล่าสุด', false, 'daily')}
        </div>
        ${user.workplace ? workplace : ''}
        <div class="card">
          <div class="card-title-row"><div><h2>สถานะรายงานล่าสุด</h2><p class="card-subtitle">ความเห็นจากอาจารย์จะปรากฏที่นี่</p></div><button class="btn btn-outline btn-small" data-go="reports">ดูรายงานทั้งหมด</button></div>
          ${renderReports(ownReports, false)}
        </div>`;
    }
    const students = state.profiles.filter(u => u.role === 'student');
    const ids = new Set(students.map(s => s.id));
    const classHours = sumHours(logs.filter(l => ids.has(l.userId))), classTarget = students.length * TARGET_HOURS;
    const classPercent = classTarget ? Math.min(100, Math.round(classHours / classTarget * 100)) : 0;
    const pendingCount = reports.filter(r => r.status === 'pending').length;
    const staffWelcome = pendingCount
      ? welcomeCard(user, `มี ${pendingCount} รายงานรอตรวจ ตรวจและส่งความเห็นกลับให้นักเรียนได้เลย`, { go: 'review', label: 'ไปตรวจรายงาน', primary: true })
      : welcomeCard(user, 'ไม่มีรายงานค้างตรวจในตอนนี้', { go: 'review', label: 'ดูรายงานทั้งหมด' });
    return `
      ${staffWelcome}
      <div class="stats">
        <div class="stat"><div class="stat-label">นักเรียนในระบบ</div><div class="stat-value stat-accent">${students.length}</div></div>
        <div class="stat"><div class="stat-label">รายงานรอตรวจ</div><div class="stat-value">${reports.filter(r => r.status === 'pending').length}</div></div>
        <div class="stat"><div class="stat-label">บันทึกงานทั้งหมด</div><div class="stat-value">${logs.length}</div></div>
      </div>
      <div class="summary-grid">
        <div class="card ring-card">
          <h2>ชั่วโมงฝึกงานรวมของนักเรียน</h2>
          <div class="ring-body">
            ${ringChart([{ value: Math.min(classHours, classTarget), cls: 'seg-primary' }], classTarget, classPercent + '%', `${classHours} / ${classTarget} ชม.`, `ชั่วโมงรวมของนักเรียน ${classHours} จาก ${classTarget} ชั่วโมง คิดเป็น ${classPercent} เปอร์เซ็นต์`)}
            <div class="ring-side">
              ${ringLegend([{ cls: 'seg-primary', label: 'สะสมแล้ว', value: classHours + ' ชม.' }, { cls: 'seg-track', label: 'คงเหลือ', value: Math.max(0, classTarget - classHours) + ' ชม.' }])}
              <p class="ring-note">เป้าหมาย ${students.length} คน × ${TARGET_HOURS} ชม.</p>
            </div>
          </div>
        </div>
        ${reportDonutCard(reports, 'สถานะรายงานทั้งหมด')}
      </div>
      <div class="card">
        <div class="card-title-row"><div><h2>${user.role === 'teacher' ? 'รายงานที่ต้องตรวจ' : 'รายการรายงานล่าสุด'}</h2><p class="card-subtitle">ตรวจสอบและติดตามความคืบหน้าได้รวดเร็ว</p></div><button class="btn btn-outline btn-small" data-go="review">ไปยังหน้ารายงาน</button></div>
        ${renderReports(reports.filter(r => r.status === 'pending').slice(0, 5), false, true)}
      </div>
      ${recentLogsCard(logs, 'บันทึกงานล่าสุดของนักเรียน', 'กิจกรรมล่าสุดในระบบ', true, user.role === 'admin' || user.role === 'teacher' ? 'logs' : '')}`;
  },

  daily() {
    const ownLogs = state.logs.filter(l => l.userId === currentUser().id);
    if (!currentUser().workplace) return `
      <div class="card workplace-card is-required"><div class="workplace-empty">
        <div><h2>ระบุสถานที่ฝึกงานก่อนเริ่มบันทึก</h2><p>กรอกชื่อบริษัทและลิงก์ Google Maps แล้วแบบฟอร์มบันทึกงานจะเปิดให้ใช้</p></div>
        <button class="btn btn-primary" data-go="settings">ระบุสถานที่ฝึกงาน</button>
      </div></div>
      ${ownLogs.length ? `<div class="card"><div class="card-title-row"><div><h2>บันทึกงานของฉัน</h2></div></div>${renderLogs(ownLogs)}</div>` : ''}`;
    return `
      <div class="card" id="log-calendar">${calendarHTML(ownLogs)}</div>
      <div class="card">
        <div class="card-title-row"><div><h2>เพิ่มบันทึกการปฏิบัติงาน</h2><p class="card-subtitle">ข้อมูลจะปรากฏในบัญชีของคุณเท่านั้น</p></div></div>
        <form id="daily-form">
          <fieldset class="log-type"><legend>ประเภท</legend>${['มาฝึกงาน', ...LEAVE_TYPES].map((t, i) => `<label><input type="radio" name="log-type" value="${i ? t : ''}" ${i ? '' : 'checked'}><span>${t}</span></label>`).join('')}</fieldset>
          <div class="two-col">
            <div><label for="log-date">วันที่ปฏิบัติงาน <span class="required">*</span></label><input id="log-date" class="input" type="date" required value="${today()}"></div>
            <div><label for="log-location">แผนก / จุดที่ปฏิบัติงาน <span class="required">*</span></label><input id="log-location" class="input" maxlength="120" required placeholder="เช่น แผนกเทคโนโลยีสารสนเทศ"></div>
          </div>
          <div id="hours-field" style="margin-top:15px">
            <label for="log-hours">วันนี้ฝึกงานกี่ชั่วโมง? <span class="required">*</span></label>
            <div class="hours-selector">
              <div class="hour-chips">${[4, 6, 7, 8, 9].map(h => `<button class="hour-chip ${h === 8 ? 'active' : ''}" type="button" data-hours="${h}">${h} ชม.</button>`).join('')}</div>
              <div class="hour-input-wrap"><input id="log-hours" class="input" type="number" min="0.5" max="24" step="0.5" required value="8"><span class="hour-unit">ชั่วโมง</span></div>
            </div>
          </div>
          <div style="margin-top:15px"><label for="log-detail">รายละเอียดงานที่ปฏิบัติ <span class="required">*</span></label><textarea id="log-detail" required maxlength="2000" placeholder="อธิบายงานที่รับผิดชอบ สิ่งที่ได้เรียนรู้ หรือปัญหาที่พบ..."></textarea></div>
          <div style="margin-top:15px"><label for="log-image">แนบรูปภาพประกอบ <span class="muted">(ไม่บังคับ, ไม่เกิน 10 MB)</span></label><input id="log-image" class="input" type="file" accept="image/*"><div id="image-preview-wrap" class="preview"><img id="image-preview" alt="ตัวอย่าง"></div></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">บันทึกข้อมูล</button></div>
        </form>
      </div>
      <div class="card"><div class="card-title-row"><div><h2>บันทึกงานของฉัน</h2><p class="card-subtitle">${ownLogs.length} รายการ</p></div><button type="button" class="btn btn-outline btn-small" data-export>ส่งออก PDF</button></div>${renderLogs(ownLogs, false, true)}</div>`;
  },

  reports() {
    const reports = state.reports.filter(r => r.userId === currentUser().id);
    return `
      <div class="card">
        <div class="card-title-row"><div><h2>ส่งรายงานประจำสัปดาห์</h2><p class="card-subtitle">อาจารย์จะตรวจและแจ้งผลผ่านระบบ</p></div></div>
        <form id="report-form">
          <div><label for="report-week">สัปดาห์ที่ <span class="required">*</span></label><select id="report-week">${Array.from({ length: 16 }, (_, i) => `<option value="${i + 1}">สัปดาห์ที่ ${i + 1}</option>`).join('')}</select></div>
          <div style="margin-top:15px"><label for="report-summary">สรุปผลการทำงานและความรู้ที่ได้รับ <span class="required">*</span></label><textarea id="report-summary" required maxlength="3000" placeholder="สรุปงานที่ทำ ปัญหาที่พบ และสิ่งที่ได้เรียนรู้..."></textarea></div>
          <div style="margin-top:15px"><label for="report-link">ลิงก์ไฟล์หรือผลงาน <span class="muted">(ไม่บังคับ)</span></label><input id="report-link" class="input" type="url" maxlength="2000" placeholder="เช่น Google Drive หรือ GitHub"></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">ส่งรายงาน</button></div>
        </form>
      </div>
      <div class="card"><div class="card-title-row"><div><h2>รายงานของฉัน</h2><p class="card-subtitle">${reports.length} รายการ</p></div></div>${renderReports(reports, true)}</div>`;
  },

  review() {
    return `
      <div class="card">
        <div class="card-title-row"><div><h2>รายงานที่นักเรียนส่ง</h2><p class="card-subtitle">ระบุข้อเสนอแนะก่อนส่งกลับเพื่อแก้ไขได้</p></div></div>
        <div class="filter-bar">
          <input id="report-search" class="input" placeholder="ค้นหาชื่อ หรือเนื้อหา">
          <select id="report-dept-filter"><option value="all">ทุกแผนกวิชา</option>${departments().map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select>
          <select id="report-status-filter"><option value="all">ทุกสถานะ</option><option value="pending">รอตรวจ</option><option value="revision">รอแก้ไข</option><option value="approved">อนุมัติแล้ว</option></select>
        </div>
        <div id="review-list">${renderReviewReports()}</div>
      </div>`;
  },

  logs() {
    return `
      <div class="card">
        <div class="card-title-row"><div><h2>บันทึกงานทุกบัญชี</h2><p class="card-subtitle">ผู้ดูแลระบบสามารถลบรายการที่ไม่ถูกต้องได้</p></div></div>
        <div class="filter-bar"><input id="log-search" class="input" placeholder="ค้นหาชื่อ แผนก หรือรายละเอียด"><input id="log-date-filter" class="input" type="date"></div>
        <div id="admin-log-list">${renderLogs(state.logs, true)}</div>
      </div>`;
  },

  settings() {
    const user = currentUser();
    return `
      <div class="settings-grid">
        <div class="card">
          <div class="card-title-row"><div><h2>ข้อมูลโปรไฟล์</h2><p class="card-subtitle">ข้อมูลนี้จะแสดงในส่วนหัวของระบบ</p></div></div>
          <form id="profile-form">
            <div class="avatar-edit-section">
              <div id="settings-avatar" class="avatar-large">${user.avatar ? `<img src="${user.avatar}" alt="โปรไฟล์">` : initials(user.name)}</div>
              <div class="avatar-edit-actions">
                <label for="profile-avatar">รูปโปรไฟล์</label>
                <div class="avatar-btn-row">
                  <input id="profile-avatar" class="input" type="file" accept="image/*">
                  ${user.avatar ? '<button class="btn btn-outline btn-small" type="button" id="remove-avatar">ลบรูป</button>' : ''}
                </div>
              </div>
            </div>
            <div style="margin-top:18px"><label for="profile-name">ชื่อที่แสดง <span class="required">*</span></label><input id="profile-name" class="input" required maxlength="80" value="${esc(user.name)}"></div>
            <div style="margin-top:15px"><label>อีเมล</label><div class="static-field">${esc(user.email)}</div></div>
            <div style="margin-top:15px"><label for="profile-department">แผนกวิชา / สาขา</label><select id="profile-department" class="input"><option value="">ไม่ระบุแผนก</option>${departments().map(d => `<option value="${esc(d)}" ${user.department === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
            ${user.role === 'student' ? `
              <div style="margin-top:15px"><label for="profile-workplace">สถานที่ฝึกงาน / ชื่อบริษัท</label><input id="profile-workplace" class="input" maxlength="160" value="${esc(user.workplace || '')}"></div>
              <div style="margin-top:15px"><label for="profile-workplace-map">ลิงก์ Google Maps</label><input id="profile-workplace-map" class="input" type="url" maxlength="2000" value="${esc(user.workplaceMap || '')}"></div>
            ` : ''}
            <div class="form-actions"><button class="btn btn-primary" type="submit">บันทึกโปรไฟล์</button></div>
          </form>
        </div>
        <div class="card">
          <div class="card-title-row"><div><h2>เปลี่ยนรหัสผ่าน</h2><p class="card-subtitle">ความปลอดภัยของบัญชีผู้ใช้</p></div></div>
          <form id="password-form" class="form-grid">
            <div><label for="current-password">รหัสผ่านปัจจุบัน <span class="required">*</span></label><input id="current-password" class="input" type="password" required></div>
            <div><label for="new-password">รหัสผ่านใหม่ <span class="required">*</span></label><input id="new-password" class="input" type="password" minlength="6" required></div>
            <div><label for="confirm-password">ยืนยันรหัสผ่านใหม่ <span class="required">*</span></label><input id="confirm-password" class="input" type="password" minlength="6" required></div>
            <div class="form-actions"><button class="btn btn-primary" type="submit">เปลี่ยนรหัสผ่าน</button></div>
          </form>
        </div>
      </div>`;
  },

  users() {
    const users = state.profiles;
    return `
      <div class="card">
        <div class="card-title-row"><div><h2>บัญชีผู้ใช้</h2><p class="card-subtitle">ปรับเปลี่ยนบทบาท หรือเอาบัญชีออกจากระบบ</p></div><span class="role-pill">${users.length} บัญชี</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>ชื่อ</th><th>อีเมล</th><th>บทบาท</th><th>แผนก</th><th>วันที่สมัคร</th><th></th></tr></thead>
          <tbody>${users.map(u => `
            <tr>
              <td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td>
              <td><select class="role-select" data-user-role="${u.id}">${Object.entries(ROLE).map(([r, l]) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
              <td><select class="role-select" data-user-department="${u.id}"><option value="">ไม่ระบุแผนก</option>${departments().map(d => `<option value="${esc(d)}" ${u.department === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></td>
              <td>${formatDate((u.createdAt || '').slice(0, 10))}</td>
              <td>${u.id === currentUser().id ? '<span class="muted">บัญชีคุณ</span>' : `<button class="btn btn-danger btn-small" data-delete-user="${u.id}">ลบ</button>`}</td>
            </tr>`).join('')}</tbody>
        </table></div>
      </div>`;
  },

  departments() {
    const depts = departments(), users = state.profiles;
    return `
      <div class="card">
        <div class="card-title-row"><div><h2>เพิ่มแผนกวิชาใหม่</h2><p class="card-subtitle">สร้างแผนกวิชาเพื่อให้นักเรียนและอาจารย์เลือกสังกัด</p></div></div>
        <form id="add-dept-form" style="display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;">
          <div style="flex:1;min-width:240px;"><label for="new-dept-name">ชื่อแผนกวิชา / สาขา <span class="required">*</span></label><input id="new-dept-name" class="input" required maxlength="100"></div>
          <button class="btn btn-primary" type="submit">เพิ่มแผนกวิชา</button>
        </form>
      </div>
      <div class="card">
        <div class="card-title-row"><div><h2>รายการแผนกวิชาในระบบ</h2><p class="card-subtitle">ทั้งหมด ${depts.length} แผนกวิชา</p></div></div>
        <div class="table-wrap"><table>
          <thead><tr><th style="width:50px">ลำดับ</th><th>ชื่อแผนกวิชา</th><th>นักเรียน</th><th>อาจารย์</th><th>การจัดการ</th></tr></thead>
          <tbody>${depts.map((d, i) => `
            <tr>
              <td>${i + 1}</td><td><b>${esc(d)}</b></td>
              <td><span class="role-pill">${users.filter(u => u.role === 'student' && u.department === d).length} คน</span></td>
              <td><span class="role-pill">${users.filter(u => u.role === 'teacher' && u.department === d).length} คน</span></td>
              <td><button class="btn btn-danger btn-small" data-delete-dept="${esc(d)}">ลบ</button></td>
            </tr>`).join('')}</tbody>
        </table></div>
      </div>`;
  }
};

// Render Helpers
const statusLabel = s => s === 'approved' ? 'อนุมัติแล้ว' : s === 'revision' ? 'ส่งกลับให้แก้ไข' : 'รอตรวจ';

function renderReports(reports, showDel = false, incStudent = false) {
  if (!reports.length) return '<div class="empty">ยังไม่มีรายงานในส่วนนี้</div>';
  return `<div class="list">${[...reports].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)).map(r => {
    const stu = userFor(r.userId);
    return `
      <article class="entry">
        <div class="entry-body">
          <div class="entry-meta">
            ${incStudent && stu ? `<strong>${esc(stu.name)}</strong><span>•</span>` : ''}
            <strong>รายงานสัปดาห์ที่ ${esc(r.week)}</strong><span>•</span>
            <span>${formatDate(r.submittedAt.slice(0, 10))}</span>
            <span class="report-status ${r.status}">${statusLabel(r.status)}</span>
          </div>
          ${incStudent && stu?.workplace ? `<div style="margin:6px 0 2px;font-size:0.78rem;color:var(--muted);display:flex;align-items:center;gap:8px;"><span>ฝึกงานที่: ${esc(stu.workplace)}</span>${safeUrl(stu.workplaceMap) ? `<a href="${esc(safeUrl(stu.workplaceMap))}" target="_blank" class="link-chip" style="padding:2px 8px;font-size:0.72rem;">แผนที่ ↗</a>` : ''}</div>` : ''}
          <div class="entry-text">${esc(r.summary)}</div>
          ${safeUrl(r.link) ? `<div class="report-attachment"><a class="link-chip" href="${esc(safeUrl(r.link))}" target="_blank"><span>ไฟล์หรือผลงานที่แนบ</span><span class="link-chip-text">${esc(r.link)}</span><span class="external-icon">↗</span></a></div>` : ''}
          ${r.feedback ? `<div class="feedback"><b>ความเห็นจากอาจารย์:</b> ${esc(r.feedback)}</div>` : ''}
        </div>
        ${showDel ? `<div class="entry-actions"><button class="btn btn-danger btn-small" data-delete-report="${r.id}">ลบ</button></div>` : ''}
      </article>`;
  }).join('')}</div>`;
}

function renderReviewReports() {
  const query = $('#report-search')?.value.trim().toLowerCase() || '', status = $('#report-status-filter')?.value || 'all', dept = $('#report-dept-filter')?.value || 'all';
  const list = state.reports.filter(r => {
    const stu = userFor(r.userId);
    return (dept === 'all' || stu?.department === dept) && (status === 'all' || r.status === status) && (`${stu?.name || ''} ${stu?.department || ''} ${r.summary} ${r.week}`).toLowerCase().includes(query);
  });
  if (!list.length) return '<div class="empty">ไม่พบรายงานตามเงื่อนไขที่เลือก</div>';
  return `<div class="list">${list.sort((a, b) => (b.status === 'pending') - (a.status === 'pending') || (a.status === 'pending' ? a.submittedAt.localeCompare(b.submittedAt) : b.submittedAt.localeCompare(a.submittedAt))).map(r => {
    const stu = userFor(r.userId);
    return `
      <article class="entry">
        <div class="entry-body">
          <div class="entry-meta"><strong>${esc(stu?.name || 'ไม่พบบัญชี')}</strong>${stu?.department ? `<span>•</span><span class="role-pill">${esc(stu.department)}</span>` : ''}<span>•</span><strong>สัปดาห์ที่ ${esc(r.week)}</strong><span class="report-status ${r.status}">${statusLabel(r.status)}</span></div>
          ${stu?.workplace ? `<div style="margin:6px 0 2px;font-size:0.78rem;color:var(--muted);display:flex;align-items:center;gap:8px;"><span>ฝึกงานที่: <strong>${esc(stu.workplace)}</strong></span>${safeUrl(stu.workplaceMap) ? `<a href="${esc(safeUrl(stu.workplaceMap))}" target="_blank" class="link-chip" style="padding:2px 8px;font-size:0.72rem;">แผนที่ Google Maps ↗</a>` : ''}</div>` : ''}
          <div class="entry-text">${esc(r.summary)}</div>
          ${safeUrl(r.link) ? `<div class="report-attachment"><a class="link-chip" href="${esc(safeUrl(r.link))}" target="_blank"><span>ไฟล์หรือผลงานที่แนบ</span><span class="link-chip-text">${esc(r.link)}</span><span class="external-icon">↗</span></a></div>` : ''}
          ${r.feedback ? `<div class="feedback"><b>ความเห็นเดิม:</b> ${esc(r.feedback)}</div>` : ''}
          <div class="review-controls">
            <div class="review-status-col">
              <label style="font-size:0.75rem;margin-bottom:4px;color:var(--muted);display:block;">สถานะรายงาน</label>
              <select data-review-status="${r.id}" class="input" style="padding:7px 10px;font-weight:600;"><option value="pending" ${r.status === 'pending' ? 'selected' : ''}>รอตรวจ</option><option value="approved" ${r.status === 'approved' ? 'selected' : ''}>อนุมัติรายงาน</option><option value="revision" ${r.status === 'revision' ? 'selected' : ''}>ส่งกลับให้แก้ไข</option></select>
            </div>
            <div class="review-feedback-col">
              <label style="font-size:0.75rem;margin-bottom:4px;color:var(--muted);display:block;">ข้อเสนอแนะถึงนักเรียน</label>
              <input class="input" data-review-feedback="${r.id}" maxlength="1000" value="${esc(r.feedback || '')}" placeholder="ระบุคำแนะนำ หรือเหตุผล...">
              <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-small" data-quick-feedback="ผ่านเกณฑ์การฝึกงานเรียบร้อย บันทึกได้ดีมากครับ" data-target="${r.id}" data-set-status="approved" style="font-size:0.72rem;padding:3px 8px;">ผ่านเกณฑ์ดีมาก</button>
                <button type="button" class="btn btn-outline btn-small" data-quick-feedback="กรุณาเพิ่มเติมรายละเอียดของงานและสิ่งที่ได้เรียนรู้ให้ชัดเจนขึ้น" data-target="${r.id}" data-set-status="revision" style="font-size:0.72rem;padding:3px 8px;">ขอรายละเอียดเพิ่ม</button>
                <button type="button" class="btn btn-outline btn-small" data-quick-feedback="กรุณาตรวจสอบลิงก์ผลงานและเปิดสิทธิ์การเข้าถึง" data-target="${r.id}" data-set-status="revision" style="font-size:0.72rem;padding:3px 8px;">เช็กสิทธิ์ลิงก์</button>
              </div>
            </div>
            <div style="align-self:center;margin-top:16px;"><button class="btn btn-primary btn-small" data-save-review="${r.id}" style="padding:8px 14px;">บันทึกผลตรวจ</button></div>
          </div>
        </div>
      </article>`;
  }).join('')}</div>`;
}

function renderLogs(logs, admin = false, own = false) {
  if (!logs.length) return '<div class="empty">ยังไม่มีบันทึกงานในส่วนนี้</div>';
  return `<div class="list">${[...logs].sort((a, b) => b.date.localeCompare(a.date)).map(l => {
    const user = userFor(l.userId);
    return `
      <article class="entry">
        <div class="entry-photo">${l.image ? `<img src="${esc(l.image)}" alt="รูปภาพ" data-lightbox="${l.id}">` : 'ไม่มีรูป'}</div>
        <div class="entry-body">
          <div class="entry-meta">${admin ? `<strong>${esc(user?.name || 'ไม่พบบัญชี')}</strong><span>•</span>` : ''}<strong>${formatDate(l.date)}</strong><span class="hour-badge">${isLeave(l) ? esc(l.location) : `${esc(hoursOf(l))} ชม.`}</span>${isLeave(l) ? '' : `<span>•</span><span>${esc(l.location)}</span>`}</div>
          <div class="entry-text">${esc(l.detail)}</div>
        </div>
        ${admin ? `<div class="entry-actions"><button class="btn btn-danger btn-small" data-delete-log="${l.id}">ลบ</button></div>` : own ? `<div class="entry-actions"><button type="button" class="btn btn-outline btn-small" data-edit-log="${l.id}">แก้ไข</button><button type="button" class="btn btn-danger btn-small" data-delete-log="${l.id}">ลบ</button></div>` : ''}
      </article>`;
  }).join('')}</div>`;
}

// Storage helper
async function uploadImage(file, prefix) {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${currentUser().id}/${prefix}-${uid()}.${ext}`;
  const { error } = await db.storage.from(BUCKET).upload(path, file, { cacheControl: '3600', upsert: false, contentType: file.type || 'image/jpeg' });
  if (error) throw error;
  const { data } = db.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

const fileToDataUrl = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });

// Bind Events
// ปฏิทินบันทึกงาน
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
function calendarHTML(logs) {
  const y = calMonth.getFullYear(), m = calMonth.getMonth(), now = today();
  const first = logs.map(l => l.date).sort()[0];
  const hours = {};
  const leaves = {};
  logs.forEach(l => { hours[l.date] = (hours[l.date] || 0) + hoursOf(l); if (isLeave(l)) leaves[l.date] = l.location; });
  const cells = Array((new Date(y, m, 1).getDay() + 6) % 7).fill('<span></span>');
  for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++) {
    const date = new Date(y, m, d), iso = localISO(date);
    const logged = iso in hours;
    const { start, end } = period();
    const missed = !logged && (start ? iso >= start : first && iso > first) && (!end || iso <= end) && iso < now && date.getDay() % 6 !== 0;
    const note = leaves[iso] && !hours[iso] ? leaves[iso] : logged ? `${hours[iso]} ชม.` : missed ? 'ยังไม่ลง' : '';
    cells.push(`<button type="button" class="cal-day${logged ? ' is-logged' : ''}${leaves[iso] && !hours[iso] ? ' is-leave' : ''}${missed ? ' is-missed' : ''}${iso === now ? ' is-today' : ''}" data-cal-date="${iso}" ${iso > now ? 'disabled' : ''} aria-label="${formatDate(iso)} ${note}"><b>${d}</b><small>${note}</small></button>`);
  }
  return `<div class="card-title-row"><div><h2>ปฏิทินบันทึกงาน</h2><p class="card-subtitle">กดวันที่เพื่อลงบันทึกย้อนหลัง</p></div>
    <div class="cal-nav"><button type="button" class="btn btn-outline btn-small" data-cal-move="-1" aria-label="เดือนก่อน">‹</button><strong>${new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric' }).format(calMonth)}</strong><button type="button" class="btn btn-outline btn-small" data-cal-move="1" aria-label="เดือนถัดไป">›</button></div></div>
    <div class="cal-grid">${['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'].map(d => `<em>${d}</em>`).join('')}${cells.join('')}</div>`;
}
function bindCalendar() {
  const box = $('#log-calendar');
  if (!box) return;
  const logs = () => state.logs.filter(l => l.userId === currentUser().id);
  box.onclick = e => {
    const move = e.target.closest('[data-cal-move]');
    if (move) {
      calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + Number(move.dataset.calMove), 1);
      box.innerHTML = calendarHTML(logs());
      return;
    }
    const day = e.target.closest('[data-cal-date]');
    if (!day) return;
    if (day.classList.contains('is-logged')) return toast(`${formatDate(day.dataset.calDate)} บันทึกแล้ว`);
    $('#log-date').value = day.dataset.calDate;
    $('#daily-form').scrollIntoView({ behavior: 'smooth' });
    $('#log-location').focus({ preventScroll: true });
  };
}

// ส่งออกสมุดบันทึก: ใช้หน้าต่างพิมพ์ของเบราว์เซอร์ แล้วเลือก "บันทึกเป็น PDF"
function printLogbook() {
  const user = currentUser();
  const logs = state.logs.filter(l => l.userId === user.id).sort((a, b) => a.date.localeCompare(b.date));
  if (!logs.length) return toast('ยังไม่มีบันทึกงานให้ส่งออก');
  $('#print-root')?.remove();
  const sheet = document.createElement('div');
  sheet.id = 'print-root';
  sheet.innerHTML = `<h1>สมุดบันทึกการฝึกงาน</h1>
    <p><b>ชื่อ - นามสกุล:</b> ${esc(user.name)}<br><b>แผนกวิชา / สาขา:</b> ${esc(user.department || '-')}<br><b>สถานที่ฝึกงาน:</b> ${esc(user.workplace || '-')}<br><b>ช่วงฝึกงาน:</b> ${period().start ? `${formatDate(period().start)} ถึง ${formatDate(period().end)}` : '-'}<br><b>ช่วงวันที่บันทึก:</b> ${formatDate(logs[0].date)} ถึง ${formatDate(logs[logs.length - 1].date)}</p>
    <table><thead><tr><th>ลำดับ</th><th>วันที่</th><th>แผนก / จุดปฏิบัติงาน</th><th>รายละเอียดงาน</th><th>ชั่วโมง</th></tr></thead>
    <tbody>${logs.map((l, i) => `<tr><td>${i + 1}</td><td>${formatDate(l.date)}</td><td>${esc(l.location)}</td><td>${esc(l.detail)}</td><td>${esc(hoursOf(l))}</td></tr>`).join('')}</tbody></table>
    <p><b>รวม ${logs.length} รายการ ${sumHours(logs)} ชั่วโมง</b> (ชั่วโมงเต็ม ${targetHours()} ชั่วโมง) · ${LEAVE_TYPES.map(t => `${t} ${logs.filter(l => isLeave(l) && l.location === t).length} วัน`).join(' · ')}</p>
    <div class="signs">${['นักเรียน', 'ผู้ควบคุมการฝึกงาน', 'อาจารย์นิเทศก์'].map(r => `<div>ลงชื่อ ....................................<br>(....................................)<br>${r}</div>`).join('')}</div>`;
  document.body.appendChild(sheet);
  window.print();
}

// แก้ไขบันทึก และเก็บร่างไว้ในเครื่อง
const DRAFT_FIELDS = ['log-date', 'log-location', 'log-hours', 'log-detail'];
let editingLogId = null;
const draftKey = () => `std-log-draft-${currentUser().id}`;
function clearDraft() { try { localStorage.removeItem(draftKey()); } catch {} }
function bindLogTools() {
  const form = $('#daily-form');
  if (!form) { editingLogId = null; return; }
  const log = state.logs.find(l => l.id == editingLogId && l.userId === currentUser().id);
  let values = null;
  if (log) values = { 'log-date': log.date, 'log-location': log.location, 'log-hours': log.hours, 'log-detail': log.detail };
  else { editingLogId = null; try { values = JSON.parse(localStorage.getItem(draftKey())); } catch {} }
  const setType = type => {
    form.querySelector(`[name="log-type"][value="${type}"]`).checked = true;
    $('#log-location').parentElement.hidden = $('#hours-field').hidden = !!type;
    $('#log-location').disabled = $('#log-hours').disabled = !!type;
    $('label[for="log-detail"]').textContent = type ? `เหตุผลการ${type} *` : 'รายละเอียดงานที่ปฏิบัติ *';
    $('#log-detail').placeholder = type ? 'ระบุเหตุผลสั้นๆ' : 'อธิบายงานที่รับผิดชอบ สิ่งที่ได้เรียนรู้ หรือปัญหาที่พบ...';
  };
  if (values) DRAFT_FIELDS.forEach(id => { if (values[id] !== undefined) $(`#${id}`).value = values[id]; });
  $$('[data-hours]').forEach(b => b.classList.toggle('active', b.dataset.hours === $('#log-hours').value));
  if (log && isLeave(log)) { $('#log-location').value = ''; $('#log-hours').value = 8; }
  setType(log ? (isLeave(log) ? log.location : '') : values?.type || '');
  form.querySelectorAll('[name="log-type"]').forEach(r => r.addEventListener('change', () => setType(r.value)));
  const keep = () => {
    if (editingLogId) return;
    try { localStorage.setItem(draftKey(), JSON.stringify({ ...Object.fromEntries(DRAFT_FIELDS.map(id => [id, $(`#${id}`).value])), type: form.querySelector('[name="log-type"]:checked').value })); } catch {}
  };
  form.addEventListener('input', keep);
  form.addEventListener('click', e => { if (e.target.closest('[data-hours]')) setTimeout(keep); });
  if (log) {
    form.querySelector('[type=submit]').textContent = 'บันทึกการแก้ไข';
    form.querySelector('.form-actions').insertAdjacentHTML('afterbegin', '<button type="button" class="btn btn-outline" id="cancel-edit">ยกเลิก</button>');
    $('#cancel-edit').onclick = () => { editingLogId = null; renderView(); };
  }
  $$('[data-edit-log]').forEach(b => b.addEventListener('click', () => {
    editingLogId = b.dataset.editLog; renderView();
    $('#daily-form').scrollIntoView({ behavior: 'smooth' });
  }));
}

// อาจารย์และแอดมิน: นักเรียนที่ต้องติดตาม และส่งออกสรุปชั่วโมง
function studentSummary() {
  return state.profiles.filter(u => u.role === 'student').map(u => {
    const logs = state.logs.filter(l => l.userId === u.id);
    const last = logs.map(l => l.date).sort().pop();
    let gap = 0;
    if (last) for (const d = new Date(`${last}T00:00:00`); ; ) {
      d.setDate(d.getDate() + 1);
      if (localISO(d) >= today()) break;
      if (d.getDay() % 6 !== 0) gap++;
    }
    const pending = state.reports.filter(r => r.userId === u.id && r.status === 'pending').length;
    const hours = sumHours(logs);
    const reasons = [];
    if (!u.workplace) reasons.push('ยังไม่ระบุที่ฝึกงาน');
    if (!last) reasons.push('ยังไม่เคยบันทึกงาน');
    else if (gap >= 3 && hours < TARGET_HOURS) reasons.push(`ไม่ได้บันทึก ${gap} วันทำการ`);
    if (pending) reasons.push(`รายงานรอตรวจ ${pending}`);
    return { user: u, hours, last, reasons };
  });
}
function followUpHTML() {
  const list = studentSummary().filter(x => x.reasons.length).sort((a, b) => b.reasons.length - a.reasons.length);
  return `<div class="card"><div class="card-title-row"><div><h2>นักเรียนที่ต้องติดตาม</h2><p class="card-subtitle">${list.length} คน</p></div><button type="button" class="btn btn-outline btn-small" data-export-summary>ส่งออกสรุปชั่วโมง</button></div>
    ${list.length ? `<div class="list follow-list">${list.map(x => `<article class="entry"><div class="entry-body"><div class="entry-meta"><strong>${esc(x.user.name)}</strong><span>${esc(x.user.department || '-')}</span><span>${x.hours}/${TARGET_HOURS} ชม.</span></div><div class="entry-text">${esc(x.reasons.join(' · '))}</div></div></article>`).join('')}</div>` : '<div class="empty">ไม่มีนักเรียนที่ต้องติดตาม</div>'}</div>`;
}
function exportSummary() {
  const cell = v => { let t = String(v ?? ''); if (/^[=+\-@]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
  const rows = [['ชื่อ - นามสกุล', 'แผนกวิชา', 'สถานที่ฝึกงาน', 'ชั่วโมงสะสม', 'บันทึกล่าสุด', 'ต้องติดตาม'],
    ...studentSummary().map(x => [x.user.name, x.user.department, x.user.workplace, x.hours, x.last, x.reasons.join(' / ')])];
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `internship-hours-${today()}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ช่วงฝึกงาน: เก็บใน user_metadata ของบัญชี ไม่ต้องเพิ่มตาราง
let editingPeriod = false;
const period = () => state.intern?.userId === currentUser().id ? state.intern : {};
async function loadPeriod() {
  try {
    const { data } = await db.auth.getUser();
    const m = data?.user?.user_metadata || {};
    state.intern = { userId: data?.user?.id, start: m.intern_start || '', end: m.intern_end || '' };
  } catch (err) { console.error(err); }
}
// เกณฑ์ผ่าน: ชั่วโมงเต็ม = วันจันทร์–ศุกร์ในช่วง x 8 และต้องมาฝึกมากกว่า 75% ของจำนวนวัน
const HOURS_PER_DAY = 8;
const PASS_RATE = 0.75;
function workdays(start, end) {
  let n = 0;
  for (const d = new Date(`${start}T00:00:00`); localISO(d) <= end; d.setDate(d.getDate() + 1)) if (d.getDay() % 6 !== 0) n++;
  return n;
}
function targetHours() {
  const { start, end } = period();
  return start && end ? workdays(start, end) * HOURS_PER_DAY : TARGET_HOURS;
}
function estimateHTML(start, end) {
  const total = workdays(start, end);
  const need = Math.floor(total * PASS_RATE) + 1;
  const worked = new Set(state.logs.filter(l => l.userId === currentUser().id && !isLeave(l) && l.date >= start && l.date <= end).map(l => l.date)).size;
  const percent = total ? Math.min(100, Math.floor(worked / total * 100)) : 0;
  const verdict = total && worked >= need ? 'ผ่านเกณฑ์แล้ว' : today() > end ? 'ยังไม่ผ่านเกณฑ์' : `ขาดอีก ${need - worked} วัน`;
  return `<div class="estimate"><div><span>ชั่วโมงเต็มทั้งช่วง</span><strong>${total * HOURS_PER_DAY} ชม. (${total} วัน)</strong></div><div><span>มาฝึกแล้ว</span><strong>${worked} จาก ${total} วัน (${percent}%)</strong></div><div><span>ต้องมามากกว่า 75% คืออย่างน้อย ${need} วัน</span><strong>${verdict}</strong></div></div>
    <p class="card-subtitle">นับวันจากบันทึกที่ลงแล้ว วันลาไม่นับเป็นวันมาฝึก และยังไม่หักวันหยุดนักขัตฤกษ์</p>`;
}
function periodCardHTML() {
  const { start, end } = period();
  if (!start || !end || editingPeriod) return `<div class="card period-card"><div class="card-title-row"><div><h2>ระบุวันที่เริ่ม/สิ้นสุดการฝึกงาน</h2><p class="card-subtitle">เลือกจากปุ่มปฏิทินในช่องวันที่</p></div></div>
    <form id="period-form" class="period-form"><div><label for="intern-start">วันที่เริ่มฝึกงาน</label><input id="intern-start" class="input" type="date" required value="${esc(start)}"><small class="date-th" data-for="intern-start">${formatDate(start)}</small></div><div><label for="intern-end">วันที่สิ้นสุดการฝึกงาน</label><input id="intern-end" class="input" type="date" required value="${esc(end)}"><small class="date-th" data-for="intern-end">${formatDate(end)}</small></div>
    <button class="btn btn-primary" type="submit">บันทึก</button>${start ? '<button class="btn btn-outline" type="button" id="period-cancel">ยกเลิก</button>' : ''}</form></div>`;
  const now = today();
  let left = 0;
  for (const d = new Date(`${now > start ? now : start}T00:00:00`); localISO(d) <= end; d.setDate(d.getDate() + 1)) if (d.getDay() % 6 !== 0) left++;
  const status = now > end ? 'ครบช่วงฝึกงานแล้ว' : `${now < start ? 'ยังไม่เริ่ม · ' : ''}เหลือ ${left} วันจันทร์–ศุกร์`;
  return `<div class="card period-card"><div class="card-title-row"><div><h2>วันที่เริ่ม/สิ้นสุดการฝึกงาน</h2><p class="card-subtitle">${formatDate(start)} ถึง ${formatDate(end)} · ${status}</p></div><button type="button" class="btn btn-outline btn-small" id="period-edit">แก้ไข</button></div>${estimateHTML(start, end)}</div>`;
}
function bindPeriod() {
  // แสดงวันที่แบบไทยใต้ช่อง เพราะรูปแบบในช่องขึ้นกับภาษาของเบราว์เซอร์
  $('#period-form')?.addEventListener('input', e => { const out = $(`[data-for="${e.target.id}"]`); if (out) out.textContent = formatDate(e.target.value); });
  $('#period-edit')?.addEventListener('click', () => { editingPeriod = true; renderView(); });
  $('#period-cancel')?.addEventListener('click', () => { editingPeriod = false; renderView(); });
  $('#period-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const start = $('#intern-start').value, end = $('#intern-end').value;
    if (end < start) return toast('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มฝึกงาน');
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const { error } = await db.auth.updateUser({ data: { intern_start: start, intern_end: end } });
      if (error) throw error;
      state.intern = { userId: currentUser().id, start, end };
      editingPeriod = false; toast('บันทึกช่วงฝึกงานแล้ว'); renderView();
    } catch (err) { console.error(err); toast('บันทึกช่วงฝึกงานไม่สำเร็จ'); btn.disabled = false; }
  });
}

function bindView() {
  bindPeriod();
  bindLogTools();
  $$('[data-export-summary]').forEach(b => b.addEventListener('click', exportSummary));
  bindCalendar();
  $$('[data-export]').forEach(b => b.addEventListener('click', printLogbook));
  $$('[data-go]').forEach(btn => btn.addEventListener('click', () => { activeView = btn.dataset.go; renderNav(); renderView(); }));

  // Profile Form
  const profileForm = $('#profile-form');
  if (profileForm) {
    let curAvatar = currentUser().avatar || '';
    $('#profile-avatar').addEventListener('change', async e => {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > 10 * 1024 * 1024) return toast('ไฟล์ต้องไม่เกิน 10 MB');
      try {
        const preview = await fileToDataUrl(f);
        $('#settings-avatar').innerHTML = `<img src="${preview}" alt="โปรไฟล์">`;
        curAvatar = await uploadImage(f, 'avatar');
        toast('อัปโหลดรูปโปรไฟล์แล้ว กดบันทึกโปรไฟล์เพื่อยืนยัน');
      } catch (err) {
        console.error(err);
        toast('อัปโหลดรูปไม่สำเร็จ: ' + (err.message || ''));
      }
    });
    $('#remove-avatar')?.addEventListener('click', () => { curAvatar = ''; $('#profile-avatar').value = ''; $('#settings-avatar').textContent = initials(currentUser().name); });
    profileForm.addEventListener('submit', async e => {
      e.preventDefault();
      const patch = { name: $('#profile-name').value.trim(), department: $('#profile-department').value || null, avatar_url: curAvatar || null };
      if ($('#profile-workplace')) {
        patch.workplace = $('#profile-workplace').value.trim() || null;
        patch.workplace_map = safeUrl($('#profile-workplace-map')?.value) || null;
      }
      const { error } = await db.from('profiles').update(patch).eq('id', currentUser().id);
      if (error) return toast('บันทึกไม่สำเร็จ: ' + error.message);
      await refreshData();
      showApp(); activeView = 'settings'; renderNav(); renderView(); toast('บันทึกโปรไฟล์เรียบร้อยแล้ว');
    });
  }

  // Add / Delete Department
  $('#add-dept-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('#new-dept-name').value.trim();
    if (!name) return toast('กรุณากรอกชื่อแผนก');
    if (departments().some(d => d.toLowerCase() === name.toLowerCase())) return toast('มีแผนกวิชานี้อยู่แล้ว');
    const { error } = await db.from('departments').insert({ name });
    if (error) return toast('เพิ่มไม่สำเร็จ: ' + error.message);
    await loadDepartments(); renderDepartmentOptions(); toast('เพิ่มแผนกวิชาเรียบร้อยแล้ว'); renderView();
  });
  $$('[data-delete-dept]').forEach(b => b.addEventListener('click', async () => {
    const name = b.dataset.deleteDept;
    if (state.profiles.some(u => u.department === name)) return toast('ยังลบไม่ได้ มีผู้ใช้งานในแผนกนี้');
    if (!confirm(`ต้องการลบแผนก "${name}" หรือไม่?`)) return;
    const { error } = await db.from('departments').delete().eq('name', name);
    if (error) return toast('ลบไม่สำเร็จ: ' + error.message);
    await loadDepartments(); renderDepartmentOptions(); toast('ลบแผนกวิชาเรียบร้อยแล้ว'); renderView();
  }));

  // Password Form
  $('#password-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const cur = $('#current-password').value, next = $('#new-password').value, confirmPwd = $('#confirm-password').value;
    if (next.length < 6 || next !== confirmPwd) return toast('รหัสผ่านใหม่ไม่ตรงกันหรือสั้นกว่า 6 ตัวอักษร');
    const { error: verifyError } = await db.auth.signInWithPassword({ email: currentUser().email, password: cur });
    if (verifyError) return toast('รหัสผ่านปัจจุบันไม่ถูกต้อง');
    const { error } = await db.auth.updateUser({ password: next });
    if (error) return toast('เปลี่ยนรหัสผ่านไม่สำเร็จ: ' + error.message);
    e.target.reset(); toast('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว');
  });

  // Daily Form
  $('#log-image')?.addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { e.target.value = ''; return toast('ไฟล์ต้องไม่เกิน 10 MB'); }
    try {
      const url = await fileToDataUrl(f);
      $('#image-preview').src = url; $('#image-preview-wrap').style.display = 'block';
    } catch { toast('อ่านไฟล์รูปไม่สำเร็จ'); }
  });
  $$('[data-hours]').forEach(btn => btn.addEventListener('click', () => {
    $('#log-hours').value = btn.dataset.hours; $$('[data-hours]').forEach(b => b.classList.toggle('active', b === btn));
  }));
  $('#daily-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const leave = $('#daily-form [name="log-type"]:checked').value;
    const hours = leave ? 0 : Number($('#log-hours').value);
    if (!leave && (!hours || hours < 0.5 || hours > 24)) return toast('กรุณากรอกชั่วโมงระหว่าง 0.5 - 24');
    const file = $('#log-image').files[0];
    if (file && file.size > 10 * 1024 * 1024) return toast('ไฟล์ต้องไม่เกิน 10 MB');
    const btn = e.submitter || $('#daily-form button[type=submit]');
    btn.disabled = true;
    try {
      let imageUrl = null;
      if (file) imageUrl = await uploadImage(file, 'log');
      const row = {
        date: $('#log-date').value,
        hours,
        location: leave || $('#log-location').value.trim(),
        detail: $('#log-detail').value.trim()
      };
      if (imageUrl) row.image_url = imageUrl; // ไม่เลือกรูปใหม่ ให้คงรูปเดิม
      const { data, error } = editingLogId
        ? await db.from('logs').update(row).eq('id', editingLogId).select()
        : await db.from('logs').insert({ ...row, user_id: currentUser().id }).select();
      if (error) throw error;
      if (!data?.length) throw new Error('ไม่มีสิทธิ์แก้ไขรายการนี้');
      if (!editingLogId) clearDraft();
      editingLogId = null;
      await refreshData(); toast('บันทึกงานเรียบร้อยแล้ว'); activeView = 'home'; renderNav(); renderView();
    } catch (err) {
      console.error(err); toast('บันทึกไม่สำเร็จ: ' + (err.message || ''));
    } finally { btn.disabled = false; }
  });

  // Report Form
  $('#report-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.submitter || $('#report-form button[type=submit]');
    btn.disabled = true;
    try {
      const { error } = await db.from('reports').insert({
        user_id: currentUser().id,
        week: Number($('#report-week').value),
        summary: $('#report-summary').value.trim(),
        link: safeUrl($('#report-link').value) || null,
        status: 'pending',
        feedback: ''
      });
      if (error) throw error;
      await refreshData(); toast('ส่งรายงานให้อาจารย์ตรวจแล้ว'); renderView();
    } catch (err) {
      console.error(err); toast('ส่งรายงานไม่สำเร็จ: ' + (err.message || ''));
    } finally { btn.disabled = false; }
  });

  // Filters & Reviews
  ['#report-search', '#report-status-filter', '#report-dept-filter'].forEach(s => $(s)?.addEventListener('input', () => $('#review-list').innerHTML = renderReviewReports()));
  ['#log-search', '#log-date-filter'].forEach(s => $(s)?.addEventListener('input', () => {
    const q = $('#log-search').value.toLowerCase(), d = $('#log-date-filter').value;
    $('#admin-log-list').innerHTML = renderLogs(state.logs.filter(l => (!d || l.date === d) && (`${userFor(l.userId)?.name || ''} ${l.location} ${l.detail}`).toLowerCase().includes(q)), true);
  }));

  $('#review-list')?.addEventListener('click', async e => {
    const qBtn = e.target.closest('[data-quick-feedback]');
    if (qBtn) {
      $(`[data-review-feedback="${qBtn.dataset.target}"]`).value = qBtn.dataset.quickFeedback;
      $(`[data-review-status="${qBtn.dataset.target}"]`).value = qBtn.dataset.setStatus;
      return;
    }
    const saveBtn = e.target.closest('[data-save-review]');
    if (saveBtn) {
      const id = saveBtn.dataset.saveReview;
      saveBtn.disabled = true;
      try {
        const { error } = await db.from('reports').update({
          status: $(`[data-review-status="${id}"]`).value,
          feedback: $(`[data-review-feedback="${id}"]`).value.trim()
        }).eq('id', id);
        if (error) throw error;
        await loadReports();
        toast('บันทึกผลตรวจแล้ว');
        $('#review-list').innerHTML = renderReviewReports();
        // The list intentionally keeps the active search/status/department filters.
      } catch (err) {
        console.error(err);
        toast('บันทึกผลตรวจไม่สำเร็จ: ' + (err.message || ''));
      } finally {
        saveBtn.disabled = false;
      }
    }
  });

  // Delete Actions
  $$('[data-delete-log]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('ต้องการลบบันทึกงานนี้หรือไม่?')) return;
    const { data, error } = await db.from('logs').delete().eq('id', b.dataset.deleteLog).select();
    if (error || !data?.length) return toast('ลบไม่สำเร็จ: ' + (error?.message || 'ไม่มีสิทธิ์ลบรายการนี้'));
    await refreshData(); toast('ลบบันทึกงานเรียบร้อยแล้ว'); renderView();
  }));
  $$('[data-delete-report]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('ต้องการลบรายงานนี้หรือไม่?')) return;
    const { error } = await db.from('reports').delete().eq('id', b.dataset.deleteReport);
    if (error) return toast('ลบไม่สำเร็จ: ' + error.message);
    await refreshData(); toast('ลบรายงานเรียบร้อยแล้ว'); renderView();
  }));
  $$('[data-delete-user]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('ลบบัญชีนี้รวมถึงข้อมูลทั้งหมดหรือไม่?')) return;
    const { error } = await db.rpc('admin_delete_user', { target_id: b.dataset.deleteUser });
    if (error) return toast('ลบบัญชีไม่สำเร็จ: ' + error.message);
    await refreshData(); toast('ลบบัญชีเรียบร้อยแล้ว'); renderView();
  }));

  $$('[data-user-role]').forEach(s => s.addEventListener('change', async () => {
    const { error } = await db.from('profiles').update({ role: s.value }).eq('id', s.dataset.userRole);
    if (error) { toast('ปรับบทบาทไม่สำเร็จ: ' + error.message); return renderView(); }
    await refreshData(); toast('ปรับบทบาทแล้ว');
  }));
  $$('[data-user-department]').forEach(s => s.addEventListener('change', async () => {
    const { error } = await db.from('profiles').update({ department: s.value || null }).eq('id', s.dataset.userDepartment);
    if (error) { toast('ปรับแผนกไม่สำเร็จ: ' + error.message); return renderView(); }
    await refreshData(); toast('ปรับแผนกแล้ว');
    if (s.dataset.userDepartment === currentUser().id) showApp();
  }));
  $$('[data-lightbox]').forEach(img => img.addEventListener('click', () => openLightbox(state.logs.find(l => l.id === img.dataset.lightbox)?.image)));
}

function openLightbox(img) {
  if (!img) return;
  $('#modal-root').innerHTML = `<div class="modal-backdrop" data-close-modal><div class="modal"><div class="modal-head"><h2>รูปภาพประกอบการทำงาน</h2><button class="icon-btn" data-close-modal>×</button></div><img class="lightbox-image" src="${esc(img)}" alt="รูปภาพ"></div></div>`;
  $$('[data-close-modal]').forEach(el => el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-close-modal]')) $('#modal-root').innerHTML = ''; }));
}

// 21st.dev Magnetic Physics & Parallax Engine
function initMagneticButtons() {
  $$('.magnetic').forEach(el => {
    let bounds;
    el.addEventListener('mouseenter', () => { bounds = el.getBoundingClientRect(); });
    el.addEventListener('mousemove', e => {
      if (!bounds) bounds = el.getBoundingClientRect();
      const x = e.clientX - bounds.left - bounds.width / 2, y = e.clientY - bounds.top - bounds.height / 2;
      if (window.gsap) gsap.to(el, { x: x * 0.35, y: y * 0.35, scale: 1.04, duration: 0.3, ease: 'power2.out', overwrite: 'auto' });
      else el.style.transform = `translate3d(${x * 0.3}px, ${y * 0.3}px, 0) scale(1.04)`;
    });
    el.addEventListener('mouseleave', () => {
      bounds = null;
      if (window.gsap) gsap.to(el, { x: 0, y: 0, scale: 1, duration: 0.8, ease: 'elastic.out(1, 0.3)', overwrite: 'auto' });
      else el.style.transform = 'translate3d(0, 0, 0) scale(1)';
    });
  });
}

function initParallax() {
  if (!window.gsap || matchMedia('(pointer: coarse)').matches) return;
  const giant = $('.footer-giant-bg-text');
  if (!giant) return;
  window.addEventListener('mousemove', e => {
    const dx = (e.clientX / window.innerWidth - 0.5) * 2;
    const dy = (e.clientY / window.innerHeight - 0.5) * 2;
    gsap.to(giant, { x: dx * 6, y: dy * 6, duration: 1, ease: 'power2.out', overwrite: 'auto' });
  });
}

// Boot
async function boot() {
  setTheme(localStorage.getItem(THEME_KEY) || 'dark');
  try {
    await loadDepartments();
  } catch (err) {
    console.error(err);
    toast('เชื่อมต่อฐานข้อมูลไม่สำเร็จ: ' + (err.message || ''), 6000);
  }
  renderDepartmentOptions();

  db.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      state.authUser = null; state.profile = null;
      showAuth();
    }
  });

  const { data: { session } } = await db.auth.getSession();
  if (session?.user && !isRecovery) {
    await enterApp();
  } else {
    showAuth();
  }

  initMagneticButtons();
  initParallax();
  if (isRecovery && session?.user) switchAuthTab('reset');
  else if (isRecovery || linkFailed) { switchAuthTab('forgot'); toast('ลิงก์หมดอายุหรือใช้ไปแล้ว กรุณาขอลิงก์ใหม่', 8000); }
  else switchAuthTab('login');
}

boot();
