// Session handling, routing, layout and the core pages (login, setup, dashboard, payments).
import {
  onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword, updatePassword,
  reauthenticateWithCredential, EmailAuthProvider, setPersistence, browserLocalPersistence, browserSessionPersistence,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where, onSnapshot, writeBatch,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  ctx, S, ROLES, COMMITTEE_ROLES, codeOf, clabel, ctag, roleOf, roleLabel, centerPassword, isCommittee, PAYMENT_METHODS, $, $$, esc, money, todayISO, currentPeriod, shiftPeriod, periodLabel, fmtDate,
  fmtDateTime, nl2br, nowISO, firstName, memberKey, loginKey, newCode, makeEmail, parseAmount, badge, stat, options, toast, friendlyError,
  onSubmit, audit, readProof, fundSummary, centerPeriodStatus, complianceMatrix, monthReport, yearTrend, memberLines,
  memberTotal, trendChart, sumBy, byId, isAdmin, isOfficer, isAccountant, balanceAt, opening, centerName,
} from './lib.js';
import { CONSTITUTION_TEMPLATE } from './constitution-template.js';
import * as P from './pages.js';

const db = () => ctx.db;

// ============================================================================
// Session & live data
// ============================================================================
let loginNotice = '';

export function start() {
  window.addEventListener('hashchange', () => render());
  onAuthStateChanged(ctx.auth, handleAuth);
}

function stopSubs() { S.unsubs.forEach((u) => u()); S.unsubs = []; }

