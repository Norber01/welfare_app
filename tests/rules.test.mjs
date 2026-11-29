// Security-rule tests. Run with:  cd tests && npm install && npm test
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch } from 'firebase/firestore';

let env;
const R = (data) => ({ centerId: 'C01', period: '2026-10', amount: 100, status: 'pending', recordedBy: { uid: 'acct1' }, ...data });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-welfare',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'config/public'), { orgName: 'X', currency: 'GH₵' });
    const users = {
      admin1: { role: 'admin', centerId: 'C01' }, off1: { role: 'committee', centerId: 'C02' },
      acct1: { role: 'accountant', centerId: 'C01' }, acct2: { role: 'accountant', centerId: 'C02' },
      mem1: { role: 'member', centerId: 'C01' }, mem2: { role: 'member', centerId: 'C02' },
      gone: { role: 'member', centerId: 'C01', active: false },
    };
    for (const [uid, u] of Object.entries(users)) {
      await setDoc(doc(d, 'users', uid), { active: true, memberKey: `${u.centerId}_${uid}`, ...u });
      await setDoc(doc(d, 'members', `${u.centerId}_${uid}`), { uid, role: u.role, centerId: u.centerId, active: true, fullName: uid });
    }
    await setDoc(doc(d, 'centers/C01'), { name: 'One', staffCount: 2 });
    await setDoc(doc(d, 'claims/c1'), { ref: 'CLM-1', claimType: 'Wedding', amountApproved: 500, status: 'awaiting_payment' });
    await setDoc(doc(d, 'claimsPrivate/c1'), { memberName: 'Secret Person' });
    await setDoc(doc(d, 'remittances/r1'), R({}));
    await setDoc(doc(d, 'proofs/p1'), { kind: 'remittance', centerId: 'C01', data: 'x' });
    await setDoc(doc(d, 'proofs/p2'), { kind: 'claim', centerId: 'C01', data: 'x' });
    await setDoc(doc(d, 'logins/C01_MEM1'), { email: 'a@b.c', centerId: 'C01' });
  });
});
const as = (uid) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

test('anyone can read the login lookup and centers, but not list logins', async () => {
  await assertSucceeds(getDoc(doc(anon(), 'logins/C01_MEM1')));
  await assertSucceeds(getDocs(collection(anon(), 'centers')));
  await assertFails(getDocs(collection(anon(), 'logins')));
  await assertFails(getDocs(collection(anon(), 'remittances')));
});

test('claim beneficiaries are visible only to welfare officials', async () => {
  await assertSucceeds(getDoc(doc(as('off1'), 'claimsPrivate/c1')));
  await assertSucceeds(getDoc(doc(as('admin1'), 'claimsPrivate/c1')));
  await assertFails(getDoc(doc(as('acct1'), 'claimsPrivate/c1')));
  await assertFails(getDoc(doc(as('mem1'), 'claimsPrivate/c1')));
  await assertSucceeds(getDoc(doc(as('mem1'), 'claims/c1'))); // amounts are public
});

test('only the committee records and pays claims', async () => {
  await assertFails(setDoc(doc(as('mem1'), 'claims/c2'), { status: 'awaiting_payment' }));
  await assertFails(setDoc(doc(as('acct1'), 'claims/c2'), { status: 'awaiting_payment' }));
  await assertSucceeds(setDoc(doc(as('off1'), 'claims/c2'), { status: 'awaiting_payment' }));
  const pay = { status: 'paid', amountPaid: 500, paidOn: '2026-11-01', paymentMethod: 'Cash', paymentReference: '', proofId: 'p', paidBy: {}, paidAt: 'x' };
  await assertFails(updateDoc(doc(as('acct1'), 'claims/c1'), pay));
  await assertFails(updateDoc(doc(as('off1'), 'claims/c1'), { ...pay, amountApproved: 9999 }));
  await assertSucceeds(updateDoc(doc(as('off1'), 'claims/c1'), pay));
  await assertFails(updateDoc(doc(as('admin1'), 'claims/c1'), { ...pay, amountPaid: 1 })); // already paid
});

test('accountants record their own center only (pending); committee records any center', async () => {
  await assertSucceeds(setDoc(doc(as('acct1'), 'remittances/n1'), R({})));
  await assertFails(setDoc(doc(as('acct1'), 'remittances/n2'), R({ centerId: 'C02' })));
  await assertFails(setDoc(doc(as('acct1'), 'remittances/n3'), R({ status: 'verified' })));
  await assertFails(setDoc(doc(as('mem1'), 'remittances/n4'), R({ recordedBy: { uid: 'mem1' } })));
  await assertSucceeds(setDoc(doc(as('off1'), 'remittances/n5'), R({ centerId: 'C07', status: 'verified', recordedBy: { uid: 'off1' } })));
  await assertFails(setDoc(doc(as('acct1'), 'remittances/n6'), R({ status: 'verified' })));
});

test('welfare officials verify payments but cannot change the amount', async () => {
  await assertFails(updateDoc(doc(as('acct1'), 'remittances/r1'), { status: 'verified' }));
  await assertFails(updateDoc(doc(as('off1'), 'remittances/r1'), { status: 'verified', amount: 1 }));
  await assertSucceeds(updateDoc(doc(as('off1'), 'remittances/r1'), { status: 'verified', reviewedBy: {}, reviewedAt: 'x', reviewNote: '' }));
  await assertFails(deleteDoc(doc(as('acct1'), 'remittances/r1'))); // verified records are permanent
});

