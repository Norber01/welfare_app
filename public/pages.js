// Claims, expenses, reports, constitution, notices, audit trail, staff, centers and settings.
import {
  doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, query, orderBy, limit, writeBatch, runTransaction,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  S, ROLES, CLAIM_TYPES, EXPENSE_CATEGORIES, PAYMENT_METHODS, $, $$, esc, money, todayISO, currentPeriod, shiftPeriod,
  periodLabel, fmtDate, fmtDateTime, nl2br, nowISO, parseAmount, badge, stat, options, toast, onSubmit, audit, readProof,
  monthReport, yearTrend, complianceMatrix, trendChart, hbars, formatArticle, groupSum, sumBy, byId, balanceAt, cents,
  isAdmin, isOfficer, isAccountant, isCommittee, roleOf, roleLabel, codeOf, clabel, ctag, centerName, memberTotal, friendlyError, modal,
} from './lib.js';
import { db, go, render, createStaffAccount, resetStaffPassword, recountStaff } from './views.js';

// ============================================================================
// Claims
// ============================================================================
export function claimsPage({ q }) {
  const confidential = isOfficer();
  const status = q.get('status') || '', type = q.get('type') || '';
  let claims = [...S.claims];
  if (status) claims = claims.filter((c) => c.status === status);
  if (type) claims = claims.filter((c) => c.claimType === type);
  claims.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const paid = S.claims.filter((c) => c.status === 'paid');
  const year = String(new Date().getFullYear());
  const byType = groupSum(paid, (c) => c.claimType, (c) => c.amountPaid);
  return {
    title: 'Claims',
    html: `
    ${confidential ? '<div class="alert alert-warning">🔒 You are viewing confidential beneficiary details as a welfare committee member. Everyone else only sees claim types and amounts.</div>'
      : '<div class="alert alert-info">🔒 To protect members\' privacy, beneficiaries are not shown. You can see every claim type and amount paid out.</div>'}
    <div class="stats">
      ${stat('Total paid out', money(sumBy(paid, (c) => c.amountPaid)), `${paid.length} claim(s)`, 'tone-primary')}
      ${stat('Paid this year', money(sumBy(paid.filter((c) => (c.paidOn || '').startsWith(year)), (c) => c.amountPaid)))}
      ${stat('Awaiting payment', String(S.claims.filter((c) => c.status === 'awaiting_payment').length), 'approved, not yet paid')}
    </div>
    ${byType.length ? `<section class="card"><h2>Paid out by type</h2>${hbars(byType.map(([k, v]) => [k, v.amount, `(${v.count})`]))}</section>` : ''}
    <form class="toolbar filters" data-filter="claims">
      <select name="type">${options(CLAIM_TYPES, type, 'All types')}</select>
      <select name="status">${options([['awaiting_payment', 'Awaiting payment'], ['paid', 'Paid'], ['cancelled', 'Cancelled']], status, 'Any status')}</select>
      <button class="btn btn-ghost" type="submit">Filter</button>
      ${confidential ? '<a class="btn" href="#/claims/new">➕ New claim</a>' : ''}
    </form>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Ref</th><th>Type</th>${confidential ? '<th>Staff member</th>' : ''}<th>Approved</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead>
      <tbody>${claims.map((c) => {
        const p = S.claimsPriv[c.id];
        return `<tr><td><code>${esc(c.ref)}</code></td><td>${esc(c.claimType)}</td>
        ${confidential ? `<td>${esc(p?.memberName || '—')} <span class="muted small">${esc(p?.centerId || '')}</span>${p?.beneficiaryNote ? `<div class="muted small">${esc(p.beneficiaryNote)}</div>` : ''}</td>` : ''}
        <td>${fmtDate(c.createdAt)}</td><td class="num">${money(c.status === 'paid' ? c.amountPaid : c.amountApproved)}</td><td>${badge(c.status)}</td>
        <td>${isCommittee() && c.status === 'awaiting_payment' ? `<a class="btn btn-sm" href="#/claims/${c.id}">Record payment</a>` : `<a href="#/claims/${c.id}">View</a>`}</td></tr>`;
      }).join('') || `<tr><td colspan="7" class="muted">No claims found.</td></tr>`}</tbody>
    </table></div></div>`,
  };
}

export function newClaimPage() {
  const members = S.members.filter((m) => m.active !== false).sort((a, b) => a.centerId.localeCompare(b.centerId) || a.fullName.localeCompare(b.fullName));
  return {
    title: 'Record a new claim',
    html: `<div class="card narrow">
      <p class="muted">Only the welfare committee can record claims. The member's identity stays confidential; everyone else only sees the type and amount.</p>
      <form class="form" id="claimForm">
        <label>Staff member
          <input id="memberSearch" placeholder="Type a name, staff ID or center…" autocomplete="off">
          <select name="member" required size="6">${members.map((m) => `<option value="${esc(m.id)}">${esc(ctag(m.centerId))} · ${esc(m.fullName)}</option>`).join('')}</select>
        </label>
        <label>Claim type <select name="type" required>${options(CLAIM_TYPES, '', 'Select…')}</select></label>
        <label>Beneficiary / relationship <small>(confidential, e.g. "late mother")</small><input name="note"></label>
        <label>Date of event <input type="date" name="eventDate" max="${todayISO()}"></label>
        <label>Approved amount (${esc(S.pub.currency)}) <input type="number" step="0.01" min="0.01" name="amount" required></label>
        <label>Officer notes <small>(confidential)</small><textarea name="notes" rows="3"></textarea></label>
        <button class="btn" type="submit">Approve &amp; send to accountant</button>
      </form></div>`,
    bind(root) {
      const s = $('#memberSearch', root), sel = $('select[name=member]', root);
      s.addEventListener('input', () => { const t = s.value.toLowerCase(); [...sel.options].forEach((o) => { o.hidden = !!t && !o.text.toLowerCase().includes(t); }); });
      onSubmit($('#claimForm', root), async (f) => {
        const m = byId(S.members, f.get('member'));
        if (!m) throw new Error('Choose the staff member making the claim.');
        const type = f.get('type');
        if (!CLAIM_TYPES.includes(type)) throw new Error('Choose a claim type.');
        const amount = parseAmount(f.get('amount'), 'Approved amount');
        const d = db();
        const cref = doc(collection(d, 'claims'));
        const year = new Date().getFullYear();
        const ref = await runTransaction(d, async (tx) => {
          const counterRef = doc(d, 'counters', `claims-${year}`);
          const c = await tx.get(counterRef);
          const n = (c.exists() ? c.data().n : 0) + 1;
          const ref = `CLM-${year}-${String(n).padStart(4, '0')}`;
          tx.set(counterRef, { n });
          tx.set(cref, { ref, claimType: type, amountApproved: amount, status: 'awaiting_payment', createdAt: nowISO(), createdBy: { uid: S.user.uid, name: S.me.fullName } });
          tx.set(doc(d, 'claimsPrivate', cref.id), {
            memberKey: m.id, memberName: m.fullName, loginName: m.loginName, centerId: m.centerId, phone: m.phone || '',
            beneficiaryNote: f.get('note').trim(), eventDate: f.get('eventDate') || '', notes: f.get('notes').trim(),
          });
          return ref;
        });
        await audit('claim.create', `Claim ${ref} (${type}) approved for ${amount}`);
        toast(`Claim ${ref} recorded and sent to the accountant for payment.`);
        go(`claims/${cref.id}`);
      });
    },
  };
}

