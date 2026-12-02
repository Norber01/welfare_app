// Shared helpers, state and finance calculations for the Staff Welfare Portal.
import { doc, getDoc, addDoc, collection } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// Filled in by app.js at start-up.
export const ctx = { auth: null, db: null, secondaryAuth: null };

// ============================================================================
// Constants
// ============================================================================
// The three roles. ('admin' and 'welfare_officer' are older names for the committee.)
const ROLES = {
  member: 'Member (view only)',
  accountant: 'Center Accountant',
  committee: 'Welfare Committee',
};
const COMMITTEE_ROLES = ['committee', 'admin', 'welfare_officer'];
const roleOf = (r) => (COMMITTEE_ROLES.includes(r) ? 'committee' : r);
const roleLabel = (r) => ROLES[roleOf(r)] || r;
const CLAIM_TYPES = [
  'Bereavement (spouse / child)', 'Bereavement (parent)', 'Bereavement (member)', 'Wedding', 'Childbirth',
  'Hospitalisation / illness', 'Retirement / exit benefit', 'Disaster / emergency', 'Other',
];
const EXPENSE_CATEGORIES = [
  'Wedding support (TnT)', 'Funeral support (TnT)', 'Hospital visit', 'Transport', 'Bank charges',
  'Stationery & printing', 'Meetings & refreshments', 'Other',
];
const PAYMENT_METHODS = ['Mobile Money', 'Bank Transfer', 'Bank Deposit', 'Cash', 'Cheque'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];
const EMAIL_DOMAIN = 'staff.welfare-portal.example'; // hidden login e-mails; never receive mail
const MAX_PROOF_CHARS = 950000;                       // Firestore documents are limited to 1 MB

// ============================================================================
// State
// ============================================================================
const S = {
  user: null, me: null, pub: null, fin: { monthlyDue: 50, openingBalance: 0 },
  centers: [], remittances: [], claims: [], claimsPriv: {}, expenses: [], notices: [], constitution: [],
  members: [], myMember: null, unsubs: [], busySetup: false,
};
const isCommittee = () => COMMITTEE_ROLES.includes(S.me?.role);
const isAdmin = isCommittee;   // the committee runs everything
const isOfficer = isCommittee;
const isAccountant = () => S.me?.role === 'accountant';