async function handleAuth(user) {
  if (S.busySetup) return;
  stopSubs();
  S.user = user; S.me = null;
  if (!user) { render(); return; }
  try {
    const snap = await withRetry(() => getDoc(doc(db(), 'users', user.uid)));
    if (!snap.exists() || snap.data().active !== true) {
      loginNotice = snap.exists() ? 'Your account has been removed. Please contact your center accountant or the welfare committee.'
        : 'This login is no longer valid (your password may have been reset). Use your new temporary password.';
      await signOut(ctx.auth);
      return;
    }
    S.me = snap.data();
    $('#app').innerHTML = '<div class="loading"><div><div class="spinner"></div>Loading records…</div></div>';
    await subscribeAll();
    render();
  } catch (e) {
    console.error(e);
    const denied = String(e?.code || '').includes('permission-denied');
    $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="alert alert-danger">${esc(friendlyError(e))}</div>
      ${denied ? '<p class="small muted">The database refused to load your profile. This usually means the security rules in Firebase (Firestore Database → Rules) are not the latest <code>firestore.rules</code> — ask a committee member to publish them again.</p>' : ''}
      <div class="btn-row"><button class="btn" id="retry">Try again</button><button class="btn btn-ghost" id="errLogout">Log out</button></div></div></div>`;
    $('#retry').onclick = () => location.reload();
    $('#errLogout').onclick = () => logout().then(() => location.reload());
  }
}

const docsOf = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
let renderTimer = null;
// Live pages refresh when data changes, but never while someone is part-way through filling in a
// form on the page (that would wipe what they typed or the file they attached).
let formDirty = false;
document.addEventListener('input', (e) => { if (e.target.closest('#content form') && !e.target.closest('form[data-filter]')) formDirty = true; }, true);
document.addEventListener('change', (e) => { if (e.target.closest('#content form') && !e.target.closest('form[data-filter]')) formDirty = true; }, true);
document.addEventListener('form-saved', () => { formDirty = false; scheduleRender(); });
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (!currentView?.live) return updateChrome();
    if (formDirty) { renderTimer = setTimeout(scheduleRender, 1500); return; } // try again once the form is saved or left
    render();
  }, 60);
}
function sub(ref, apply) {
  return new Promise((resolve) => {
    let first = true;
    const u = onSnapshot(ref, (snap) => {
      apply(snap);
      if (first) { first = false; resolve(); } else scheduleRender();
    }, (err) => {
      console.error(err);
      if (first) { first = false; resolve(); }
    });
    S.unsubs.push(u);
  });
}
function subscribeAll() {
  const d = db();
  const jobs = [
    sub(doc(d, 'users', S.user.uid), (s) => {
      if (!s.exists() || s.data().active !== true) { loginNotice = 'Your access has changed. Please log in again.'; signOut(ctx.auth); return; }
      S.me = s.data();
    }),
    sub(doc(d, 'config', 'public'), (s) => { S.pub = s.data() || {}; }),
    sub(doc(d, 'config', 'finance'), (s) => { S.fin = s.data() || { monthlyDue: 0, openingBalance: 0 }; }),
    sub(collection(d, 'centers'), (s) => { S.centers = docsOf(s).sort((a, b) => a.id.localeCompare(b.id)); }),
    sub(collection(d, 'remittances'), (s) => { S.remittances = docsOf(s); }),
    sub(collection(d, 'claims'), (s) => { S.claims = docsOf(s); }),
    sub(collection(d, 'expenses'), (s) => { S.expenses = docsOf(s); }),
    sub(collection(d, 'notices'), (s) => { S.notices = docsOf(s); }),
    sub(collection(d, 'constitution'), (s) => { S.constitution = docsOf(s).sort((a, b) => a.position - b.position); }),
  ];
  S.members = []; S.claimsPriv = {}; S.myMember = null;
  if (isOfficer()) {
    jobs.push(sub(collection(d, 'claimsPrivate'), (s) => { S.claimsPriv = Object.fromEntries(s.docs.map((x) => [x.id, x.data()])); }));
    jobs.push(sub(collection(d, 'members'), (s) => { S.members = docsOf(s); }));
  } else if (isAccountant()) {
    jobs.push(sub(query(collection(d, 'members'), where('centerId', '==', S.me.centerId)), (s) => { S.members = docsOf(s); }));
  } else {
    jobs.push(sub(doc(d, 'members', S.me.memberKey), (s) => { S.members = s.exists() ? [{ id: s.id, ...s.data() }] : []; }));
  }
  return Promise.all(jobs);
}

export async function logout() {
  stopSubs();
  await signOut(ctx.auth);
  location.hash = '';
}

// ============================================================================
// Staff accounts (shared by staff pages and import)
// ============================================================================
export async function recountStaff(centerId) {
  const snap = await getDocs(query(collection(db(), 'members'), where('centerId', '==', centerId)));
  const count = snap.docs.filter((d) => d.data().active !== false).length;
  await updateDoc(doc(db(), 'centers', centerId), { staffCount: count });
}

// Creates the Firebase login + profile for one person.
// Accountants and members log in with: center + surname + the CENTER CODE.
// Committee members log in with: their center + surname + a personal code (returned here).
export async function createStaffAccount({ centerId, surname, otherNames = '', loginName = '', phone = '', role = 'member', active = true }, { recount = true } = {}) {
  surname = String(surname || '').trim();
  otherNames = String(otherNames || '').trim();
  loginName = String(loginName || surname).trim().replace(/\s+/g, ' ');
  if (!surname) throw new Error('Surname is required.');
  if (!loginKey(loginName)) throw new Error('Login name must contain letters or numbers.');
  if (!ROLES[role]) throw new Error('Invalid role.');
  const fullName = `${otherNames} ${surname}`.trim();
  const key = memberKey(centerId, loginName);
  if ((await getDoc(doc(db(), 'logins', key))).exists()) {
    const suggestion = otherNames ? `${surname} ${otherNames.split(' ')[0]}` : `${surname} 2`;
    throw new Error(`Someone at ${centerId} already logs in as "${loginName}". Give ${fullName} a different login name, e.g. "${suggestion}".`);
  }
  const method = role === 'committee' ? 'password' : 'center';
  const code = method === 'password' ? newCode() : null;
  const email = makeEmail(key);
  const pwCode = codeOf(centerId);
  const cred = await createUserWithEmailAndPassword(ctx.secondaryAuth, email, code || centerPassword(pwCode));
  await signOut(ctx.secondaryAuth);
  const b = writeBatch(db());
  b.set(doc(db(), 'users', cred.user.uid), { memberKey: key, role, centerId, active, mustChange: false, fullName, loginName });
  b.set(doc(db(), 'members', key), { loginName, surname, otherNames, centerId, fullName, phone, role, active, uid: cred.user.uid, joinedOn: todayISO(), createdAt: nowISO() });
  b.set(doc(db(), 'logins', key), { email, centerId, method, ...(method === 'center' ? { pwCode } : {}) });
  await b.commit();
  if (recount) await recountStaff(centerId);
  await audit('staff.create', `${fullName} added at ${centerId} as ${ROLES[role]}`);
  return { method, code, loginName };
}

// Committee members get a new personal code; everyone else goes back to logging in with the center code.
export async function resetStaffPassword(member) {
  const method = roleOf(member.role) === 'committee' ? 'password' : 'center';
  const code = method === 'password' ? newCode() : null;
  const email = makeEmail(member.id);
  const pwCode = codeOf(member.centerId);
  const cred = await createUserWithEmailAndPassword(ctx.secondaryAuth, email, code || centerPassword(pwCode));
  await signOut(ctx.secondaryAuth);
  const old = await getDoc(doc(db(), 'users', member.uid));
  const b = writeBatch(db());
  b.set(doc(db(), 'users', cred.user.uid), {
    memberKey: member.id, role: member.role, centerId: member.centerId, active: member.active !== false,
    mustChange: false, fullName: member.fullName, loginName: member.loginName,
  });
  if (old.exists()) b.delete(doc(db(), 'users', member.uid));
  b.update(doc(db(), 'members', member.id), { uid: cred.user.uid });
  b.set(doc(db(), 'logins', member.id), { email, centerId: member.centerId, method, ...(method === 'center' ? { pwCode } : {}) });
  await b.commit();
  await audit('staff.reset_password', `Login reset for ${member.fullName} (${member.centerId})`);
  return { method, code, loginName: member.loginName };
}

// ============================================================================
// Router
// ============================================================================
const C = COMMITTEE_ROLES;
const ROUTES = [
  ['', dashboardPage, { live: true }],
  ['mine', minePage, { live: true }],
  ['payments', paymentsPage, { live: true }],
  ['payments/new', newPaymentPage, { roles: ['accountant', ...C] }],
  ['payments/:id', paymentDetailPage, { live: true }],
  ['tracker', trackerPage, { live: true }],
  ['ledger', ledgerPage, { live: true }],
  ['claims', P.claimsPage, { live: true }],
  ['claims/new', P.newClaimPage, { roles: C }],
  ['claims/:id', P.claimDetailPage, { live: true }],
  ['expenses', P.expensesPage, { live: true }],
  ['expenses/new', P.newExpensePage, { roles: C }],
  ['reports', P.monthlyReportPage, { live: true }],
  ['reports/annual', P.annualReportPage, { live: true }],
  ['constitution', P.constitutionPage, { live: true }],
  ['constitution/edit', P.editConstitutionPage, { roles: C }],
  ['notices', P.noticesPage, { live: true }],
  ['audit', P.auditPage, { roles: C }],
  ['staff', P.staffPage, { live: true, roles: ['accountant', ...C] }],
  ['staff/new', P.editStaffPage, { roles: ['accountant', ...C] }],
  ['staff/import', P.importStaffPage, { roles: C }],
  ['staff/:id', P.editStaffPage, { roles: ['accountant', ...C] }],
  ['centers', P.centersPage, { roles: C }],
  ['settings', P.settingsPage, { roles: C }],
  ['password', passwordPage, { roles: ['accountant', ...C] }],
];

export function go(path) { location.hash = `#/${path}`; }
export function parseHash() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [path, qs] = h.split('?');
  return { parts: path.split('/').filter(Boolean), q: new URLSearchParams(qs || '') };
}
function matchRoute(parts) {
  for (const [pattern, fn, opts] of ROUTES) {
    const pp = pattern.split('/').filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params = {};
    if (pp.every((seg, i) => (seg.startsWith(':') ? ((params[seg.slice(1)] = parts[i]), true) : seg === parts[i]))) {
      if (!pattern.includes(':') || !ROUTES.some(([p]) => p === parts.join('/'))) return { fn, opts, params };
    }
  }
  return null;
}

let currentView = null;
let renderSeq = 0;
export async function render() {
  const seq = ++renderSeq;
  if (!S.user || !S.me) { currentView = null; if (!S.user) await loggedOutPage(); return; }
  if (S.me.mustChange) { currentView = null; return paint(passwordPage({}, true)); }
  const { parts, q } = parseHash();
  const m = matchRoute(parts);
  let view;
  if (!m) view = { title: 'Not found', html: '<div class="card empty"><h2>Page not found</h2><a class="btn" href="#/">Back to dashboard</a></div>' };
  else if (m.opts.roles && !m.opts.roles.includes(S.me.role)) view = { title: 'No access', html: '<div class="card empty"><h2>403</h2><p>You do not have permission to view this page.</p><a class="btn" href="#/">Back to dashboard</a></div>' };
  else {
    try {
      const pending = m.fn({ ...m.params, q });
      if (pending instanceof Promise && $('#content')) $('#content').innerHTML = '<div class="loading"><div><div class="spinner"></div>Loading…</div></div>';
      view = await pending;
      view.live = !!m.opts.live && view.live !== false;
    } catch (e) {
      console.error(e);
      view = { title: 'Error', html: `<div class="alert alert-danger">${esc(friendlyError(e))}</div>` };
    }
  }
  if (seq !== renderSeq) return;
  const keepScroll = currentView && currentView.key === location.hash ? window.scrollY : 0;
  view.key = location.hash;
  currentView = view;
  paint(view);
  window.scrollTo(0, keepScroll);
}

// ============================================================================
// Layout
// ============================================================================
function navLink(path, label, active) {
  return `<a href="#/${path}" class="${active ? 'active' : ''}">${label}</a>`;
}
function shell(view) {
  const { parts } = parseHash();
  const p = parts.join('/');
  const is = (x) => p === x;
  const starts = (x) => p === x || p.startsWith(`${x}/`);
  const org = S.pub?.orgName || 'Welfare Association';
  return `<div class="shell">
  <aside class="sidebar" id="sidebar">
    <div class="brand"><div class="brand-mark">W</div><div><div class="brand-name">${esc(org)}</div><div class="brand-sub">Welfare Portal</div></div></div>
    <nav>
      <div class="nav-label">Overview</div>
      ${navLink('', '🏠 Dashboard', is(''))}
      ${navLink('mine', '💰 My contributions', is('mine'))}
      ${navLink('notices', '📢 Notice board', is('notices'))}
      ${navLink('constitution', '📜 Constitution', starts('constitution'))}
      <div class="nav-label">Transparency</div>
      ${navLink('payments', '🧾 Center payments', starts('payments') && !is('payments/new'))}
      ${navLink('tracker', '✅ Payment tracker', is('tracker'))}
      ${navLink('claims', '🤝 Claims', starts('claims') && !is('claims/new'))}
      ${navLink('expenses', '💸 Expenses', is('expenses'))}
      ${navLink('ledger', '📒 Cash book', is('ledger'))}
      ${navLink('reports', '📊 Reports', starts('reports'))}
      ${isAccountant() || isCommittee() ? '<div class="nav-label">Manage</div>' : ''}
      ${isAccountant() || isCommittee() ? navLink('payments/new', '➕ Record payment', is('payments/new')) : ''}
      ${isCommittee() ? navLink('claims/new', '➕ New claim', is('claims/new')) + navLink('expenses/new', '➕ Add expense', is('expenses/new')) : ''}
      ${isAccountant() || isCommittee() ? navLink('staff', isAccountant() ? '👥 My center\'s members' : '👥 Members & roles', starts('staff')) : ''}
      ${isCommittee() ? navLink('centers', '🏢 Centers', is('centers')) + navLink('audit', '🕵️ Audit trail', is('audit')) + navLink('settings', '⚙️ Settings', is('settings')) : ''}
    </nav>
  </aside><div class="sidebar-bg" id="sidebarBg"></div>
  <div class="main">
    <header class="topbar">
      <button class="menu-btn" id="menuBtn" aria-label="Menu">☰</button>
      <div class="topbar-title">${esc(view.title || '')}</div>
      <div class="user-chip" tabindex="0">
        <div class="avatar">${esc((S.me.fullName || '?')[0])}</div>
        <div class="user-meta"><div class="user-name">${esc(S.me.fullName)}</div><div class="user-sub">${esc(ctag(S.me.centerId))} · ${esc(roleLabel(S.me.role))}</div></div>
        <div class="user-menu">${isAccountant() || isCommittee() ? '<a href="#/password">Set my own password</a>' : ''}<a href="#" id="logoutBtn">Log out</a></div>
      </div>
    </header>
    <main class="content" id="content">${view.html}</main>
    <footer class="footer">${esc(org)} · Every payment, claim and expense is recorded and audited.</footer>
  </div></div>`;
}
function paint(view) {
  formDirty = false;
  document.title = `${view.title || 'Welfare'} · ${S.pub?.orgName || 'Welfare Portal'}`;
  $('#app').innerHTML = S.me && !S.me.mustChange ? shell(view) : `<div class="auth-wrap"><div class="auth-card wide">${view.html}</div></div>`;
  const menu = $('#menuBtn');
  if (menu) {
    menu.onclick = () => $('#sidebar').classList.toggle('open');
    $('#sidebarBg').onclick = () => $('#sidebar').classList.remove('open');
    $$('#sidebar a').forEach((a) => a.addEventListener('click', () => $('#sidebar').classList.remove('open')));
  }
  const lo = $('#logoutBtn');
  if (lo) lo.onclick = (e) => { e.preventDefault(); logout(); };
  $$('form[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => { if (!confirm(f.dataset.confirm)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true));
  // GET-style filter forms update the address
  $$('form[data-filter]').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault();
    const qs = new URLSearchParams([...new FormData(f)].filter(([, v]) => v !== '')).toString();
    go(`${f.dataset.filter}${qs ? `?${qs}` : ''}`);
  }));
  $$('[data-autosubmit]').forEach((el) => el.addEventListener('change', () => el.form.requestSubmit()));
  if (view.bind) view.bind($('#app'));
}
function updateChrome() { /* forms stay untouched while data changes in the background */ }

