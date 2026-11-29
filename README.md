# Afadzato Guan Welfare Portal

Record keeping, dashboard and transparency portal for the Afadzato Guan cluster welfare: 14 centers, each with a center code and name.
It runs entirely on **Firebase's free plan** (Authentication, Firestore and Hosting). There is no server to maintain and nothing to renew.

**👉 To put it online, follow [FIREBASE_SETUP.md](FIREBASE_SETUP.md). It can all be done from a phone.**

## Three roles

| | Member | Center Accountant | Welfare Committee |
|---|:-:|:-:|:-:|
| Log in with | surname + **center code** | surname + **center code** (or own password) | surname + own password |
| See own contributions, dashboard, tracker, cash book, reports, expenses, constitution | ✅ | ✅ | ✅ |
| See claims (type and amount only, names hidden) | ✅ | ✅ | ✅ (with names) |
| Add / remove members | | ✅ own center | ✅ any center |
| Record a center's monthly payment (number of staff × amount = total, with proof) | | ✅ own center (checked by committee) | ✅ any center |
| Change a center's code (its login password) | | | ✅ |
| Add accountants and committee members | | | ✅ |
| Verify payments, record and pay claims, add expenses (with proof) | | | ✅ |
| Centers, settings, constitution, notices, audit trail, backup | | | ✅ |

These permissions are enforced by the Firestore security rules (`firestore.rules`), which the GitHub deploy publishes automatically.
Claimant names live in a separate collection that only the committee can read.

## Features
- **Dashboard**: fund balance, personal totals, money in/out chart, this month's status for all 14 centers, notices.
- **Center payments**: the accountant ticks the staff covered, attaches a photo or PDF proof (photos are compressed automatically), and a welfare official verifies it. A staff member can't be credited twice for the same month.
- **Payment tracker**: a grid of 14 centers × 12 months.
- **Claims**: officials approve claims, accountants pay them with proof, and everyone else sees anonymised amounts by type.
- **Expenses**: categorised and visible to all, with optional receipts.
- **Cash book**: every inflow and outflow with a running balance.
- **Automatic reports**: monthly (with a written summary, center-by-center table, claims and expenses) and annual (trend and center ranking). Print/PDF and CSV.
- **Constitution**: clear, searchable and printable. The admin edits it in the app.
- **Audit trail**, forced password change on first login, deactivating staff, and one-click JSON backup.

## Project layout
```
public/             the web app (plain HTML/CSS/JavaScript, no build step)
  app.js            start-up and Firebase connection
  views.js          login, setup, layout, dashboard, payments
  pages.js          claims, expenses, reports, constitution, staff, settings
  lib.js            shared helpers and finance calculations
firestore.rules     database security rules
firebase.json       hosting configuration
.github/workflows/  automatic deploy to Firebase Hosting on every push
tests/              security-rule tests (run against the Firebase emulator)
```

## Developing locally (optional, needs a computer)
```bash
npm install -g firebase-tools
firebase emulators:start --only auth,firestore,hosting --project demo-welfare
# Set useEmulator: true plus any apiKey/projectId in public/firebase-config.js to point the app at the emulators.
cd tests && npm install && npm test      # security-rule tests
```
