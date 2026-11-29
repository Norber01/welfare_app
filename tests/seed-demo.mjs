// Fills the LOCAL EMULATOR with sample data for trying the app out. Never runs against a real project.
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDocs, collection } from 'firebase/firestore';

const env = await initializeTestEnvironment({ projectId: 'demo-welfare', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 } });
let seed = 42; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pad = (n) => String(n).padStart(2, '0');
await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  const first = ['Ama', 'Kofi', 'Akosua', 'Kwame', 'Efua', 'Yaw', 'Abena', 'Kojo', 'Esi', 'Kwesi', 'Adwoa', 'Fiifi', 'Afia', 'Kwabena', 'Araba', 'Nana'];
  const last = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Addo', 'Osei', 'Appiah', 'Darko', 'Quaye', 'Ansah', 'Amoah', 'Badu'];
  const towns = ['Accra', 'Kumasi', 'Takoradi', 'Tamale', 'Ho', 'Cape Coast', 'Koforidua', 'Sunyani', 'Tema', 'Winneba'];
  const existing = (await getDocs(collection(d, 'members'))).docs.map((x) => ({ id: x.id, ...x.data() }));
  const due = 50, today = new Date();
  const periods = []; for (let i = 8; i >= 1; i--) { const t = new Date(today.getFullYear(), today.getMonth() - i, 1); periods.push(`${t.getFullYear()}-${pad(t.getMonth() + 1)}`); }
  for (let c = 1; c <= 14; c++) {
    const code = `C${pad(c)}`;
    const staff = existing.filter((m) => m.centerId === code);
    const n = 3 + Math.floor(rnd() * 3);
    for (let i = staff.length + 1; staff.length < n; i++) {
      const m = { id: `${code}_S${pad(c)}${pad(i + 10)}`, staffId: `S${pad(c)}${pad(i + 10)}`, centerId: code, fullName: `${pick(first)} ${pick(last)}`, role: 'member', active: true, uid: 'none', phone: '', joinedOn: '2025-01-01', createdAt: '2025-01-01' };
      await setDoc(doc(d, 'members', m.id), m); staff.push(m);
    }
    await setDoc(doc(d, 'centers', code), { name: `${towns[(c - 1) % towns.length]} Center`, location: towns[(c - 1) % towns.length], active: true, staffCount: staff.length });
    periods.forEach(async (p, idx) => {
      if (code === 'C03' && idx === periods.length - 1) return; // recorded live in the e2e test
      if ((idx === periods.length - 1 && rnd() < 0.3) || rnd() < 0.06) return;
      const [y, m] = p.split('-').map(Number);
      const pay = `${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}-${pad(1 + Math.floor(rnd() * 9))}`;
      const status = idx < periods.length - 1 || rnd() < 0.5 ? 'verified' : 'pending';
      const lines = staff.map((s) => ({ memberKey: s.id, name: s.fullName, staffId: s.staffId, amount: due }));
      await setDoc(doc(d, 'remittances', `demo-${code}-${p}`), { centerId: code, period: p, amount: due * staff.length, paymentDate: pay > today.toISOString().slice(0, 10) ? today.toISOString().slice(0, 10) : pay,
        method: pick(['Mobile Money', 'Bank Transfer', 'Bank Deposit']), reference: `TX${Math.floor(rnd() * 1e8)}`, notes: '', lines, memberKeys: lines.map((l) => l.memberKey), status,
        proofId: 'none', proofName: 'receipt.jpg', recordedBy: { uid: 'x', name: staff[0].fullName }, createdAt: `${pay}T09:00:00.000Z`,
        ...(status === 'verified' ? { reviewedBy: { uid: 'x', name: 'Kwame Official' }, reviewedAt: `${pay}T12:00:00.000Z`, reviewNote: '' } : {}) });
    });
  }
  const amounts = { 'Bereavement (parent)': 800, Wedding: 500, Childbirth: 400, 'Hospitalisation / illness': 600, 'Bereavement (spouse / child)': 1000 };
  for (let i = 0; i < 9; i++) {
    const type = pick(Object.keys(amounts));
    const dt = new Date(today - (10 + rnd() * 220) * 864e5).toISOString().slice(0, 10);
    const paid = i < 8;
    await setDoc(doc(d, 'claims', `demo-c${i}`), { ref: `CLM-${dt.slice(0, 4)}-${pad(90 + i)}`, claimType: type, amountApproved: amounts[type], status: paid ? 'paid' : 'awaiting_payment', createdAt: `${dt}T10:00:00.000Z`,
      createdBy: { name: 'Kwame Official' }, ...(paid ? { amountPaid: amounts[type], paidOn: dt, paymentMethod: 'Mobile Money', paymentReference: 'MM1', proofId: 'none', paidBy: { name: 'Paa Badu' }, paidAt: dt } : {}) });
    const m = pick(existing.length ? existing : [{ fullName: 'Ama Mensah', staffId: 'S0111', centerId: 'C01', id: 'C01_S0111' }]);
    await setDoc(doc(d, 'claimsPrivate', `demo-c${i}`), { memberKey: m.id, memberName: m.fullName, staffId: m.staffId, centerId: m.centerId, beneficiaryNote: '', notes: '' });
  }
  const cats = { 'Wedding support (TnT)': ["Association's TnT at a member's wedding", 300], 'Funeral support (TnT)': ["Association's TnT at a member's family funeral", 300], Transport: ['Transport for officials to attend event', 150], 'Bank charges': ['Monthly account maintenance fee', 25] };
  for (let i = 0; i < 7; i++) {
    const cat = pick(Object.keys(cats));
    await setDoc(doc(d, 'expenses', `demo-e${i}`), { category: cat, description: cats[cat][0], amount: cats[cat][1], spentOn: new Date(today - (5 + rnd() * 220) * 864e5).toISOString().slice(0, 10), proofId: null, recordedBy: { name: 'Kwame Official' }, createdAt: '' });
  }
  await setDoc(doc(d, 'notices', 'welcome'), { title: 'Welcome to the new welfare portal', body: 'All staff can now log in with their Center ID and Staff ID to see their contributions. Center accountants should record each month\'s payment with proof by the 10th.', pinned: true, createdAt: today.toISOString(), createdBy: { name: 'Grace Admin' } });
  await new Promise((r) => setTimeout(r, 1500));
});
await env.cleanup();
console.log('demo data added');