export function claimDetailPage({ id }) {
  const c = byId(S.claims, id);
  if (!c) return { title: 'Claim', html: '<div class="card empty"><p>Claim not found.</p><a href="#/claims">← All claims</a></div>' };
  const conf = isOfficer();
  const p = S.claimsPriv[id] || {};
  const seePayment = conf;
  return {
    title: `Claim ${c.ref}`,
    html: `<a href="#/claims" class="back">← All claims</a>
    <div class="grid-2">
      <section class="card"><div class="card-head"><h2>${esc(c.claimType)}</h2>${badge(c.status)}</div>
        <dl class="kv">
          <dt>Reference</dt><dd><code>${esc(c.ref)}</code></dd>
          ${conf ? `<dt>Staff member 🔒</dt><dd>${esc(p.memberName)} · ${esc(clabel(p.centerId))}</dd>
            <dt>Phone 🔒</dt><dd>${esc(p.phone || '—')}</dd>
            ${p.beneficiaryNote ? `<dt>Beneficiary 🔒</dt><dd>${esc(p.beneficiaryNote)}</dd>` : ''}
            ${p.eventDate ? `<dt>Event date</dt><dd>${fmtDate(p.eventDate)}</dd>` : ''}
            ${p.notes ? `<dt>Notes 🔒</dt><dd>${nl2br(p.notes)}</dd>` : ''}
            <dt>Approved by</dt><dd>${esc(c.createdBy?.name)}</dd>` : '<dt>Beneficiary</dt><dd class="muted">Confidential</dd>'}
          <dt>Approved on</dt><dd>${fmtDate(c.createdAt)}</dd>
          <dt>Amount approved</dt><dd class="strong">${money(c.amountApproved)}</dd>
          ${c.status === 'paid' ? `<dt>Amount paid</dt><dd class="strong">${money(c.amountPaid)}</dd><dt>Paid on</dt><dd>${fmtDate(c.paidOn)} · ${esc(c.paymentMethod)}</dd>
            ${seePayment ? `<dt>Payment ref</dt><dd>${esc(c.paymentReference || '—')}</dd><dt>Paid by</dt><dd>${esc(c.paidBy?.name)}</dd>
            <dt>Proof</dt><dd><a href="#" data-proof="${esc(c.proofId)}">📎 View proof</a></dd>` : ''}` : ''}
        </dl>
        ${conf && c.status === 'awaiting_payment' ? '<form id="cancelForm" data-confirm="Cancel this claim?" style="margin-top:1rem"><button class="btn btn-ghost btn-sm" type="submit">Cancel claim</button></form>' : ''}
      </section>
      ${isCommittee() && c.status === 'awaiting_payment' ? `<section class="card"><h2>Record payment</h2>
        <p class="muted small">When the money for ${esc(c.ref)} has been paid out, record it here with proof of the transaction.</p>
        <form class="form" id="payForm">
          <label>Amount paid <input type="number" step="0.01" min="0.01" name="amount" value="${c.amountApproved}" required></label>
          <label>Date paid <input type="date" name="paidOn" value="${todayISO()}" max="${todayISO()}" required></label>
          <label>Method <select name="method" required>${options(PAYMENT_METHODS, 'Mobile Money')}</select></label>
          <label>Transaction reference <input name="reference"></label>
          <label>Proof of payment <input type="file" name="proof" accept="image/*,application/pdf" required></label>
          <button class="btn" type="submit">Save payment</button>
        </form></section>` : ''}
    </div>`,
    bind(root) {
      const pf = $('#payForm', root);
      if (pf) onSubmit(pf, async (f) => {
        const amount = parseAmount(f.get('amount'), 'Amount paid');
        const paidOn = f.get('paidOn');
        if (!paidOn || paidOn > todayISO()) throw new Error('Payment date cannot be in the future.');
        const proof = await readProof(f.get('proof'));
        if (!proof) throw new Error('Please attach proof of payment.');
        const d = db();
        const pref = doc(collection(d, 'proofs'));
        const b = writeBatch(d);
        b.set(pref, { ...proof, kind: 'claim', centerId: S.me.centerId, uploadedBy: S.user.uid, at: nowISO() });
        b.update(doc(d, 'claims', c.id), {
          status: 'paid', amountPaid: amount, paidOn, paymentMethod: f.get('method'), paymentReference: f.get('reference').trim(),
          proofId: pref.id, paidBy: { uid: S.user.uid, name: S.me.fullName }, paidAt: nowISO(),
        });
        await b.commit();
        await audit('claim.pay', `Claim ${c.ref} paid: ${amount} via ${f.get('method')}`);
        toast(`Payment for ${c.ref} recorded.`);
      });
      const cf = $('#cancelForm', root);
      if (cf) onSubmit(cf, async () => {
        await updateDoc(doc(db(), 'claims', c.id), { status: 'cancelled', cancelledAt: nowISO() });
        await audit('claim.cancel', `Claim ${c.ref} cancelled`);
        toast('Claim cancelled.', 'info');
      });
    },
  };
}

