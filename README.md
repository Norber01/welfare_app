# Afadzato Guan Welfare Portal

Record keeping, dashboard and transparency portal for the Afadzato Guan cluster welfare: 14 centers, each with a center code and name.
It runs entirely on **Firebase's free plan** (Authentication, Firestore and Hosting). There is no server to maintain and nothing to renew.

**👉 To put it online, follow [FIREBASE_SETUP.md](FIREBASE_SETUP.md). It can all be done from a phone.**

## Who can do what

| | Staff member | Center accountant | Welfare official | Admin |
|---|:-:|:-:|:-:|:-:|
| Log in with **center + surname + 6-digit code**, see and print own contributions | ✅ | ✅ | ✅ | ✅ |
| Dashboard, payment tracker, cash book, reports, expenses, constitution, notices | ✅ | ✅ | ✅ | ✅ |
| Record the center's monthly payment with **proof of payment** | | ✅ own center | | |
| Verify or reject a center payment after checking the proof | | | ✅ | ✅ |
| Record claims and **see who the beneficiaries are** | | | ✅ | ✅ |
| See claims (type, amount and date only, names hidden) | ✅ | ✅ | ✅ | ✅ |
| Record payment of an approved claim, with proof | | ✅ | | |
| Add expenses (e.g. TnT at weddings and funerals) | | | ✅ | ✅ |
| Post notices, view the audit trail | | | ✅ | ✅ |
| Add staff and issue login codes | | ✅ own center | | ✅ |
| Centers, settings, CSV import, edit constitution, backup | | | | ✅ |

These permissions are enforced by the Firestore security rules (`firestore.rules`), not just hidden in the app. Claimant names are stored in a separate collection that only welfare officials can read.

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