test('proof files: own center and committee only', async () => {
  await assertSucceeds(getDoc(doc(as('mem1'), 'proofs/p1')));
  await assertFails(getDoc(doc(as('mem2'), 'proofs/p1')));
  await assertFails(getDoc(doc(as('acct2'), 'proofs/p1')));
  await assertFails(getDoc(doc(as('acct1'), 'proofs/p2')));
  await assertFails(getDoc(doc(as('mem1'), 'proofs/p2')));
  await assertSucceeds(getDoc(doc(as('off1'), 'proofs/p2')));
});

test('expenses are added by the committee and readable by all', async () => {
  await assertFails(setDoc(doc(as('acct1'), 'expenses/e1'), { amount: 1, recordedBy: { uid: 'acct1' } }));
  await assertFails(setDoc(doc(as('mem1'), 'expenses/e1'), { amount: 1, recordedBy: { uid: 'mem1' } }));
  await assertSucceeds(setDoc(doc(as('off1'), 'expenses/e1'), { amount: 1, recordedBy: { uid: 'off1' } }));
  await assertSucceeds(getDoc(doc(as('mem2'), 'expenses/e1')));
  await assertFails(deleteDoc(doc(as('acct1'), 'expenses/e1')));
});

test('members are view only', async () => {
  await assertFails(setDoc(doc(as('mem1'), 'remittances/x'), R({ recordedBy: { uid: 'mem1' } })));
  await assertFails(setDoc(doc(as('mem1'), 'members/C01_X'), { role: 'member', centerId: 'C01' }));
  await assertFails(setDoc(doc(as('mem1'), 'notices/n'), { title: 'x' }));
  await assertFails(updateDoc(doc(as('mem1'), 'config/public'), { orgName: 'x' }));
  await assertFails(setDoc(doc(as('mem1'), 'logins/C01_X'), { centerId: 'C01' }));
});

test('accountants remove (deactivate) members of their own center only', async () => {
  await assertSucceeds(updateDoc(doc(as('acct1'), 'members/C01_mem1'), { active: false }));
  await assertFails(updateDoc(doc(as('acct1'), 'members/C02_mem2'), { active: false }));
  await assertFails(updateDoc(doc(as('acct1'), 'members/C01_admin1'), { active: false }));
  await assertSucceeds(updateDoc(doc(as('off1'), 'members/C02_mem2'), { active: false }));
});

test('committee adds accountants and committee members to any center', async () => {
  await assertSucceeds(setDoc(doc(as('off1'), 'users/newacct'), { role: 'accountant', centerId: 'C09', active: true }));
  await assertSucceeds(setDoc(doc(as('admin1'), 'users/newcomm'), { role: 'committee', centerId: 'C03', active: true }));
  await assertFails(setDoc(doc(as('off1'), 'users/bad'), { role: 'superuser', centerId: 'C03', active: true }));
  await assertSucceeds(setDoc(doc(as('off1'), 'logins/C09_NEW'), { email: 'x', centerId: 'C09', method: 'center' }));
});

test('deactivated users lose all access', async () => {
  await assertFails(getDocs(collection(as('gone'), 'remittances')));
  await assertFails(getDoc(doc(as('gone'), 'claims/c1')));
});

test('people cannot promote themselves; accountants only add members to their own center', async () => {
  await assertFails(updateDoc(doc(as('mem1'), 'users/mem1'), { role: 'admin' }));
  await assertSucceeds(updateDoc(doc(as('mem1'), 'users/mem1'), { mustChange: false }));
  await assertSucceeds(setDoc(doc(as('acct1'), 'users/new1'), { role: 'member', centerId: 'C01', active: true }));
  await assertFails(setDoc(doc(as('acct1'), 'users/new2'), { role: 'admin', centerId: 'C01', active: true }));
  await assertFails(setDoc(doc(as('acct1'), 'users/new3'), { role: 'member', centerId: 'C02', active: true }));
  await assertFails(setDoc(doc(as('mem1'), 'users/new4'), { role: 'member', centerId: 'C01', active: true }));
  await assertSucceeds(getDocs(query(collection(as('acct1'), 'members'), where('centerId', '==', 'C01'))));
  await assertFails(getDocs(query(collection(as('acct1'), 'members'), where('centerId', '==', 'C02'))));
  await assertFails(getDocs(collection(as('mem1'), 'members')));
  await assertSucceeds(getDoc(doc(as('mem1'), 'members/C01_mem1')));
});

test('setup is locked once the portal exists', async () => {
  await assertFails(setDoc(doc(as('stranger'), 'users/stranger'), { role: 'admin', centerId: 'C01', active: true }));
  await assertFails(setDoc(doc(as('stranger'), 'config/public'), { orgName: 'Hacked' }));
});

test('setup is open on an empty database', async () => {
  await env.clearFirestore();
  const d = as('first');
  const b = writeBatch(d);
  b.set(doc(d, 'config/public'), { orgName: 'X' });
  b.set(doc(d, 'users/first'), { role: 'committee', centerId: 'C01', active: true });
  b.set(doc(d, 'centers/C01'), { name: 'A' });
  await assertSucceeds(b.commit());
});

test('audit entries cannot be edited or read by members', async () => {
  await assertSucceeds(setDoc(doc(as('mem1'), 'audit/a1'), { uid: 'mem1', action: 'x' }));
  await assertFails(setDoc(doc(as('mem1'), 'audit/a2'), { uid: 'someoneelse', action: 'x' }));
  await assertFails(getDoc(doc(as('mem1'), 'audit/a1')));
  await assertSucceeds(getDoc(doc(as('off1'), 'audit/a1')));
  await assertFails(updateDoc(doc(as('off1'), 'audit/a1'), { action: 'y' }));
});