// ============================================================================
// Logged-out pages: login and first-time setup
// ============================================================================
// Retries a few times: on a weak mobile signal the first attempt often fails with "client is offline".
async function withRetry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      const transient = /offline|unavailable|network/i.test(`${e?.code} ${e?.message}`);
      if (!transient || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

async function loggedOutPage() {
  $('#app').innerHTML = '<div class="loading"><div><div class="spinner"></div>Loading…</div></div>';
  let pub = null, centers = [];
  try {
    const p = await withRetry(() => getDoc(doc(db(), 'config', 'public')));
    pub = p.exists() ? p.data() : null;
    if (pub) centers = docsOf(await withRetry(() => getDocs(collection(db(), 'centers')))).filter((c) => c.active !== false).sort((a, b) => a.id.localeCompare(b.id));
  } catch (e) {
    const denied = String(e?.code || '').includes('permission-denied');
    $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="alert alert-danger">${esc(friendlyError(e))}</div>
      ${denied ? '<p class="small muted">The database security rules are blocking access. A committee member should check Firestore Database → Rules.</p>' : ''}
      <button class="btn btn-block" id="retryLoad">Try again</button></div></div>`;
    $('#retryLoad').onclick = () => loggedOutPage();
    return;
  }
  S.pub = pub;
  if (!pub) return setupPage();
  document.title = `Log in · ${pub.orgName}`;
  const notice = loginNotice; loginNotice = '';
  $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-card">
    <div class="brand center"><div class="brand-mark">W</div></div>
    <h1>${esc(pub.orgName)}</h1>
    <p class="muted">Choose your center, type your surname, and enter your <b>center code</b> as the password.</p>
    ${notice ? `<div class="alert alert-info">${esc(notice)}</div>` : ''}
    <form class="form" id="loginForm">
      <label>Center <select name="center" required>${options(centers.map((c) => [c.id, c.name]), localStorage.getItem('lastCenter') || '', 'Select your center…')}</select></label>
      <label>Surname <input name="staff" required autocomplete="username" placeholder="e.g. Mensah" autocapitalize="words"></label>
      <label>Password <small>(your center code, e.g. GH0101 — or your own password if you set one)</small><input type="password" name="password" required autocomplete="current-password" autocapitalize="characters"></label>
      <label class="check"><input type="checkbox" name="remember" checked> Keep me logged in on this device</label>
      <button class="btn btn-block" type="submit">Log in</button>
    </form>
    <p class="muted small">Can't log in? Ask your center accountant or a welfare committee member to check your surname is registered.</p>
  </div></div>`;
  onSubmit($('#loginForm'), async (f) => {
    const key = memberKey(f.get('center'), f.get('staff'));
    const login = await withRetry(() => getDoc(doc(db(), 'logins', key)));
    if (!login.exists()) throw new Error('Center, surname or password is incorrect. If two people at your center share a surname, your accountant will tell you your login name.');
    try { localStorage.setItem('lastCenter', f.get('center')); } catch (_) { /* private mode */ }
    await setPersistence(ctx.auth, f.get('remember') ? browserLocalPersistence : browserSessionPersistence);
    const typed = f.get('password').trim();
    // People who log in with the center code: turn the typed code into their stored secret.
    const secret = login.data().method === 'center' ? centerPassword(typed) : typed;
    try {
      await withRetry(() => signInWithEmailAndPassword(ctx.auth, login.data().email, secret));
    } catch (e) {
      if (String(e?.code).includes('network')) {
        throw new Error('The database was reached, but the Google sign-in service (identitytoolkit.googleapis.com) could not be reached from this network. Try Wi-Fi instead of mobile data (or the other way round), or another network, then log in again.');
      }
      throw e;
    }
  });
}

// "GH0101, Center name" per line -> [{code, name}]
export function parseCenterList(text) {
  const out = [];
  String(text).split('\n').map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
    const m = line.match(/^([^,\t]+)[,\t]\s*(.+)$/);
    if (!m) throw new Error(`Line ${i + 1}: write it as "code, name".`);
    const code = m[1].trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9-]+$/.test(code)) throw new Error(`Line ${i + 1}: center code "${m[1].trim()}" can only use letters, numbers and dashes.`);
    if (out.some((c) => c.code === code)) throw new Error(`Center code ${code} is listed twice.`);
    out.push({ code, name: m[2].trim() });
  });
  if (!out.length) throw new Error('Enter at least one center.');
  return out;
}