// ============================================================================
// Expenses
// ============================================================================
export function expensesPage({ q }) {
  const year = q.get('year') || '', category = q.get('category') || '';
  let items = [...S.expenses];
  if (year) items = items.filter((x) => x.spentOn.startsWith(year));
  if (category) items = items.filter((x) => x.category === category);
  items.sort((a, b) => b.spentOn.localeCompare(a.spentOn));
  const years = [...new Set([...S.expenses.map((x) => x.spentOn.slice(0, 4)), String(new Date().getFullYear())])].sort().reverse();
  const byCat = groupSum(items, (x) => x.category, (x) => x.amount);
  return {
    title: 'Expenses',
    html: `<p class="muted">Money the welfare committee spends from the fund — e.g. TnT presented at weddings and funerals, transport and bank charges. Every expense is visible to all members.</p>
    <form class="toolbar filters" data-filter="expenses">
      <select name="year">${options(years, year, 'All years')}</select>
      <select name="category">${options(EXPENSE_CATEGORIES, category, 'All categories')}</select>
      <button class="btn btn-ghost" type="submit">Filter</button>
      ${isOfficer() ? '<a class="btn" href="#/expenses/new">➕ Add expense</a>' : ''}
    </form>
    <div class="grid-2">
      <section class="card"><div class="stats single">${stat('Total spent', money(sumBy(items, (x) => x.amount)), `${items.length} expense(s)`, 'tone-primary')}</div>
        ${hbars(byCat.map(([k, v]) => [k, v.amount]))}</section>
      <section class="card"><div class="table-wrap"><table class="table">
        <thead><tr><th>Date</th><th>Category</th><th>What for</th><th class="num">Amount</th><th>Receipt</th>${isAdmin() ? '<th></th>' : ''}</tr></thead>
        <tbody>${items.map((x) => `<tr><td class="nowrap">${fmtDate(x.spentOn)}</td><td>${esc(x.category)}</td><td>${esc(x.description)}<div class="muted small">by ${esc(x.recordedBy?.name)}</div></td>
          <td class="num">${money(x.amount)}</td><td>${x.proofId ? `<a href="#" data-proof="${esc(x.proofId)}">📎</a>` : ''}</td>
          ${isAdmin() ? `<td><button class="btn btn-ghost btn-sm" data-del="${esc(x.id)}">Delete</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="6" class="muted">No expenses recorded.</td></tr>'}</tbody>
      </table></div></section>
    </div>`,
    bind(root) {
      $$('[data-del]', root).forEach((btn) => btn.addEventListener('click', async () => {
        const x = byId(S.expenses, btn.dataset.del);
        if (!x || !confirm(`Delete expense "${x.description}"?`)) return;
        try {
          const b = writeBatch(db());
          b.delete(doc(db(), 'expenses', x.id));
          if (x.proofId) b.delete(doc(db(), 'proofs', x.proofId));
          await b.commit();
          await audit('expense.delete', `Deleted expense ${x.category}: ${x.amount} – ${x.description.slice(0, 120)}`);
          toast('Expense deleted.', 'info');
        } catch (e) { toast(friendlyError(e), 'danger'); }
      }));
    },
  };
}

export function newExpensePage() {
  return {
    title: 'Add expense',
    html: `<div class="card narrow"><form class="form" id="expForm">
      <label>Category <select name="category" required>${options(EXPENSE_CATEGORIES, '', 'Select…')}</select></label>
      <label>What was it for? <input name="description" maxlength="255" required placeholder="e.g. TnT at wedding of a C04 staff member"></label>
      <label>Amount (${esc(S.pub.currency)}) <input type="number" step="0.01" min="0.01" name="amount" required></label>
      <label>Date <input type="date" name="spentOn" value="${todayISO()}" max="${todayISO()}" required></label>
      <label>Receipt / proof <small>(optional, visible to all members)</small><input type="file" name="receipt" accept="image/*,application/pdf"></label>
      <button class="btn" type="submit">Save expense</button></form></div>`,
    bind(root) {
      onSubmit($('#expForm', root), async (f) => {
        if (!EXPENSE_CATEGORIES.includes(f.get('category'))) throw new Error('Choose a category.');
        const description = f.get('description').trim();
        if (!description) throw new Error('Describe what the money was used for.');
        const amount = parseAmount(f.get('amount'));
        const spentOn = f.get('spentOn');
        if (!spentOn || spentOn > todayISO()) throw new Error('Date cannot be in the future.');
        const proof = await readProof(f.get('receipt'));
        const d = db();
        const b = writeBatch(d);
        let proofId = null;
        if (proof) {
          const pref = doc(collection(d, 'proofs'));
          b.set(pref, { ...proof, kind: 'expense', centerId: S.me.centerId, uploadedBy: S.user.uid, at: nowISO() });
          proofId = pref.id;
        }
        b.set(doc(collection(d, 'expenses')), {
          category: f.get('category'), description: description.slice(0, 255), amount, spentOn, proofId,
          recordedBy: { uid: S.user.uid, name: S.me.fullName }, createdAt: nowISO(),
        });
        await b.commit();
        await audit('expense.create', `Expense ${f.get('category')}: ${amount} – ${description.slice(0, 120)}`);
        toast('Expense recorded.');
        go('expenses');
      });
    },
  };
}

// ============================================================================
// Reports
// ============================================================================
const reportTabs = (active) => `<div class="tabs no-print"><a href="#/reports" class="${active === 'm' ? 'active' : ''}">Monthly report</a><a href="#/reports/annual" class="${active === 'a' ? 'active' : ''}">Annual report</a></div>`;

function downloadCSV(name, rows) {
  const csv = rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = name;
  a.click();
}

export function monthlyReportPage({ q }) {
  let period = q.get('period') || shiftPeriod(currentPeriod(), -1);
  if (!/^\d{4}-\d{2}$/.test(period)) period = shiftPeriod(currentPeriod(), -1);
  const r = monthReport(period);
  const missing = r.centers.filter((x) => x.status === 'missing');
  const claimsCount = r.claimsByType.reduce((a, [, v]) => a + v.count, 0);
  return {
    title: 'Reports',
    html: `${reportTabs('m')}
    <div class="toolbar no-print">
      <a class="btn btn-ghost" href="#/reports?period=${shiftPeriod(period, -1)}">← ${esc(periodLabel(shiftPeriod(period, -1)))}</a>
      <form data-filter="reports" class="inline"><input type="month" name="period" value="${period}" data-autosubmit></form>
      <a class="btn btn-ghost" href="#/reports?period=${shiftPeriod(period, 1)}">${esc(periodLabel(shiftPeriod(period, 1)))} →</a>
      <span class="spacer"></span>
      <button class="btn btn-ghost" id="csvBtn">⬇ CSV</button><button class="btn btn-ghost" onclick="window.print()">🖨️ Print / PDF</button>
    </div>
    <div class="report">
      <div class="report-head"><h1>${esc(S.pub.orgName)}</h1><h2>Monthly Welfare Report — ${esc(periodLabel(period))}</h2>
        <p class="muted small">Generated automatically on ${fmtDate(todayISO())} from the records in the system.</p></div>
      <div class="stats">
        ${stat('Opening balance', money(r.opening))}
        ${stat('Income (verified)', money(r.income), 'payments received this month', 'tone-good')}
        ${stat('Paid out', money(r.claimsPaid + r.expenses), `claims ${money(r.claimsPaid)} · expenses ${money(r.expenses)}`, 'tone-bad')}
        ${stat('Closing balance', money(r.closing), '', 'tone-primary')}
      </div>
      <section class="card"><h2>Summary</h2><p>
        In ${esc(periodLabel(period))}, <b>${r.paidCenters} of ${r.centers.length}</b> centers recorded their welfare payment for the month,
        totalling <b>${money(r.contributed)}</b> against an expected <b>${money(r.expected)}</b> (${r.rate.toFixed(1)}% collection rate).
        The fund received <b>${money(r.income)}</b> in verified payments, paid out <b>${claimsCount}</b> claim(s) worth <b>${money(r.claimsPaid)}</b>
        and spent <b>${money(r.expenses)}</b> on expenses. The fund closed the month at <b>${money(r.closing)}</b>.
        ${missing.length ? `Centers yet to pay: ${missing.map((m) => esc(ctag(m.center.id))).join(', ')}.` : ''}</p></section>
      <section class="card"><h2>Contributions by center</h2><div class="table-wrap"><table class="table">
        <thead><tr><th>Center</th><th class="num">Active staff</th><th class="num">Expected</th><th class="num">Paid</th><th class="num">Variance</th><th>Status</th></tr></thead>
        <tbody>${r.centers.map((x) => `<tr><td><b>${esc(clabel(x.center.id))}</b></td><td class="num">${x.staff}</td><td class="num">${money(x.expected)}</td>
          <td class="num">${money(x.paid)}</td><td class="num ${x.variance < 0 ? 'neg' : ''}">${money(x.variance)}</td><td>${badge(x.status)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th>Total</th><th class="num">${r.centers.reduce((a, x) => a + x.staff, 0)}</th><th class="num">${money(r.expected)}</th><th class="num">${money(r.contributed)}</th>
          <th class="num">${money(r.contributed - r.expected)}</th><th></th></tr></tfoot></table></div></section>
      <div class="grid-2">
        <section class="card"><h2>Claims paid <span class="muted small">(beneficiaries confidential)</span></h2><table class="table compact">
          <thead><tr><th>Type</th><th class="num">No.</th><th class="num">Amount</th></tr></thead>
          <tbody>${r.claimsByType.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.count}</td><td class="num">${money(v.amount)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No claims paid this month.</td></tr>'}</tbody></table></section>
        <section class="card"><h2>Expenses</h2><table class="table compact">
          <thead><tr><th>Category</th><th class="num">No.</th><th class="num">Amount</th></tr></thead>
          <tbody>${r.expensesByCat.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.count}</td><td class="num">${money(v.amount)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No expenses this month.</td></tr>'}</tbody></table></section>
      </div>
    </div>`,
    bind(root) {
      $('#csvBtn', root).onclick = () => {
        const rows = [[`Welfare report – ${periodLabel(period)}`], [],
          ['Opening balance', r.opening.toFixed(2)], ['Verified income', r.income.toFixed(2)], ['Claims paid', r.claimsPaid.toFixed(2)],
          ['Expenses', r.expenses.toFixed(2)], ['Closing balance', r.closing.toFixed(2)], [],
          ['Center code', 'Center', 'Active staff', 'Expected', 'Paid', 'Variance', 'Status'],
          ...r.centers.map((x) => [ctag(x.center.id), x.center.name, x.staff, x.expected.toFixed(2), x.paid.toFixed(2), x.variance.toFixed(2), x.status]), [],
          ['Claims paid by type (beneficiaries confidential)', 'Count', 'Amount'], ...r.claimsByType.map(([k, v]) => [k, v.count, v.amount.toFixed(2)]), [],
          ['Expenses by category', 'Count', 'Amount'], ...r.expensesByCat.map(([k, v]) => [k, v.count, v.amount.toFixed(2)])];
        downloadCSV(`welfare-report-${period}.csv`, rows);
      };
    },
  };
}

export function annualReportPage({ q }) {
  const year = Number(q.get('year')) || new Date().getFullYear();
  const trend = yearTrend(year);
  const open = balanceAt(`${year}-01-01`);
  const tot = { income: sumBy(trend, (t) => t.income), claims: sumBy(trend, (t) => t.claims), expenses: sumBy(trend, (t) => t.expenses) };
  const close = (cents(open) + cents(tot.income) - cents(tot.claims) - cents(tot.expenses)) / 100;
  const { rows } = complianceMatrix(year);
  const ranking = [...rows].sort((a, b) => b.score - a.score || a.center.id.localeCompare(b.center.id));
  return {
    title: 'Reports',
    html: `${reportTabs('a')}
    <div class="toolbar no-print"><a class="btn btn-ghost" href="#/reports/annual?year=${year - 1}">← ${year - 1}</a><b>${year}</b>
      <a class="btn btn-ghost" href="#/reports/annual?year=${year + 1}">${year + 1} →</a><span class="spacer"></span><button class="btn btn-ghost" onclick="window.print()">🖨️ Print / PDF</button></div>
    <div class="report">
      <div class="report-head"><h1>${esc(S.pub.orgName)}</h1><h2>Annual Welfare Report — ${year}</h2><p class="muted small">Generated automatically on ${fmtDate(todayISO())}.</p></div>
      <div class="stats">${stat('Opening balance (1 Jan)', money(open))}${stat('Total income', money(tot.income), '', 'tone-good')}
        ${stat('Claims paid', money(tot.claims), '', 'tone-bad')}${stat('Expenses', money(tot.expenses), '', 'tone-bad')}${stat('Closing balance', money(close), '', 'tone-primary')}</div>
      <section class="card"><h2>Month by month</h2>${trendChart(trend)}
        <div class="table-wrap"><table class="table compact"><thead><tr><th>Month</th><th class="num">Income</th><th class="num">Claims</th><th class="num">Expenses</th><th class="num">Net</th></tr></thead>
        <tbody>${trend.map((t) => { const net = (cents(t.income) - cents(t.claims) - cents(t.expenses)) / 100; return `<tr><td>${esc(periodLabel(t.period))}</td><td class="num">${money(t.income)}</td>
          <td class="num">${money(t.claims)}</td><td class="num">${money(t.expenses)}</td><td class="num ${net < 0 ? 'neg' : ''}">${money(net)}</td></tr>`; }).join('')}</tbody></table></div></section>
      <section class="card"><h2>Center payment ranking</h2><p class="muted small">Number of months with a verified payment.</p>
        ${hbars(ranking.map((r) => [`<b>${esc(clabel(r.center.id))}</b>`, r.dueMonths ? (r.score / r.dueMonths) * 100 : 0, null, `${r.score}/${r.dueMonths}`]), undefined, (k) => k)}</section>
    </div>`,
  };
}

// ============================================================================
// Constitution
// ============================================================================
export function constitutionPage() {
  const arts = S.constitution;
  const last = arts.map((a) => a.updatedAt || '').sort().pop();
  return {
    title: 'Constitution',
    live: false,
    html: `<div class="toolbar no-print"><input type="search" id="cSearch" placeholder="Search the constitution…"><span class="spacer"></span>
      <button class="btn btn-ghost" onclick="window.print()">🖨️ Print</button>${isAdmin() ? '<a class="btn" href="#/constitution/edit">✏️ Edit</a>' : ''}</div>
    <div class="constitution">
      <nav class="toc no-print"><div class="nav-label">Contents</div>${arts.map((a) => `<a href="#" data-jump="${esc(a.id)}"><span class="muted">${esc(a.number)}</span> ${esc(a.title)}</a>`).join('')}</nav>
      <article class="card doc">
        <header class="doc-head"><div class="seal">📜</div><h1>The Constitution of the<br>${esc(S.pub.orgName)}</h1>${last ? `<p class="muted small">Last updated ${fmtDate(last)}</p>` : ''}</header>
        <p id="noHits" class="muted" hidden>No article matches your search.</p>
        ${arts.map((a) => `<section class="article" id="art-${esc(a.id)}"><h2><span class="art-no">${esc(a.number)}</span> ${esc(a.title)}</h2><div class="art-body">${formatArticle(a.body)}</div></section>`).join('')
          || '<p class="muted">No constitution has been added yet.</p>'}
      </article>
    </div>`,
    bind(root) {
      const box = $('#cSearch', root);
      box.addEventListener('input', () => {
        const t = box.value.trim().toLowerCase(); let hits = 0;
        $$('.article', root).forEach((s) => { const show = !t || s.textContent.toLowerCase().includes(t); s.hidden = !show; if (show) hits++; });
        $('#noHits', root).hidden = hits > 0;
      });
      $$('[data-jump]', root).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); $(`#art-${a.dataset.jump}`, root)?.scrollIntoView({ behavior: 'smooth' }); }));
    },
  };
}

export function editConstitutionPage() {
  const card = (a = {}) => `<div class="card art-edit" data-id="${esc(a.id || '')}">
    <div class="row"><label class="w-sm">Number <input name="number" value="${esc(a.number || '')}" placeholder="Article 14"></label><label class="grow">Title <input name="title" value="${esc(a.title || '')}" required></label></div>
    <label>Text <textarea name="body" rows="7">${esc(a.body || '')}</textarea></label>
    <div class="btn-row"><button type="button" class="btn btn-ghost btn-sm" data-up>↑ Move up</button><button type="button" class="btn btn-ghost btn-sm" data-remove>🗑 Remove</button></div></div>`;
  return {
    title: 'Edit constitution',
    html: `<div class="alert alert-info">Formatting: leave a blank line between paragraphs, start a line with <code>- </code> for a bullet point, and start a clause with its number (e.g. <code>4.2 The accountant…</code>).</div>
    <form class="form" id="constForm"><div id="articles">${S.constitution.map(card).join('')}</div>
      <div class="btn-row"><button type="button" class="btn btn-ghost" id="addArt">➕ Add article</button><button class="btn" type="submit">Save constitution</button><a class="btn btn-ghost" href="#/constitution">Cancel</a></div></form>`,
    bind(root) {
      const list = $('#articles', root);
      const removed = new Set();
      list.addEventListener('click', (e) => {
        const c = e.target.closest('.art-edit');
        if (e.target.hasAttribute('data-remove') && confirm('Remove this article?')) { if (c.dataset.id) removed.add(c.dataset.id); c.remove(); }
        if (e.target.hasAttribute('data-up') && c.previousElementSibling) list.insertBefore(c, c.previousElementSibling);
      });
      $('#addArt', root).onclick = () => { list.insertAdjacentHTML('beforeend', card()); list.lastElementChild.scrollIntoView({ behavior: 'smooth' }); };
      onSubmit($('#constForm', root), async () => {
        const d = db();
        const b = writeBatch(d);
        removed.forEach((id) => b.delete(doc(d, 'constitution', id)));
        $$('.art-edit', list).forEach((c, i) => {
          const data = { number: $('[name=number]', c).value.trim() || `Article ${i}`, title: $('[name=title]', c).value.trim(), body: $('[name=body]', c).value, position: i, updatedAt: nowISO() };
          b.set(c.dataset.id ? doc(d, 'constitution', c.dataset.id) : doc(collection(d, 'constitution')), data);
        });
        await b.commit();
        await audit('constitution.edit', 'Constitution updated');
        toast('Constitution saved.');
        go('constitution');
      });
    },
  };
}

// ============================================================================
// Notices
// ============================================================================
export function noticesPage() {
  const items = [...S.notices].sort((a, b) => (b.pinned - a.pinned) || b.createdAt.localeCompare(a.createdAt));
  return {
    title: 'Notice board',
    html: `${isOfficer() ? `<details class="card" ${items.length ? '' : 'open'}><summary><b>➕ Post a notice</b></summary>
      <form class="form" id="noticeForm" style="margin-top:.75rem"><label>Title <input name="title" required maxlength="200"></label>
      <label>Message <textarea name="body" rows="4" required></textarea></label><label class="check"><input type="checkbox" name="pinned"> Pin to top</label>
      <button class="btn" type="submit">Post notice</button></form></details>` : ''}
    ${items.map((n) => `<article class="card notice ${n.pinned ? 'pinned' : ''}"><h3>${n.pinned ? '📌 ' : ''}${esc(n.title)}</h3><p>${nl2br(n.body)}</p>
      <div class="row-between"><span class="muted small">${fmtDate(n.createdAt)} · ${esc(n.createdBy?.name)}</span>
      ${isOfficer() ? `<button class="btn btn-ghost btn-sm" data-del="${esc(n.id)}">Remove</button>` : ''}</div></article>`).join('') || '<div class="card empty"><p class="muted">No notices yet.</p></div>'}`,
    bind(root) {
      const f = $('#noticeForm', root);
      if (f) onSubmit(f, async (fd) => {
        await addDoc(collection(db(), 'notices'), { title: fd.get('title').trim().slice(0, 200), body: fd.get('body').trim(), pinned: !!fd.get('pinned'), createdAt: nowISO(), createdBy: { uid: S.user.uid, name: S.me.fullName } });
        await audit('notice.create', `Notice posted: ${fd.get('title').slice(0, 150)}`);
        toast('Notice posted.');
      });
      $$('[data-del]', root).forEach((b) => b.addEventListener('click', async () => {
        if (!confirm('Remove this notice?')) return;
        try { await deleteDoc(doc(db(), 'notices', b.dataset.del)); await audit('notice.delete', 'Notice removed'); } catch (e) { toast(friendlyError(e), 'danger'); }
      }));
    },
  };
}

// ============================================================================
// Audit trail
// ============================================================================
export async function auditPage() {
  const snap = await getDocs(query(collection(db(), 'audit'), orderBy('at', 'desc'), limit(300)));
  const logs = snap.docs.map((d) => d.data());
  return {
    title: 'Audit trail',
    html: `<p class="muted">A permanent record of who did what in the system (latest 300 entries). Entries cannot be edited or deleted.</p>
    <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
      <tbody>${logs.map((l) => `<tr><td class="nowrap">${fmtDateTime(l.at)}</td><td>${esc(l.name)} <span class="muted small">${esc(ctag(l.centerId))}</span></td><td><code>${esc(l.action)}</code></td><td>${esc(l.summary)}</td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>'}</tbody></table></div></div>`,
  };
}

// ============================================================================
// Staff
// ============================================================================
function showLoginDetails(member, result, isNew = true) {
  const center = member.centerId;
  modal(`<h2>${isNew ? 'Added' : 'Login reset for'} ${esc(member.fullName)}</h2>
    <p>Give ${esc(member.fullName)} these login details:</p>
    <dl class="kv"><dt>Center</dt><dd><b>${esc(centerName(center))}</b></dd>
    <dt>Surname</dt><dd><b>${esc(result.loginName)}</b></dd>
    <dt>Password</dt><dd class="temp-pass">${result.method === 'center'
      ? `the center code <code>${esc(codeOf(center))}</code>`
      : `<code>${esc(result.code)}</code>`}</dd></dl>
    ${result.method === 'center'
      ? `<p class="small muted">${roleOf(member.role) === 'accountant' ? 'Ask the accountant to choose a private password under “Set my own password” after logging in, so nobody else can act in their name.' : 'Members can only view records; they cannot change anything.'}</p>`
      : '<p class="small"><b>Write this code down now</b> — it is not shown again. They can change it under “Set my own password”.</p>'}`);
}
const splitName = (m) => {
  if (m.surname) return { surname: m.surname, otherNames: m.otherNames || '' };
  const parts = (m.fullName || '').trim().split(/\s+/);
  return { surname: parts.pop() || '', otherNames: parts.join(' ') };
};
// Accountants manage plain members of their own center; the committee manages everyone.
const canManage = (m) => isCommittee() || (isAccountant() && m.centerId === S.me.centerId && roleOf(m.role) === 'member');

async function setActive(m, active) {
  const d = db();
  const b = writeBatch(d);
  b.update(doc(d, 'members', m.id), { active });
  if (m.uid) {
    const u = await getDoc(doc(d, 'users', m.uid));
    if (u.exists()) b.update(doc(d, 'users', m.uid), { active });
  }
  await b.commit();
  await recountStaff(m.centerId);
  await audit(active ? 'staff.restore' : 'staff.remove', `${m.fullName} (${m.centerId}) ${active ? 'restored' : 'removed'} by ${S.me.fullName}`);
}

export function staffPage({ q }) {
  const center = isAccountant() ? S.me.centerId : (q.get('center') || '');
  const search = (q.get('q') || '').toLowerCase();
  let users = [...S.members];
  if (center) users = users.filter((m) => m.centerId === center);
  if (search) users = users.filter((m) => m.fullName.toLowerCase().includes(search) || (m.loginName || '').toLowerCase().includes(search));
  users.sort((a, b) => a.centerId.localeCompare(b.centerId) || splitName(a).surname.localeCompare(splitName(b).surname));
  const current = users.filter((m) => m.active !== false);
  const removed = users.filter((m) => m.active === false);
  const row = (m) => `<tr class="${m.active === false ? 'inactive' : ''}">
    <td><b>${esc(m.fullName)}</b><div class="muted small">${isCommittee() ? `${esc(ctag(m.centerId))} · ` : ''}${esc(roleLabel(m.role))} · logs in as <code>${esc(m.loginName)}</code>${m.phone ? ` · ${esc(m.phone)}` : ''}</div></td>
    <td class="num">${money(memberTotal(m.id))}</td>
    <td class="staff-actions">${canManage(m) && m.uid !== S.user.uid ? (m.active === false
      ? `<button class="btn btn-ghost btn-sm" data-restore="${esc(m.id)}">Restore</button>`
      : `<a class="btn btn-ghost btn-sm" href="#/staff/${esc(m.id)}">Edit</a><button class="btn btn-ghost btn-sm" data-reset="${esc(m.id)}">Reset login</button><button class="btn btn-ghost btn-sm neg" data-remove="${esc(m.id)}">Remove</button>`) : ''}</td></tr>`;
  const head = '<thead><tr><th>Name</th><th class="num">Contributed</th><th></th></tr></thead>';
  return {
    title: isAccountant() ? 'My center\'s members' : 'Members & roles',
    html: `<form class="toolbar filters" data-filter="staff">
      ${isAccountant() ? `<b>${esc(clabel(S.me.centerId))}</b>` : `<select name="center">${options(S.centers.map((c) => [c.id, clabel(c.id)]), center, 'All centers')}</select>`}
      <input type="search" name="q" value="${esc(q.get('q') || '')}" placeholder="Search by name"><button class="btn btn-ghost" type="submit">Search</button><span class="spacer"></span>
      <a class="btn" href="#/staff/new${center && isCommittee() ? `?center=${esc(center)}` : ''}">➕ Add ${isAccountant() ? 'member' : 'person'}</a>
      ${isCommittee() ? '<a class="btn btn-ghost" href="#/staff/import">⬆ Import CSV</a>' : ''}
    </form>
    <p class="muted">${isAccountant()
      ? 'Add every member of your center here. They log in by choosing the center, typing their surname and entering the center code. Members can only view records.'
      : 'Add accountants (one per center), committee members and members for any center. Accountants can only add and remove members of their own center.'}</p>
    <p class="muted small">${current.length} active ${current.length === 1 ? 'person' : 'people'} shown.</p>
    <div class="card"><div class="table-wrap"><table class="table staff-table">${head}
      <tbody>${current.map(row).join('') || '<tr><td colspan="3" class="muted">Nobody yet. Tap “Add”.</td></tr>'}</tbody></table></div></div>
    ${removed.length ? `<details class="card"><summary><b>Removed (${removed.length})</b> <span class="muted small">— kept so their payment history stays correct</span></summary>
      <div class="table-wrap"><table class="table staff-table">${head}<tbody>${removed.map(row).join('')}</tbody></table></div></details>` : ''}`,
    bind(root) {
      $$('[data-reset]', root).forEach((b) => b.addEventListener('click', async () => {
        const m = byId(S.members, b.dataset.reset);
        const msg = roleOf(m.role) === 'committee' ? `Give ${m.fullName} a new login code? Their old password will stop working.`
          : `Reset ${m.fullName}'s login? They will log in with the center code ${codeOf(m.centerId)} again (any private password they set stops working).`;
        if (!confirm(msg)) return;
        b.disabled = true;
        try { showLoginDetails(m, await resetStaffPassword(m), false); } catch (e) { toast(friendlyError(e), 'danger'); } finally { b.disabled = false; }
      }));
      $$('[data-remove]', root).forEach((b) => b.addEventListener('click', async () => {
        const m = byId(S.members, b.dataset.remove);
        if (!confirm(`Remove ${m.fullName}? They will no longer be able to log in. Their past contributions stay in the records.`)) return;
        b.disabled = true;
        try { await setActive(m, false); toast(`${m.fullName} removed.`, 'info'); } catch (e) { toast(friendlyError(e), 'danger'); b.disabled = false; }
      }));
      $$('[data-restore]', root).forEach((b) => b.addEventListener('click', async () => {
        const m = byId(S.members, b.dataset.restore);
        b.disabled = true;
        try { await setActive(m, true); toast(`${m.fullName} restored.`); } catch (e) { toast(friendlyError(e), 'danger'); b.disabled = false; }
      }));
    },
  };
}

const ROLE_HELP = `<p class="muted small"><b>Member</b>: can only view. <b>Center Accountant</b>: adds and removes members of their own center and records that center's payments.
  <b>Welfare Committee</b>: manages everything for all centers — accountants, members, payments, claims, expenses and settings.</p>`;

export function editStaffPage({ id, q }) {
  const m = id ? byId(S.members, id) : null;
  if (id && !m) return { title: 'Members', html: '<div class="card empty"><p>Person not found.</p></div>' };
  if (m && !canManage(m)) return { title: 'Members', html: '<div class="card empty"><p>You cannot edit this person.</p></div>' };
  const centerId = m?.centerId || (isCommittee() ? (q?.get('center') || S.me.centerId) : S.me.centerId);
  const nm = m ? splitName(m) : { surname: '', otherNames: '' };
  const self = m && m.uid === S.user.uid;
  return {
    title: m ? 'Edit person' : (isAccountant() ? 'Add member' : 'Add person'),
    html: `<div class="card narrow"><form class="form" id="staffForm">
      ${isCommittee() && !m ? `<label>Center <select name="center" required>${options(S.centers.filter((c) => c.active !== false).map((c) => [c.id, clabel(c.id)]), centerId)}</select></label>`
        : `<p class="muted">Center: <b>${esc(clabel(centerId))}</b></p>`}
      ${isCommittee() && !self ? `<label>Role <select name="role">${options(Object.entries(ROLES), roleOf(m?.role || 'member'))}</select></label>${ROLE_HELP}` : ''}
      <div class="row"><label class="grow">Surname <input name="surname" value="${esc(nm.surname)}" required autocapitalize="words"></label>
      <label class="grow">Other names <input name="otherNames" value="${esc(nm.otherNames)}" autocapitalize="words"></label></div>
      ${m ? `<p class="small">Logs in as: <code>${esc(m.loginName)}</code> <span class="muted">(cannot be changed)</span></p>`
        : `<label>Login name <small>(the surname — change only if someone at this center already has the same surname, e.g. "Mensah Ama")</small><input name="loginName" autocapitalize="words"></label>`}
      <label>Phone <small>(optional)</small><input name="phone" value="${esc(m?.phone || '')}" inputmode="tel"></label>
      <div class="btn-row"><button class="btn" type="submit" value="done">Save</button>
        ${m ? '' : '<button class="btn btn-ghost" type="submit" value="another">Save &amp; add another</button>'}
        <a class="btn btn-ghost" href="#/staff">Cancel</a></div>
    </form></div>`,
    bind(root) {
      const form = $('#staffForm', root);
      const ln = $('[name=loginName]', form), sn = $('[name=surname]', form);
      if (ln) {
        let edited = false;
        ln.addEventListener('input', () => { edited = !!ln.value; });
        sn.addEventListener('input', () => { if (!edited) ln.value = sn.value; });
      }
      onSubmit(form, async (f, submitter) => {
        const role = isCommittee() && !self ? f.get('role') : (m ? m.role : 'member');
        const surname = f.get('surname').trim(), otherNames = f.get('otherNames').trim();
        if (!surname) throw new Error('Surname is required.');
        const fullName = `${otherNames} ${surname}`.trim();
        if (!m) {
          const data = { centerId: isCommittee() ? f.get('center') : S.me.centerId, surname, otherNames, loginName: f.get('loginName') || surname, phone: f.get('phone').trim(), role };
          const result = await createStaffAccount(data);
          showLoginDetails({ ...data, fullName }, result);
          if (submitter?.value === 'another') {
            const keepCenter = data.centerId, keepRole = role;
            form.reset();
            if (isCommittee()) { $('[name=center]', form).value = keepCenter; $('[name=role]', form).value = keepRole; }
            sn.focus();
          } else go(isCommittee() ? `staff?center=${encodeURIComponent(data.centerId)}` : 'staff');
          return;
        }
        const d = db();
        const b = writeBatch(d);
        b.update(doc(d, 'members', m.id), { surname, otherNames, fullName, phone: f.get('phone').trim(), role });
        const u = m.uid ? await getDoc(doc(d, 'users', m.uid)) : null;
        if (u?.exists()) b.update(doc(d, 'users', m.uid), { fullName, role });
        await b.commit();
        if (roleOf(role) !== roleOf(m.role)) {
          // committee members use their own password; others use the center code
          toast(`${fullName} is now ${roleLabel(role)}. Use “Reset login” to give them the right login.`, 'info');
        }
        await audit('staff.save', `${fullName} (${m.centerId}) saved as ${roleLabel(role)}`);
        toast('Saved.');
        go('staff');
      });
    },
  };
}

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function importStaffPage() {
  return {
    title: 'Import people',
    html: `<div class="card narrow"><p>Upload a CSV (save one from Excel or Google Sheets) with a header row:<br><code>center_code,surname,other_names,phone,role,login_name</code><br>
      Only <code>center_code</code> and <code>surname</code> are required. <code>role</code> can be member (default), accountant or committee.
      <code>login_name</code> is only needed when two people at the same center share a surname.</p>
      <pre class="code">center_code,surname,other_names,phone,role,login_name
GH0101,Mensah,Ama,0241234567,accountant,
GH0101,Owusu,Kofi Yaw,0207654321,,
GH0101,Mensah,Kwame,,,Mensah Kwame</pre>
      <form class="form" id="importForm"><input type="file" name="csv" accept=".csv,text/csv" required><button class="btn" type="submit">Import</button></form></div>
    <div id="importResult"></div>`,
    bind(root) {
      onSubmit($('#importForm', root), async (f) => {
        const rows = parseCSV(await f.get('csv').text());
        const header = (rows.shift() || []).map((h) => h.trim().toLowerCase());
        const col = (r, name) => (header.includes(name) ? (r[header.indexOf(name)] || '').trim() : '');
        if (!header.includes('center_code') || !header.includes('surname')) throw new Error('The CSV must have center_code and surname columns.');
        const out = $('#importResult', root);
        const created = [], skipped = [];
        const touched = new Set();
        for (const [i, r] of rows.entries()) {
          const typedCode = col(r, 'center_code').toUpperCase();
          const data = { centerId: (S.centers.find((c) => codeOf(c.id).toUpperCase() === typedCode) || byId(S.centers, typedCode) || { id: typedCode }).id, surname: col(r, 'surname'), otherNames: col(r, 'other_names'), loginName: col(r, 'login_name'), phone: col(r, 'phone'), role: (col(r, 'role') || 'member').toLowerCase() };
          out.innerHTML = `<div class="alert alert-info">Creating accounts… ${i + 1} of ${rows.length}</div>`;
          try {
            if (!byId(S.centers, data.centerId)) throw new Error(`unknown center ${data.centerId}`);
            const res = await createStaffAccount(data, { recount: false });
            created.push({ ...data, loginName: res.loginName, fullName: `${data.otherNames} ${data.surname}`.trim(), password: res.code || `center code ${codeOf(data.centerId)}` });
            touched.add(data.centerId);
          } catch (e) { skipped.push(`Row ${i + 2}: ${friendlyError(e)}`); }
        }
        for (const c of touched) await recountStaff(c);
        out.innerHTML = `<div class="card"><h2>Imported ${created.length}${skipped.length ? `, ${skipped.length} skipped` : ''}</h2>
          ${skipped.length ? `<div class="alert alert-warning">${skipped.map(esc).join('<br>')}</div>` : ''}
          ${created.length ? `<p><button class="btn btn-ghost btn-sm" id="dlPw">⬇ Download login list</button></p>
          <table class="table compact"><thead><tr><th>Center</th><th>Name</th><th>Surname to type</th><th>Password</th></tr></thead>
          <tbody>${created.map((c) => `<tr><td>${esc(ctag(c.centerId))}</td><td>${esc(c.fullName)}</td><td>${esc(c.loginName)}</td><td>${esc(c.password)}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
        const dl = $('#dlPw', out);
        if (dl) dl.onclick = () => downloadCSV('login-list.csv', [['center_code', 'name', 'surname_to_type', 'password'], ...created.map((c) => [c.centerId, c.fullName, c.loginName, c.password])]);
      });
    },
  };
}

// ============================================================================
// Centers & settings (admin)
// ============================================================================
const centerIsEmpty = (id) => !S.members.some((m) => m.centerId === id) && !S.remittances.some((r) => r.centerId === id);

// After a center's code changes, everyone at that center who logs in with the code needs their
// login re-issued with the new code. People who set their own password are left alone.
async function centerLoginsToUpdate(centerId) {
  const code = codeOf(centerId);
  const people = S.members.filter((m) => m.centerId === centerId && m.uid);
  const out = [];
  for (const m of people) {
    const l = await getDoc(doc(db(), 'logins', m.id));
    if (!l.exists()) continue;
    const login = l.data();
    if (login.method === 'center' && (login.pwCode || centerId) !== code) out.push(m);
  }
  return out;
}
async function updateCenterLogins(centerId, progress) {
  const todo = await centerLoginsToUpdate(centerId);
  for (const [i, m] of todo.entries()) {
    progress?.(i + 1, todo.length);
    await resetStaffPassword(m);
  }
  return todo.length;
}

export function centersPage() {
  const card = (c) => `<div class="card center-edit" data-id="${esc(c?.id || '')}">
    ${c ? '' : '<h2>➕ Add a center</h2>'}
    <div class="row wrap">
      <label class="w-code">Center code <input name="code" value="${esc(c ? codeOf(c.id) : '')}" placeholder="e.g. GH0115" autocapitalize="characters"></label>
      <label class="grow">Name <input name="name" value="${esc(c?.name || '')}" placeholder="Center name"></label>
    </div>
    <div class="row wrap">
      <label class="grow">Location <small>(optional)</small><input name="location" value="${esc(c?.location || '')}"></label>
      <label class="check"><input type="checkbox" name="active" ${!c || c.active !== false ? 'checked' : ''}> Active</label>
    </div>
    <div class="row-between">${c ? `<span class="muted small">${c.staffCount || 0} active member(s)</span>` : '<span></span>'}
      <div class="btn-row">${c && centerIsEmpty(c.id) ? `<button class="btn btn-ghost btn-sm" data-remove="${esc(c.id)}">Remove</button>` : ''}
      <button class="btn btn-sm" data-save>${c ? 'Save' : 'Add center'}</button></div></div>
  </div>`;
  return {
    title: 'Centers',
    html: `<p class="muted">The <b>center code</b> is the password members and the accountant of that center use to log in, so keep it within the center — it is not shown on the login page or to members.
      You can change a code at any time: their logins are updated automatically (people who set their own password keep it).</p>
    <div id="loginFix"></div>
    <div class="center-cards">${S.centers.map(card).join('')}${card(null)}</div>`,
    async bind(root) {
      $$('[data-save]', root).forEach((btn) => btn.addEventListener('click', async () => {
        const tr = btn.closest('[data-id]');
        const get = (n) => $(`[name=${n}]`, tr);
        btn.disabled = true;
        try {
          const code = get('code').value.trim().toUpperCase().replace(/\s+/g, '');
          if (!/^[A-Z0-9-]+$/.test(code)) throw new Error('Center code can only contain letters, numbers and dashes.');
          const name = get('name').value.trim();
          if (!name) throw new Error('Center name is required.');
          const clash = S.centers.find((c) => c.id !== tr.dataset.id && (codeOf(c.id) === code || c.id === code));
          if (clash) throw new Error(`Code ${code} is already used by ${clash.name}.`);
          const data = { code, name, location: get('location').value.trim(), active: get('active').checked };
          if (!tr.dataset.id) {
            await setDoc(doc(db(), 'centers', code), { ...data, staffCount: 0 });
            await audit('center.add', `Center ${code} – ${name} added`);
            toast('Center added.');
            render();
            return;
          }
          const id = tr.dataset.id;
          const oldCode = codeOf(id);
          if (code !== oldCode && !confirm(`Change ${name}'s code from ${oldCode} to ${code}?\n\nMembers and the accountant of this center will log in with ${code} from now on. Tell them the new code.`)) return;
          await updateDoc(doc(db(), 'centers', id), data);
          await audit('center.save', code !== oldCode ? `Center ${name}: code changed from ${oldCode} to ${code}` : `Center ${code} – ${name} saved`);
          if (code !== oldCode) {
            const S_ = S.centers.find((c) => c.id === id); if (S_) S_.code = code; // use the new code straight away
            btn.textContent = 'Updating logins…';
            const n = await updateCenterLogins(id, (i, t) => { btn.textContent = `Updating logins ${i}/${t}…`; });
            toast(`Code changed. ${n} login(s) now use ${code}.`);
          } else toast('Center saved.');
          render();
        } catch (e) { toast(friendlyError(e), 'danger'); } finally { btn.disabled = false; }
      }));
      $$('[data-remove]', root).forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.remove;
        if (!centerIsEmpty(id) || !confirm(`Remove center ${codeOf(id)} – ${centerName(id)}?`)) return;
        try {
          await deleteDoc(doc(db(), 'centers', id));
          await audit('center.delete', `Center ${codeOf(id)} removed`);
          toast('Center removed.', 'info');
          render();
        } catch (e) { toast(friendlyError(e), 'danger'); }
      }));
      // If an earlier code change was interrupted, offer to finish it.
      for (const c of S.centers) {
        const todo = await centerLoginsToUpdate(c.id);
        if (!todo.length || !$('#loginFix', root)) continue;
        $('#loginFix', root).insertAdjacentHTML('beforeend', `<div class="alert alert-warning">${todo.length} login(s) at ${esc(c.name)} still use the old code.
          <button class="btn btn-sm" data-fix="${esc(c.id)}">Update them now</button></div>`);
      }
      $$('[data-fix]', root).forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true;
        try { const n = await updateCenterLogins(b.dataset.fix, (i, t) => { b.textContent = `Updating ${i}/${t}…`; }); toast(`${n} login(s) updated.`); render(); }
        catch (e) { toast(friendlyError(e), 'danger'); b.disabled = false; }
      }));
    },
  };
}

