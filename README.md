# Staff Welfare Portal

A record-keeping system and dashboard for a staff welfare association with 14 centers.

## Who can do what

| Feature | Staff member | Center accountant | Welfare official | Admin |
|---|---|---|---|---|
| Log in with **Center ID + Staff ID** and see own contributions / print statement | ✅ | ✅ | ✅ | ✅ |
| Dashboard, payment tracker, cash book, reports, expenses, constitution, notices | ✅ | ✅ | ✅ | ✅ |
| Record the center's monthly payment with **proof of payment** | | ✅ (own center) | | |
| Verify or reject a center payment after checking the proof | | | ✅ | ✅ |
| Record claims and **see who the beneficiaries are** | | | ✅ | ✅ |
| See claims (type, amount, date only, names hidden) | ✅ | ✅ | ✅ | ✅ |
| Record payment of an approved claim (with proof) | | ✅ | | |
| Add expenses (e.g. TnT at weddings and funerals) | | | ✅ | ✅ |
| Post notices, view the audit trail | | | ✅ | ✅ |
| Add staff / reset passwords | | ✅ (own center) | | ✅ |
| Manage centers, settings, CSV staff import, edit constitution | | | | ✅ |

## Features
- **Dashboard**: fund balance, personal totals, money-in/out chart, this month's status for all 14 centers, latest notices.
- **Center payments**: the accountant ticks the staff covered (amount pre-filled from the monthly due), uploads proof (PDF/photo). Each staff member's contribution is then credited to them. A staff member can't be credited twice for the same month.
- **Payment tracker**: a 14 centers × 12 months grid showing paid/pending/rejected/not paid.
- **Claims**: welfare officials approve, the accountant pays and attaches proof, and members only see anonymised totals by type.
- **Expenses**: categorised spending with optional receipts, visible to everyone.
- **Cash book**: every verified inflow and every outflow with a running balance.
- **Reports** (generated automatically from the records): monthly report with a written summary, center-by-center expected vs paid, claims by type, expenses by category; annual report with monthly trend and center ranking. Print/PDF and CSV export.
- **Constitution**: clear, searchable and printable, with a table of contents. Admin edits it in the browser. *It starts with a template, so replace it with your approved constitution.*
- **Audit trail**: logins, payments, verifications, claims, expenses and setting changes are all logged.
- Security: hashed passwords, forced password change on first login, CSRF protection, role checks on every action, and proof files served only to permitted users.

## Run it

```bash
pip install -r requirements.txt
flask --app run.py run            # http://127.0.0.1:5000
```

The first start creates 14 centers (`C01`–`C14`, which you can rename under **Centers**), a constitution template and an administrator:

- Center **C01**, Staff ID **ADMIN**, password **ChangeMe123** (you must change it on first login)

Then go to **Settings** (association name, currency, monthly due, opening balance), **Centers**, and **Staff** (add staff one by one or import a CSV, and give one person per center the *Center Accountant* role).

Optional sample data to explore with: `flask --app run.py seed-demo` (staff password `password`, e.g. C03 / S0301 is an accountant and C02 / S0202 is a welfare official).
Forgot the admin password: `flask --app run.py reset-admin`.

**Putting it online from a phone:** see [DEPLOY_PYTHONANYWHERE.md](DEPLOY_PYTHONANYWHERE.md).

For production set `SECRET_KEY` (and optionally `DATABASE_URL`, `UPLOAD_FOLDER`) as environment variables and run behind a WSGI server such as gunicorn: `gunicorn "app:create_app()"`.
Data is stored in `instance/welfare.db` and uploaded proofs in `instance/uploads/`, so back up the `instance/` folder.