function setupPage() {
  document.title = 'First-time setup';
  $('#app').innerHTML = `<div class="auth-wrap"><div class="auth-card wide">
    <div class="brand center"><div class="brand-mark">W</div></div>
    <h1>Welcome! Let's set up your cluster welfare portal</h1>
    <p class="muted">This page appears only once. You will be the first <b>welfare committee</b> member and can then add accountants and other committee members.</p>
    <form class="form" id="setupForm">
      <label>Association name <input name="org" required value="Afadzato Guan Welfare"></label>
      <div class="row"><label class="grow">Currency <input name="currency" required value="GH₵"></label>
      <label class="grow">Monthly contribution per staff <input name="due" type="number" step="0.01" min="0.01" required value="50"></label></div>
      <label>Money already in the fund <input name="opening" type="number" step="0.01" min="0" value="0"></label>
      <label>Centers in the cluster <small>One center per line: <b>center code, center name</b>. Staff will log in with the center code.</small>
        <textarea name="centers" rows="9" required placeholder="GH0101, Name of first center&#10;GH0102, Name of second center">${Array.from({ length: 14 }, (_, i) => `C${String(i + 1).padStart(2, '0')}, Center ${i + 1}`).join('\n')}</textarea></label>
      <p class="small muted" id="centerCount"></p>
      <hr>
      <h2>Your committee login</h2>
      <label>Your center <select name="adminCenter" required></select></label>
      <div class="row"><label class="grow">Your surname <small>(you will log in with this)</small><input name="surname" required autocapitalize="words"></label>
      <label class="grow">Other names <input name="otherNames" autocapitalize="words"></label></div>
      <label>Password <small>(at least 8 characters)</small><input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
      <label>Confirm password <input name="password2" type="password" minlength="8" required autocomplete="new-password"></label>
      <button class="btn btn-block" type="submit">Create portal</button>
    </form>
  </div></div>`;
  const area = $('#setupForm [name=centers]'), sel = $('#setupForm [name=adminCenter]');
  const refreshCenters = () => {
    let list = [], err = '';
    try { list = parseCenterList(area.value); } catch (e) { err = e.message; }
    const keep = sel.value;
    sel.innerHTML = options(list.map((c) => [c.code, `${c.code} — ${c.name}`]), keep);
    $('#centerCount').textContent = err || `${list.length} center(s)`;
    $('#centerCount').className = err ? 'small neg' : 'small muted';
  };
  area.addEventListener('input', refreshCenters);
  refreshCenters();
  onSubmit($('#setupForm'), async (f) => {
    const list = parseCenterList(f.get('centers'));
    const centers = list.map((c) => c.code);
    const n = centers.length;
    const adminCenter = f.get('adminCenter');
    if (!centers.includes(adminCenter)) throw new Error('Choose your center.');
    if (f.get('password') !== f.get('password2')) throw new Error('The passwords do not match.');
    if (f.get('password').length < 8) throw new Error('Password must be at least 8 characters.');
    const surname = f.get('surname').trim();
    const otherNames = f.get('otherNames').trim();
    const loginName = surname;
    const fullName = `${otherNames} ${surname}`.trim();
    if (!loginKey(surname)) throw new Error('Enter your surname.');
    const key = memberKey(adminCenter, loginName);
    const email = makeEmail(key);
    S.busySetup = true;
    try {
      const cred = await createUserWithEmailAndPassword(ctx.auth, email, f.get('password'));
      const uid = cred.user.uid;
      const d = db();
      const b = writeBatch(d);
      b.set(doc(d, 'config', 'public'), { orgName: f.get('org').trim(), currency: f.get('currency').trim(), setupAt: nowISO() });
      b.set(doc(d, 'config', 'finance'), { monthlyDue: parseAmount(f.get('due'), 'Monthly contribution'), openingBalance: parseAmount(f.get('opening') || 0, 'Opening balance', true) });
      list.forEach((c) => b.set(doc(d, 'centers', c.code), { code: c.code, name: c.name, location: '', active: true, staffCount: c.code === adminCenter ? 1 : 0 }));
      b.set(doc(d, 'users', uid), { memberKey: key, role: 'committee', centerId: adminCenter, active: true, mustChange: false, fullName, loginName });
      b.set(doc(d, 'members', key), { loginName, surname, otherNames, centerId: adminCenter, fullName, phone: '', role: 'committee', active: true, uid, joinedOn: todayISO(), createdAt: nowISO() });
      b.set(doc(d, 'logins', key), { email, centerId: adminCenter, method: 'password' });
      const org = f.get('org').trim();
      CONSTITUTION_TEMPLATE.forEach((a, i) => b.set(doc(collection(d, 'constitution')), {
        ...a, body: a.body.replace('the Staff Welfare Association', `the ${org}`).replace('all fourteen (14) centers of the organisation', `all ${n} centers of the cluster`),
        position: i, updatedAt: nowISO(),
      }));
      b.set(doc(collection(d, 'audit')), { uid, name: fullName, centerId: adminCenter, action: 'setup', summary: `Portal set up with ${n} centers`, at: nowISO() });
      await b.commit();
      toast(`Portal created. You log in with center ${adminCenter}, surname ${surname} and your password.`);
      S.busySetup = false;
      location.hash = '#/';
      await handleAuth(cred.user);
    } finally {
      S.busySetup = false;
    }
  });
}