export function settingsPage() {
  return {
    title: 'Settings',
    html: `<div class="card narrow"><form class="form" id="settingsForm">
      <label>Association name <input name="org" value="${esc(S.pub.orgName)}" required></label>
      <label>Currency symbol <input name="currency" value="${esc(S.pub.currency)}" required></label>
      <label>Monthly contribution per staff <input type="number" step="0.01" min="0.01" name="due" value="${esc(S.fin.monthlyDue)}" required></label>
      <label>Opening balance <small>(money in the fund before using this system)</small><input type="number" step="0.01" min="0" name="opening" value="${esc(S.fin.openingBalance)}"></label>
      <button class="btn" type="submit">Save settings</button></form></div>
    <div class="card narrow"><h2>Backup</h2>
      <p class="muted">Download all records (staff, payments, claims including confidential details, expenses, constitution, notices) as one file. Keep it somewhere safe, e.g. Google Drive. Proof photos are not included.</p>
      <button class="btn btn-ghost" id="backupBtn">⬇ Download backup</button></div>`,
    bind(root) {
      $('#backupBtn', root).onclick = () => {
        const data = { exportedAt: nowISO(), public: S.pub, finance: S.fin, centers: S.centers, members: S.members, remittances: S.remittances,
          claims: S.claims, claimsPrivate: S.claimsPriv, expenses: S.expenses, constitution: S.constitution, notices: S.notices };
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        a.download = `welfare-backup-${todayISO()}.json`;
        a.click();
        audit('backup', 'Backup downloaded');
      };
      onSubmit($('#settingsForm', root), async (f) => {
        const due = parseAmount(f.get('due'), 'Monthly contribution');
        const opening = parseAmount(f.get('opening') || 0, 'Opening balance', true);
        const b = writeBatch(db());
        b.update(doc(db(), 'config', 'public'), { orgName: f.get('org').trim(), currency: f.get('currency').trim() });
        b.update(doc(db(), 'config', 'finance'), { monthlyDue: due, openingBalance: opening });
        await b.commit();
        await audit('settings.save', `Settings updated (monthly due ${due}, opening balance ${opening})`);
        toast('Settings saved.');
      });
    },
  };
}
