// Staff Welfare Portal — start-up: connect to Firebase, then hand over to views.js.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, connectFirestoreEmulator } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { ctx } from './lib.js';
import { start } from './views.js';

async function loadFirebaseConfig() {
  // On Firebase Hosting the project settings are served automatically.
  try {
    const r = await fetch('/__/firebase/init.json');
    if (r.ok) return await r.json();
  } catch (_) { /* not on Firebase Hosting */ }
  return (await import('./firebase-config.js')).default;
}

const cfg = await loadFirebaseConfig();
if (!cfg || !cfg.apiKey) {
  document.getElementById('app').innerHTML = `<div class="auth-wrap"><div class="auth-card"><h1>Almost there</h1>
    <p>This site is not connected to Firebase yet. Deploy it with Firebase Hosting (see FIREBASE_SETUP.md) or fill in <code>firebase-config.js</code>.</p></div></div>`;
} else {
  const app = initializeApp(cfg);
  ctx.auth = getAuth(app);
  // Long polling works on mobile networks, VPNs and proxies that break Firestore's default streaming connection.
  ctx.db = initializeFirestore(app, { experimentalForceLongPolling: true });
  ctx.secondaryAuth = getAuth(initializeApp(cfg, 'secondary')); // used to create staff accounts without logging you out
  if (cfg.useEmulator) {
    connectAuthEmulator(ctx.auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectAuthEmulator(ctx.secondaryAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(ctx.db, '127.0.0.1', 8080);
  }
  start();
}