function passwordPage(_params, forced = false) {
  return {
    title: 'Set my own password',
    html: `<div class="card narrow">
      <h2>Set my own password</h2>
      <p class="muted">${isAccountant() ? 'You now log in with the center code, which other staff also know. Setting a password only you know stops anyone else from adding or removing members or recording payments in your name. After this, log in with your surname and this new password.' : 'Choose a password only you know.'}</p>
      ${forced ? `<div class="alert alert-info">Welcome, ${esc(firstName(S.me.fullName))}! For your security, please choose your own code before continuing.</div>` : ''}
      <form class="form" id="pwForm">
        <label>Current password <small>${isAccountant() ? '(the center code, unless you already set your own)' : ''}</small><input type="password" name="current" required autocomplete="current-password"></label>
        <label>New password <small>(at least 6 characters)</small><input type="password" name="new" minlength="6" required autocomplete="new-password"></label>
        <label>Confirm new password <input type="password" name="confirm" minlength="6" required autocomplete="new-password"></label>
        <div class="btn-row"><button class="btn" type="submit">Save password</button>${forced ? '<button type="button" class="btn btn-ghost" id="pwLogout">Log out</button>' : ''}</div>
      </form></div>`,
    bind(root) {
      const lo = $('#pwLogout', root);
      if (lo) lo.onclick = logout;
      onSubmit($('#pwForm', root), async (f) => {
        if (f.get('new').length < 6) throw new Error('New password must be at least 6 characters.');
        if (f.get('new') !== f.get('confirm')) throw new Error('The two new passwords do not match.');
        if (f.get('new') === f.get('current')) throw new Error('Choose a password different from the current one.');
        const user = ctx.auth.currentUser;
        const login = (await getDoc(doc(db(), 'logins', S.me.memberKey))).data() || {};
        const current = login.method === 'center' ? centerPassword(f.get('current')) : f.get('current');
        try {
          await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
        } catch (e) { throw new Error('Your current password is incorrect.'); }
        await updatePassword(user, f.get('new'));
        if (login.method !== 'password') await updateDoc(doc(db(), 'logins', S.me.memberKey), { method: 'password' });
        if (S.me.mustChange) await updateDoc(doc(db(), 'users', user.uid), { mustChange: false });
        S.me.mustChange = false;
        await audit('password', `${S.me.fullName} set their own password`);
        toast('Password saved. Use it next time you log in.');
        go('');
        render();
      });
    },
  };
}