// ============================================================================
// Small helpers
// ============================================================================
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cents = (x) => Math.round((Number(x) || 0) * 100);
const sumBy = (arr, f) => arr.reduce((a, x) => a + cents(f(x)), 0) / 100;
const money = (v) => {
  const n = Number(v) || 0;
  return `${n < 0 ? '-' : ''}${S.pub?.currency || 'GH₵'} ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const currentPeriod = () => todayISO().slice(0, 7);
const shiftPeriod = (p, n) => { const [y, m] = p.split('-').map(Number); const i = y * 12 + (m - 1) + n; return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`; };
const periodLabel = (p) => { if (!p) return ''; const [y, m] = p.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };
const periodsOfYear = (y) => Array.from({ length: 12 }, (_, i) => `${y}-${pad(i + 1)}`);
const fmtDate = (d) => {
  if (!d) return '';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day} ${MONTHS[Number(m) - 1].slice(0, 3)} ${y}`;
};
const fmtDateTime = (iso) => (iso ? `${fmtDate(iso)} ${new Date(iso).toTimeString().slice(0, 5)}` : '');
const nl2br = (t) => esc(t).replace(/\n/g, '<br>');
const nowISO = () => new Date().toISOString();
const firstName = (n) => (n || '').split(' ')[0];
// Login names are matched ignoring case, spaces and punctuation ("mensah-bonsu" = "Mensah Bonsu").
const loginKey = (name) => String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const memberKey = (center, name) => `${String(center).toUpperCase()}_${loginKey(name)}`;
const makeEmail = (key) => `${key.toLowerCase().replace(/[^a-z0-9_]/g, '')}-${Math.random().toString(36).slice(2, 8)}@${EMAIL_DOMAIN}`;
// 6-digit login code given to staff by the accountant.
// Accountants and members log in with their center code. Firebase needs a longer secret,
// so the code is turned into one the same way every time (any capitals/spaces accepted).
const centerPassword = (code) => `agw-center-${String(code).toUpperCase().replace(/\s+/g, '')}`;
const newCode = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
const parseAmount = (v, label = 'Amount', allowZero = false) => {
  const n = Math.round(Number(String(v).replace(/,/g, '')) * 100) / 100;
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw new Error(`${label} must be a number greater than zero.`);
  return n;
};
const centerName = (code) => S.centers.find((c) => c.id === code)?.name || code;
// A center's code (its login password for members/accountants) can be edited by the committee,
// so it is stored separately from the center's permanent internal id.
const codeOf = (id) => S.centers.find((c) => c.id === id)?.code || id;
// Codes are only shown to the committee; everyone else sees center names.
const clabel = (id) => (COMMITTEE_ROLES.includes(S.me?.role) ? `${codeOf(id)} — ${centerName(id)}` : centerName(id));
const ctag = (id) => (COMMITTEE_ROLES.includes(S.me?.role) ? codeOf(id) : centerName(id));
const byId = (arr, id) => arr.find((x) => x.id === id);

function badge(status) {
  const labels = {
    verified: 'Verified', pending: 'Pending check', rejected: 'Rejected', missing: 'Not paid', partial: 'Part paid',
    future: '—', paid: 'Paid', awaiting_payment: 'Awaiting payment', cancelled: 'Cancelled',
  };
  return `<span class="badge badge-${esc(status)}">${esc(labels[status] || status)}</span>`;
}
function stat(label, value, sub = '', tone = '') {
  return `<div class="stat ${tone}"><div class="stat-label">${esc(label)}</div><div class="stat-value">${esc(value)}</div>${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ''}</div>`;
}
const options = (list, selected, placeholder) =>
  (placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '') +
  list.map((o) => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
  }).join('');

function toast(msg, kind = 'success') {
  const el = document.createElement('div');
  el.className = `alert alert-${kind} toast`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), kind === 'danger' ? 7000 : 4000);
}
function friendlyError(e) {
  const code = e?.code || '';
  if (code.includes('permission-denied')) return 'You do not have permission to do that.';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Center, surname or code is incorrect.';
  if (code.includes('too-many-requests')) return 'Too many attempts. Please wait a few minutes and try again.';
  if (code.includes('network') || code.includes('unavailable') || /offline/i.test(e?.message || '')) return 'Could not connect to the database. Check your internet connection (switch between Wi-Fi and mobile data, or turn off any VPN or data saver) and try again.';
  if (code.includes('weak-password')) return 'Code is too short (use at least 6 characters).';
  return e?.message || String(e);
}
// Wrap a form submit: disables the button, shows errors.
function onSubmit(form, handler) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = ev.submitter || $('button[type=submit], button:not([type])', form);
    if (btn) btn.disabled = true;
    try {
      await handler(new FormData(form), ev.submitter);
      document.dispatchEvent(new CustomEvent('form-saved'));
    } catch (e) {
      console.error(e);
      toast(friendlyError(e), 'danger');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}
function modal(inner) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${inner}<div class="btn-row" style="justify-content:flex-end;margin-top:1rem"><button class="btn btn-ghost" data-close>Close</button></div></div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.hasAttribute('data-close')) bg.remove(); });
  document.body.appendChild(bg);
  return bg;
}

async function audit(action, summary) {
  try {
    await addDoc(collection(ctx.db, 'audit'), {
      uid: S.user.uid, name: S.me?.fullName || '', centerId: S.me?.centerId || '', action, summary: summary.slice(0, 300), at: nowISO(),
    });
  } catch (e) { console.warn('audit failed', e); }
}

// ============================================================================
// Proof of payment: compress photos, keep PDFs small, store in Firestore
// ============================================================================
async function readProof(file) {
  if (!file || !file.size) return null;
  const isImage = file.type.startsWith('image/');
  if (!isImage && file.type !== 'application/pdf') throw new Error('Proof must be a photo or a PDF.');
  if (isImage) {
    const bmp = await createImageBitmap(file);
    let { width, height } = bmp;
    const scale = Math.min(1, 1600 / Math.max(width, height));
    width = Math.round(width * scale); height = Math.round(height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
    let quality = 0.75, data = canvas.toDataURL('image/jpeg', quality);
    while (data.length > MAX_PROOF_CHARS && quality > 0.3) { quality -= 0.15; data = canvas.toDataURL('image/jpeg', quality); }
    if (data.length > MAX_PROOF_CHARS) throw new Error('That photo is too large even after compression.');
    return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', data };
  }
  const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  if (data.length > MAX_PROOF_CHARS) throw new Error('PDF is too large (max about 700 KB). Take a photo or screenshot instead.');
  return { name: file.name, type: 'application/pdf', data };
}
async function showProof(id) {
  const m = modal('<div class="loading" style="min-height:120px"><div class="spinner"></div></div>');
  try {
    const snap = await getDoc(doc(ctx.db, 'proofs', id));
    if (!snap.exists()) throw new Error('File not found.');
    const p = snap.data();
    const blob = await (await fetch(p.data)).blob();
    const url = URL.createObjectURL(blob);
    $('.modal', m).innerHTML = `<h2>📎 ${esc(p.name)}</h2>${p.type.startsWith('image/') ? `<img src="${url}" alt="Proof">` : `<p><a class="btn" href="${url}" target="_blank" rel="noopener">Open PDF</a></p>`}
      <div class="btn-row" style="justify-content:flex-end;margin-top:1rem"><a class="btn btn-ghost" href="${url}" download="${esc(p.name)}">⬇ Download</a><button class="btn btn-ghost" data-close>Close</button></div>`;
  } catch (e) {
    $('.modal', m).innerHTML = `<div class="alert alert-danger">${esc(friendlyError(e))}</div><button class="btn btn-ghost" data-close>Close</button>`;
  }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-proof]');
  if (a) { e.preventDefault(); showProof(a.dataset.proof); }
});

// ============================================================================
// Finance calculations (all done in the browser from the live data)
// ============================================================================
const periodBounds = (p) => [`${p}-01`, `${shiftPeriod(p, 1)}-01`];
const inRange = (d, s, e) => !!d && (!s || d >= s) && (!e || d < e);
const opening = () => Number(S.fin.openingBalance) || 0;
const income = (s, e, status = 'verified') => sumBy(S.remittances.filter((r) => r.status === status && inRange(r.paymentDate, s, e)), (r) => r.amount);
const claimsPaid = (s, e) => sumBy(S.claims.filter((c) => c.status === 'paid' && inRange(c.paidOn, s, e)), (c) => c.amountPaid);
const expensesTotal = (s, e) => sumBy(S.expenses.filter((x) => inRange(x.spentOn, s, e)), (x) => x.amount);
const balanceAt = (end) => (cents(opening()) + cents(income(null, end)) - cents(claimsPaid(null, end)) - cents(expensesTotal(null, end))) / 100;
const activeCenters = () => S.centers.filter((c) => c.active !== false);

function fundSummary() {
  return {
    income: income(), pending: income(null, null, 'pending'), claimsPaid: claimsPaid(), expenses: expensesTotal(),
    balance: balanceAt(), awaiting: S.claims.filter((c) => c.status === 'awaiting_payment').length,
  };
}
function centerPeriodStatus(period) {
  const due = Number(S.fin.monthlyDue) || 0;
  return activeCenters().map((c) => {
    const rems = S.remittances.filter((r) => r.centerId === c.id && r.period === period);
    const live = rems.filter((r) => r.status !== 'rejected');
    const paid = sumBy(live, (r) => r.amount);
    const staff = Number(c.staffCount) || 0;
    const expected = Math.round(due * staff * 100) / 100;
    let status;
    if (!live.length) status = rems.length ? 'rejected' : 'missing';
    else if (live.some((r) => r.status === 'pending')) status = 'pending';
    else status = 'verified';
    if (live.length && paid < expected && status === 'verified') status = 'partial';
    return { center: c, staff, expected, paid, variance: (cents(paid) - cents(expected)) / 100, status, rems };
  });
}
function complianceMatrix(year) {
  const periods = periodsOfYear(year);
  const rank = { verified: 3, pending: 2, rejected: 1 };
  const now = currentPeriod();
  const rows = activeCenters().map((c) => {
    const cells = periods.map((p) => {
      let best = null;
      S.remittances.filter((r) => r.centerId === c.id && r.period === p).forEach((r) => { if (!best || rank[r.status] > rank[best]) best = r.status; });
      return best || (p > now ? 'future' : 'missing');
    });
    return { center: c, cells, score: cells.filter((s) => s === 'verified').length, dueMonths: periods.filter((p) => p <= now).length };
  });
  return { periods, rows };
}
function groupSum(items, keyF, amtF) {
  const out = {};
  items.forEach((x) => { const k = keyF(x); out[k] = out[k] || { count: 0, amount: 0 }; out[k].count += 1; out[k].amount = (cents(out[k].amount) + cents(amtF(x))) / 100; });
  return Object.entries(out).sort((a, b) => b[1].amount - a[1].amount);
}
function monthReport(period) {
  const [s, e] = periodBounds(period);
  const open = balanceAt(s);
  const inc = income(s, e), cl = claimsPaid(s, e), ex = expensesTotal(s, e);
  const centers = centerPeriodStatus(period);
  const expected = sumBy(centers, (r) => r.expected);
  const contributed = sumBy(centers, (r) => r.paid);
  return {
    period, opening: open, income: inc, claimsPaid: cl, expenses: ex,
    closing: (cents(open) + cents(inc) - cents(cl) - cents(ex)) / 100,
    centers, expected, contributed,
    rate: expected ? (contributed / expected) * 100 : 0,
    paidCenters: centers.filter((r) => ['verified', 'pending', 'partial'].includes(r.status)).length,
    claimsByType: groupSum(S.claims.filter((c) => c.status === 'paid' && inRange(c.paidOn, s, e)), (c) => c.claimType, (c) => c.amountPaid),
    expensesByCat: groupSum(S.expenses.filter((x) => inRange(x.spentOn, s, e)), (x) => x.category, (x) => x.amount),
  };
}
function yearTrend(year) {
  return periodsOfYear(year).map((p) => {
    const [s, e] = periodBounds(p);
    return { period: p, income: income(s, e), claims: claimsPaid(s, e), expenses: expensesTotal(s, e) };
  });
}
function memberLines(key) {
  const out = [];
  S.remittances.forEach((r) => (r.lines || []).forEach((l) => { if (l.memberKey === key) out.push({ ...l, period: r.period, rem: r }); }));
  return out.sort((a, b) => b.period.localeCompare(a.period));
}
const memberTotal = (key) => sumBy(memberLines(key).filter((l) => l.rem.status !== 'rejected'), (l) => l.amount);

// ============================================================================
// Charts (plain HTML/CSS, no libraries)
// ============================================================================
function trendChart(trend) {
  const max = Math.max(1, ...trend.map((t) => Math.max(t.income, t.claims + t.expenses)));
  const pct = (v) => ((v / max) * 100).toFixed(1);
  return `<div class="chart"><div class="chart-legend"><span class="key key-in"></span> Money in (verified) <span class="key key-claims"></span> Claims paid <span class="key key-exp"></span> Expenses</div>
    <div class="bars">${trend.map((t) => `<div class="bar-group" title="${esc(periodLabel(t.period))} — In: ${esc(money(t.income))} · Claims: ${esc(money(t.claims))} · Expenses: ${esc(money(t.expenses))}">
      <div class="bar-pair"><div class="bar bar-in" style="height:${pct(t.income)}%"></div>
      <div class="bar bar-out"><div class="seg seg-exp" style="height:${pct(t.expenses)}%"></div><div class="seg seg-claims" style="height:${pct(t.claims)}%"></div></div></div>
      <div class="bar-label">${esc(periodLabel(t.period).slice(0, 3))}</div></div>`).join('')}</div></div>`;
}
const r3 = (x) => (x === undefined || x === null ? null : esc(x));
function hbars(rows, valueF = (v) => money(v), labelF = (k) => esc(k)) {
  if (!rows.length) return '';
  const max = Math.max(...rows.map((r) => r[1])) || 1;
  return `<div class="hbars">${rows.map(([k, v, extra, extraDisplay]) => `<div class="hbar"><span class="hbar-label">${labelF(k)}${extra ? ` <span class="muted small">${esc(extra)}</span>` : ''}</span>
    <span class="hbar-track"><span style="width:${((v / max) * 100).toFixed(1)}%"></span></span><span class="hbar-val">${r3(extraDisplay) ?? valueF(v)}</span></div>`).join('')}</div>`;
}

// Constitution text formatter: blank line = paragraph, "- " = bullet, "4.2 ..." = numbered clause.
function formatArticle(text) {
  const out = []; let bullets = [];
  const flush = () => { if (bullets.length) { out.push(`<ul>${bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`); bullets = []; } };
  (text || '').split('\n').forEach((line) => {
    const s = line.trim();
    if (!s) { flush(); return; }
    if (s.startsWith('- ') || s.startsWith('* ')) { bullets.push(s.slice(2)); return; }
    flush();
    const m = s.match(/^(\d+(?:\.\d+)*)\s+(.*)$/);
    out.push(m ? `<p class="clause"><span class="clause-no">${esc(m[1])}</span> ${esc(m[2])}</p>` : `<p>${esc(s)}</p>`);
  });
  flush();
  return out.join('');
}

export {
  S, MONTHS, ROLES, COMMITTEE_ROLES, codeOf, clabel, ctag, roleOf, roleLabel, centerPassword, isCommittee, CLAIM_TYPES, EXPENSE_CATEGORIES, PAYMENT_METHODS, EMAIL_DOMAIN,
  $, $$, esc, money, cents, sumBy, todayISO, currentPeriod, shiftPeriod, periodLabel, periodsOfYear, fmtDate, fmtDateTime, nl2br,
  nowISO, firstName, memberKey, loginKey, newCode, makeEmail, parseAmount, centerName, byId, badge, stat, options, toast,
  friendlyError, onSubmit, modal, audit, readProof, fundSummary, centerPeriodStatus, complianceMatrix, monthReport,
  yearTrend, memberLines, memberTotal, trendChart, hbars, formatArticle, groupSum, balanceAt, opening,
  isAdmin, isOfficer, isAccountant,
};