// ============================================================================
// Dashboard
// ============================================================================
function dashboardPage() {
  const last = shiftPeriod(currentPeriod(), -1);
  const year = new Date().getFullYear();
  const sum = fundSummary();
  const lines = memberLines(S.me.memberKey);
  const live = lines.filter((l) => l.rem.status !== 'rejected');
  const yearLines = live.filter((l) => l.period.startsWith(String(year)));
  const report = monthReport(last);
  const myRow = report.centers.find((r) => r.center.id === S.me.centerId);
  const pendingReviews = isOfficer() ? S.remittances.filter((r) => r.status === 'pending').length : 0;
  const awaiting = sum.awaiting;
  const notices = [...S.notices].sort((a, b) => (b.pinned - a.pinned) || b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  const recentClaims = S.claims.filter((c) => c.status === 'paid').sort((a, b) => b.paidOn.localeCompare(a.paidOn)).slice(0, 5);
  const recentExp = [...S.expenses].sort((a, b) => b.spentOn.localeCompare(a.spentOn)).slice(0, 5);
  return {
    title: 'Dashboard',
    html: `
    <div class="welcome"><div><h1>Hello, ${esc(firstName(S.me.fullName))} 👋</h1>
      <p class="muted">${esc(clabel(S.me.centerId))}</p></div>
      ${isAccountant() || isCommittee() ? '<a class="btn" href="#/payments/new">➕ Record a payment</a>' : ''}
      ${isOfficer() ? '<a class="btn" href="#/claims/new">➕ New claim</a>' : ''}
    </div>
    ${pendingReviews || (awaiting && isCommittee()) ? `<div class="todo">
      ${pendingReviews ? `<a class="todo-item" href="#/payments?status=pending">🔎 <b>${pendingReviews}</b> center payment(s) waiting for you to verify the proof</a>` : ''}
      ${awaiting && isCommittee() ? `<a class="todo-item" href="#/claims?status=awaiting_payment">💳 <b>${awaiting}</b> approved claim(s) waiting for payment</a>` : ''}
    </div>` : ''}
    <div class="stats">
      ${stat('Welfare fund balance', money(sum.balance), 'After all claims & expenses', 'tone-primary')}
      ${stat('My total contributions', money(sumBy(live, (l) => l.amount)), 'Since I joined')}
      ${stat(`My contributions ${year}`, money(sumBy(yearLines, (l) => l.amount)), `${new Set(yearLines.map((l) => l.period)).size} month(s) recorded`)}
      ${stat('Paid out in claims', money(sum.claimsPaid), 'Beneficiaries kept confidential')}
    </div>
    <div class="grid-2">
      <section class="card"><div class="card-head"><h2>Money in &amp; out — ${year}</h2><a href="#/reports/annual">Annual report →</a></div>${trendChart(yearTrend(year))}</section>
      <section class="card"><div class="card-head"><h2>Auto report · ${esc(periodLabel(last))}</h2><a href="#/reports?period=${last}">Full report →</a></div>
        <dl class="kv">
          <dt>Opening balance</dt><dd>${money(report.opening)}</dd>
          <dt>Verified income</dt><dd class="pos">+ ${money(report.income)}</dd>
          <dt>Claims paid</dt><dd class="neg">− ${money(report.claimsPaid)}</dd>
          <dt>Expenses</dt><dd class="neg">− ${money(report.expenses)}</dd>
          <dt class="strong">Closing balance</dt><dd class="strong">${money(report.closing)}</dd>
        </dl>
        <div class="progress-wrap"><div class="progress-label"><span>${report.paidCenters} of ${report.centers.length} centers paid</span><span>${Math.round(report.rate)}% collected</span></div>
          <div class="progress"><div style="width:${Math.min(100, report.rate)}%"></div></div></div>
        ${myRow ? `<p class="small">Your center (${esc(ctag(myRow.center.id))}) for ${esc(periodLabel(last))}: ${badge(myRow.status)} ${money(myRow.paid)} of ${money(myRow.expected)}</p>` : ''}
      </section>
    </div>
    <section class="card"><div class="card-head"><h2>Center payments · ${esc(periodLabel(last))}</h2><a href="#/tracker">Full-year tracker →</a></div>
      <div class="center-grid">${report.centers.map((r) => `<a class="center-tile st-${r.status}" href="#/payments?center=${esc(r.center.id)}&period=${last}">
        <div class="ct-code">${esc(ctag(r.center.id))}</div>${isCommittee() ? `<div class="ct-name">${esc(r.center.name)}</div>` : ''}<div class="ct-amt">${money(r.paid)}</div>${badge(r.status)}</a>`).join('')}</div>
    </section>
    <div class="grid-3">
      <section class="card"><div class="card-head"><h2>My recent contributions</h2><a href="#/mine">Statement →</a></div>
        ${lines.length ? `<table class="table compact"><tbody>${lines.slice(0, 6).map((l) => `<tr><td>${esc(periodLabel(l.period))}</td><td class="num">${money(l.amount)}</td><td>${badge(l.rem.status)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No contributions recorded for you yet.</p>'}
      </section>
      <section class="card"><div class="card-head"><h2>Recent claims paid</h2><a href="#/claims">All →</a></div>
        ${recentClaims.length ? `<table class="table compact"><tbody>${recentClaims.map((c) => `<tr><td>${esc(c.claimType)}<div class="muted small">${fmtDate(c.paidOn)}</div></td><td class="num">${money(c.amountPaid)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No claims paid yet.</p>'}
      </section>
      <section class="card"><div class="card-head"><h2>Recent expenses</h2><a href="#/expenses">All →</a></div>
        ${recentExp.length ? `<table class="table compact"><tbody>${recentExp.map((x) => `<tr><td>${esc(x.category)}<div class="muted small">${fmtDate(x.spentOn)}</div></td><td class="num">${money(x.amount)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No expenses recorded.</p>'}
      </section>
    </div>
    ${notices.length ? `<section class="card"><div class="card-head"><h2>Notice board</h2><a href="#/notices">All notices →</a></div>
      ${notices.map((n) => `<article class="notice ${n.pinned ? 'pinned' : ''}"><h3>${n.pinned ? '📌 ' : ''}${esc(n.title)}</h3><p>${nl2br(n.body)}</p><div class="muted small">${fmtDate(n.createdAt)}</div></article>`).join('')}
    </section>` : ''}`,
  };
}

// ============================================================================
// My contributions
// ============================================================================
function minePage({ q }) {
  const year = q.get('year') || '';
  const all = memberLines(S.me.memberKey);
  const lines = year ? all.filter((l) => l.period.startsWith(year)) : all;
  const live = lines.filter((l) => l.rem.status !== 'rejected');
  const years = [...new Set([...all.map((l) => l.period.slice(0, 4)), String(new Date().getFullYear())])].sort().reverse();
  return {
    title: 'My contributions',
    html: `
    <form class="toolbar no-print" data-filter="mine">
      <select name="year" data-autosubmit>${options(years, year, 'All years')}</select>
      <span class="spacer"></span><button type="button" class="btn btn-ghost" onclick="window.print()">🖨️ Print statement</button>
    </form>
    <div class="print-only print-head"><h2>${esc(S.pub.orgName)} — Contribution statement</h2>
      <p>${esc(S.me.fullName)} · ${esc(clabel(S.me.centerId))} · ${esc(year || 'All years')} · Printed ${fmtDate(todayISO())}</p></div>
    <div class="stats">
      ${stat('Total recorded', money(sumBy(live, (l) => l.amount)), year || 'All years', 'tone-primary')}
      ${stat('Verified by welfare office', money(sumBy(live.filter((l) => l.rem.status === 'verified'), (l) => l.amount)))}
      ${stat('Months recorded', String(new Set(live.map((l) => l.period)).size))}
    </div>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Month</th><th>Paid on</th><th>Method</th><th>Recorded by</th><th class="num">Amount</th><th>Status</th></tr></thead>
      <tbody>${lines.map((l) => `<tr><td>${esc(periodLabel(l.period))}</td><td>${fmtDate(l.rem.paymentDate)}</td><td>${esc(l.rem.method)}</td>
        <td>${esc(l.rem.recordedBy?.name)}</td><td class="num">${money(l.amount)}</td><td>${badge(l.rem.status)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">No contributions recorded yet. Your center accountant records them each month.</td></tr>'}</tbody>
    </table></div></div>`,
  };
}

// ============================================================================
// Center payments (remittances)
// ============================================================================
function paymentsPage({ q }) {
  const canSeeAll = true; // amounts per center are public for transparency
  let items = [...S.remittances];
  const center = q.get('center') || '', status = q.get('status') || '', period = q.get('period') || '';
  if (center) items = items.filter((r) => r.centerId === center);
  if (status) items = items.filter((r) => r.status === status);
  if (period) items = items.filter((r) => r.period === period);
  items.sort((a, b) => b.period.localeCompare(a.period) || a.centerId.localeCompare(b.centerId));
  return {
    title: 'Center payments',
    html: `
    <form class="toolbar filters" data-filter="payments">
      ${canSeeAll ? `<select name="center">${options(S.centers.map((c) => [c.id, clabel(c.id)]), center, 'All centers')}</select>` : ''}
      <input type="month" name="period" value="${esc(period)}">
      <select name="status">${options([['pending', 'Pending'], ['verified', 'Verified'], ['rejected', 'Rejected']], status, 'Any status')}</select>
      <button class="btn btn-ghost" type="submit">Filter</button>
      ${isAccountant() || isCommittee() ? '<a class="btn" href="#/payments/new">➕ Record payment</a>' : ''}
    </form>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Month</th><th>Center</th><th>Paid on</th><th>Method / Ref</th><th class="num">Staff</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead>
      <tbody>${items.map((r) => `<tr><td>${esc(periodLabel(r.period))}</td><td><b>${esc(clabel(r.centerId))}</b></td>
        <td>${fmtDate(r.paymentDate)}</td><td>${esc(r.method)}<div class="muted small">${esc(r.reference)}</div></td><td class="num">${r.staffPaying ?? (r.lines || []).length}</td>
        <td class="num">${money(r.amount)}</td><td>${badge(r.status)}</td><td><a href="#/payments/${r.id}">View</a></td></tr>`).join('')
        || '<tr><td colspan="8" class="muted">No payments found.</td></tr>'}</tbody>
    </table></div></div>`,
  };
}

function newPaymentPage({ q }) {
  // Committee members can record for any center; accountants only for their own.
  const centerId = isCommittee() ? (q.get('center') || S.me.centerId) : S.me.centerId;
  const staff = S.members.filter((m) => m.centerId === centerId && m.active !== false).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const due = Number(S.fin.monthlyDue) || 0;
  return {
    title: 'Record monthly welfare payment',
    html: `<form class="form" id="remForm">
    <div class="grid-2">
      <section class="card">${isCommittee()
        ? `<label>Center <select id="centerPick">${options(S.centers.filter((c) => c.active !== false).map((c) => [c.id, clabel(c.id)]), centerId)}</select></label>
           <p class="small muted">As a committee member, payments you record are marked verified straight away.</p>`
        : `<h2>Payment details — ${esc(clabel(centerId))}</h2>`}
        <label>Month paid for <input type="month" name="period" value="${shiftPeriod(currentPeriod(), -1)}" required></label>
        <label>Date paid <input type="date" name="paymentDate" value="${todayISO()}" max="${todayISO()}" required></label>
        <label>Payment method <select name="method" required>${options(PAYMENT_METHODS, '', 'Select…')}</select></label>
        <label>Transaction / slip reference <input name="reference" placeholder="e.g. MoMo transaction ID"></label>
        <label>Proof of payment <small>(photo or PDF — photos are compressed automatically)</small><input type="file" name="proof" accept="image/*,application/pdf" required></label>
        <label>Notes <textarea name="notes" rows="2"></textarea></label>
      </section>
      <section class="card"><h2>Amount</h2>
        <div class="row">
          <label class="grow">Number of staff paying <input type="number" name="count" min="1" step="1" value="${Math.max(staff.length, 1)}" required inputmode="numeric"></label>
          <label class="grow">Amount per staff (${esc(S.pub.currency)}) <input type="number" name="perStaff" min="0.01" step="0.01" value="${due}" required inputmode="decimal"></label>
        </div>
        <div class="pay-total"><span>Total paid</span><b id="total">—</b></div>
        ${staff.length ? `<details class="who-paid" open><summary><b>Who paid</b> <span class="muted small">— ticked people get this month credited to them (<span id="tickCount"></span> ticked)</span></summary>
          <div class="btn-row" style="margin:.5rem 0"><button type="button" class="btn btn-ghost btn-sm" id="tickAll">Tick all</button><button type="button" class="btn btn-ghost btn-sm" id="tickNone">Untick all</button></div>
          <div class="tick-list">${staff.map((m) => `<label class="check"><input type="checkbox" class="inc" data-key="${esc(m.id)}" checked> ${esc(m.fullName)}</label>`).join('')}</div>
          <p class="muted small">Staff not yet registered in the app can still be counted in the number above.</p></details>`
          : `<p class="muted small">No members registered at ${esc(clabel(centerId))} yet, so the payment can't be credited to individuals. <a href="#/staff/new${isCommittee() ? `?center=${esc(centerId)}` : ''}">Add members</a> to fix that.</p>`}
      </section>
    </div>
    <button class="btn" type="submit">Save payment</button></form>`,
    bind(root) {
      const form = $('#remForm', root);
      const pick = $('#centerPick', root);
      if (pick) pick.addEventListener('change', () => go(`payments/new?center=${encodeURIComponent(pick.value)}`));
      const countEl = $('[name=count]', form), perEl = $('[name=perStaff]', form);
      const ticks = () => $$('.inc', form);
      const recalc = () => {
        const n = Math.max(0, Math.floor(Number(countEl.value) || 0));
        const total = (Math.round(n * (Number(perEl.value) || 0) * 100)) / 100;
        $('#total', form).textContent = `${n} × ${money(Number(perEl.value) || 0)} = ${money(total)}`;
        const tc = $('#tickCount', form); if (tc) tc.textContent = ticks().filter((t) => t.checked).length;
      };
      // ticking people keeps the number of staff in step (it can still be typed higher)
      const syncCount = () => { countEl.value = Math.max(1, ticks().filter((t) => t.checked).length); recalc(); };
      ticks().forEach((t) => t.addEventListener('change', syncCount));
      $('#tickAll', form)?.addEventListener('click', () => { ticks().forEach((t) => { t.checked = true; }); syncCount(); });
      $('#tickNone', form)?.addEventListener('click', () => { ticks().forEach((t) => { t.checked = false; }); recalc(); });
      form.addEventListener('input', recalc);
      recalc();
      onSubmit(form, async (f) => {
        const period = f.get('period');
        if (!/^\d{4}-\d{2}$/.test(period)) throw new Error('Choose the month this payment is for.');
        const paymentDate = f.get('paymentDate');
        if (!paymentDate || paymentDate > todayISO()) throw new Error('Payment date cannot be in the future.');
        if (!PAYMENT_METHODS.includes(f.get('method'))) throw new Error('Choose a payment method.');
        const count = Math.floor(Number(f.get('count')));
        if (!(count >= 1)) throw new Error('Enter the number of staff paying.');
        const perStaff = parseAmount(f.get('perStaff'), 'Amount per staff');
        const lines = [];
        ticks().filter((t) => t.checked).forEach((t) => {
          const m = byId(S.members, t.dataset.key);
          const dup = S.remittances.some((r) => r.status !== 'rejected' && r.period === period && (r.memberKeys || []).includes(m.id));
          if (dup) throw new Error(`${m.fullName} already has a contribution recorded for ${periodLabel(period)}. Untick them.`);
          lines.push({ memberKey: m.id, name: m.fullName, loginName: m.loginName, amount: perStaff });
        });
        if (lines.length > count) throw new Error(`You ticked ${lines.length} people but the number of staff is ${count}.`);
        const proof = await readProof(f.get('proof'));
        if (!proof) throw new Error('Please attach proof of payment (receipt, bank slip or MoMo screenshot).');
        const amount = Math.round(count * perStaff * 100) / 100;
        const d = db();
        const pref = doc(collection(d, 'proofs'));
        const rref = doc(collection(d, 'remittances'));
        const b = writeBatch(d);
        const by = { uid: S.user.uid, name: S.me.fullName };
        b.set(pref, { ...proof, kind: 'remittance', centerId, uploadedBy: S.user.uid, at: nowISO() });
        b.set(rref, {
          centerId, period, amount, staffPaying: count, perStaff, paymentDate, method: f.get('method'), reference: f.get('reference').trim(),
          notes: f.get('notes').trim(), lines, memberKeys: lines.map((l) => l.memberKey), proofId: pref.id,
          proofName: proof.name, recordedBy: by, createdAt: nowISO(),
          ...(isCommittee() ? { status: 'verified', reviewedBy: by, reviewedAt: nowISO(), reviewNote: 'Recorded by the welfare committee' } : { status: 'pending' }),
        });
        await b.commit();
        await audit('remittance.create', `${centerId} ${period} welfare payment of ${amount} (${count} × ${perStaff}) recorded by ${S.me.fullName}`);
        toast(isCommittee() ? 'Payment recorded and verified.' : 'Payment recorded. The welfare committee will check the proof of payment.');
        go(`payments/${rref.id}`);
      });
    },
  };
}

function paymentDetailPage({ id }) {
  const r = byId(S.remittances, id);
  if (!r) return { title: 'Payment', html: '<div class="card empty"><p>This payment record no longer exists.</p><a href="#/payments">← All payments</a></div>' };
  const canProof = isCommittee() || S.me.centerId === r.centerId;
  const lines = [...(r.lines || [])].sort((a, b) => a.name.localeCompare(b.name));
  return {
    title: 'Center payment',
    html: `<a href="#/payments" class="back">← All payments</a>
    <div class="grid-2">
      <section class="card"><div class="card-head"><h2>${esc(ctag(r.centerId))} — ${esc(periodLabel(r.period))}</h2>${badge(r.status)}</div>
        <dl class="kv">
          <dt>Center</dt><dd>${esc(centerName(r.centerId))}</dd>
          <dt>Amount</dt><dd class="strong">${money(r.amount)}${r.staffPaying ? ` <span class="muted">(${r.staffPaying} staff × ${money(r.perStaff)})</span>` : ''}</dd>
          <dt>Date paid</dt><dd>${fmtDate(r.paymentDate)}</dd>
          <dt>Method</dt><dd>${esc(r.method)}</dd>
          <dt>Reference</dt><dd>${esc(r.reference || '—')}</dd>
          <dt>Recorded by</dt><dd>${esc(r.recordedBy?.name)} · ${fmtDateTime(r.createdAt)}</dd>
          ${r.notes ? `<dt>Notes</dt><dd>${esc(r.notes)}</dd>` : ''}
          <dt>Proof of payment</dt><dd>${canProof ? `<a href="#" data-proof="${esc(r.proofId)}">📎 ${esc(r.proofName || 'View proof')}</a>` : '<span class="muted">Visible to members of this center and the committee</span>'}</dd>
          ${r.reviewedBy ? `<dt>Reviewed by</dt><dd>${esc(r.reviewedBy.name)} · ${fmtDate(r.reviewedAt)}</dd>` : ''}
          ${r.reviewNote ? `<dt>Review note</dt><dd>${esc(r.reviewNote)}</dd>` : ''}
        </dl>
        ${isOfficer() && r.status === 'pending' ? `<form class="form review" id="reviewForm">
          <label>Review note <small>(required if rejecting)</small><input name="note"></label>
          <div class="btn-row"><button name="decision" value="verified" class="btn" type="submit">✔ Verify payment</button>
          <button name="decision" value="rejected" class="btn btn-danger" type="submit">✖ Reject</button></div></form>` : ''}
        ${(isCommittee() || (isAccountant() && S.me.centerId === r.centerId)) && r.status !== 'verified' ? `<form id="delForm" data-confirm="Delete this payment record? You can then record it again." style="margin-top:1rem">
          <button class="btn btn-ghost btn-sm" type="submit">Delete and re-enter</button></form>` : ''}
      </section>
      <section class="card"><h2>Credited to (${lines.length}${r.staffPaying && r.staffPaying !== lines.length ? ` of ${r.staffPaying} staff paying` : ''})</h2>
        <table class="table compact"><tbody>${lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}</tbody></table>
      </section>
    </div>`,
    bind(root) {
      const rf = $('#reviewForm', root);
      if (rf) onSubmit(rf, async (f, submitter) => {
        const decision = submitter?.value;
        const note = f.get('note').trim();
        if (decision === 'rejected' && !note) throw new Error('Please give a reason when rejecting a payment.');
        await updateDoc(doc(db(), 'remittances', r.id), { status: decision, reviewedBy: { uid: S.user.uid, name: S.me.fullName }, reviewedAt: nowISO(), reviewNote: note });
        await audit(`remittance.${decision}`, `${r.centerId} ${r.period} payment of ${r.amount} marked ${decision}`);
        toast(`Payment marked as ${decision}.`);
      });
      const df = $('#delForm', root);
      if (df) onSubmit(df, async () => {
        const b = writeBatch(db());
        b.delete(doc(db(), 'remittances', r.id));
        if (r.proofId) b.delete(doc(db(), 'proofs', r.proofId));
        await b.commit();
        await audit('remittance.delete', `${r.centerId} deleted ${r.status} ${r.period} payment of ${r.amount}`);
        toast('Payment record deleted.', 'info');
        go('payments');
      });
    },
  };
}

// ============================================================================
// Payment tracker & cash book
// ============================================================================
function trackerPage({ q }) {
  const year = Number(q.get('year')) || new Date().getFullYear();
  const { periods, rows } = complianceMatrix(year);
  return {
    title: `Payment tracker ${year}`,
    html: `<div class="toolbar"><a class="btn btn-ghost" href="#/tracker?year=${year - 1}">← ${year - 1}</a><h2>Which centers have paid each month</h2><a class="btn btn-ghost" href="#/tracker?year=${year + 1}">${year + 1} →</a></div>
    <div class="card">
      <div class="legend"><span><i class="dot dot-verified"></i>Paid &amp; verified</span><span><i class="dot dot-pending"></i>Paid, awaiting check</span><span><i class="dot dot-rejected"></i>Proof rejected</span><span><i class="dot dot-missing"></i>Not paid</span></div>
      <div class="table-wrap"><table class="table matrix">
        <thead><tr><th>Center</th>${periods.map((p) => `<th>${periodLabel(p).slice(0, 3)}</th>`).join('')}<th>Score</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td><b>${esc(clabel(r.center.id))}</b></td>
          ${r.cells.map((st, i) => `<td class="cell"><a href="#/payments?center=${esc(r.center.id)}&period=${periods[i]}"><i class="dot dot-${st}" title="${st}"></i></a></td>`).join('')}
          <td class="num"><b>${r.score}</b>/${r.dueMonths}</td></tr>`).join('')}</tbody>
      </table></div></div>`,
  };
}

function ledgerPage() {
  const entries = [];
  S.remittances.filter((r) => r.status === 'verified').forEach((r) => entries.push({ date: r.paymentDate, kind: 'in', label: clabel(r.centerId), detail: `Welfare dues for ${periodLabel(r.period)}`, amount: r.amount }));
  S.claims.filter((c) => c.status === 'paid').forEach((c) => entries.push({ date: c.paidOn, kind: 'claim', label: `Claim ${c.ref}`, detail: c.claimType, amount: -c.amountPaid }));
  S.expenses.forEach((x) => entries.push({ date: x.spentOn, kind: 'expense', label: x.category, detail: x.description, amount: -x.amount }));
  entries.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'in' ? -1 : 1));
  let bal = Math.round(opening() * 100);
  entries.forEach((e) => { bal += Math.round(e.amount * 100); e.balance = bal / 100; });
  entries.reverse();
  const tag = { in: 'Dues', claim: 'Claim', expense: 'Expense' };
  return {
    title: 'Cash book',
    html: `<p class="muted">Every verified payment into the fund and every cedi paid out, with a running balance. Claim beneficiaries are not shown — only the claim reference and type.</p>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Date</th><th>Entry</th><th>Details</th><th class="num">In</th><th class="num">Out</th><th class="num">Balance</th></tr></thead>
      <tbody>${entries.map((e) => `<tr><td class="nowrap">${fmtDate(e.date)}</td><td><span class="tag tag-${e.kind}">${tag[e.kind]}</span> ${esc(e.label)}</td>
        <td class="muted">${esc(e.detail)}</td><td class="num pos">${e.amount > 0 ? money(e.amount) : ''}</td><td class="num neg">${e.amount < 0 ? money(-e.amount) : ''}</td>
        <td class="num"><b>${money(e.balance)}</b></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No transactions yet.</td></tr>'}
        <tr class="muted"><td colspan="5">Opening balance</td><td class="num">${money(opening())}</td></tr></tbody>
    </table></div></div>`,
  };
}

export { db, docsOf };
