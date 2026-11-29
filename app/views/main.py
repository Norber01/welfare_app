import os
from datetime import date

from flask import Blueprint, abort, current_app, render_template, request, send_from_directory
from flask_login import current_user, login_required

from .. import db
from ..finance import center_period_status, compliance_matrix, fund_summary, member_statement, month_report, year_trend
from ..models import Announcement, AuditLog, Claim, Expense, Remittance
from ..utils import current_period, roles_required, shift_period

bp = Blueprint("main", __name__)


@bp.route("/")
@login_required
def dashboard():
    period = current_period()
    last_period = shift_period(period, -1)
    summary = fund_summary()
    my_lines = member_statement(current_user)
    my_year = [l for l in my_lines if l.period.startswith(str(date.today().year))]
    centers_now = center_period_status(last_period)
    my_center_row = next((r for r in centers_now if r["center"].id == current_user.center_id), None)
    trend = year_trend(date.today().year)
    announcements = (Announcement.query.order_by(Announcement.pinned.desc(), Announcement.created_at.desc())
                     .limit(3).all())
    recent_claims = (Claim.query.filter_by(status=Claim.PAID).order_by(Claim.paid_on.desc()).limit(5).all())
    recent_expenses = Expense.query.order_by(Expense.spent_on.desc()).limit(5).all()
    pending_reviews = Remittance.query.filter_by(status=Remittance.PENDING).count() if current_user.is_officer else 0
    awaiting_payment = Claim.query.filter_by(status=Claim.AWAITING_PAYMENT).count()
    last_report = month_report(last_period)
    return render_template(
        "dashboard.html", summary=summary, my_lines=my_lines[:6], my_total=current_user.total_contributed,
        my_year_total=sum(l.amount for l in my_year), my_year_months=len({l.period for l in my_year}),
        centers_now=centers_now, last_period=last_period, my_center_row=my_center_row, trend=trend,
        announcements=announcements, recent_claims=recent_claims, recent_expenses=recent_expenses,
        pending_reviews=pending_reviews, awaiting_payment=awaiting_payment, last_report=last_report,
    )


@bp.route("/compliance")
@login_required
def compliance():
    year = request.args.get("year", date.today().year, type=int)
    periods, matrix = compliance_matrix(year)
    return render_template("compliance.html", year=year, periods=periods, matrix=matrix)


@bp.route("/ledger")
@login_required
def ledger():
    """Public, anonymised cash book: every cedi in and out with a running balance."""
    from ..finance import D, opening_balance
    entries = []
    for r in Remittance.query.filter_by(status=Remittance.VERIFIED).all():
        entries.append({"date": r.payment_date, "kind": "in", "label": f"{r.center.code} – {r.center.name}",
                        "detail": f"Welfare dues for {r.period}", "amount": D(r.amount)})
    for c in Claim.query.filter_by(status=Claim.PAID).all():
        entries.append({"date": c.paid_on, "kind": "claim", "label": f"Claim {c.ref}",
                        "detail": c.claim_type, "amount": -D(c.amount_paid)})
    for e in Expense.query.all():
        entries.append({"date": e.spent_on, "kind": "expense", "label": e.category,
                        "detail": e.description, "amount": -D(e.amount)})
    entries.sort(key=lambda x: (x["date"], 0 if x["kind"] == "in" else 1))
    bal = opening_balance()
    for e in entries:
        bal += e["amount"]
        e["balance"] = bal
    entries.reverse()
    return render_template("ledger.html", entries=entries, opening=opening_balance())


@bp.route("/audit-log")
@roles_required("welfare_officer", "admin")
def audit_log():
    page = request.args.get("page", 1, type=int)
    logs = AuditLog.query.order_by(AuditLog.created_at.desc()).paginate(page=page, per_page=50)
    return render_template("audit_log.html", logs=logs)


@bp.route("/files/<path:filename>")
@login_required
def uploaded_file(filename):
    """Serve proof-of-payment files only to people allowed to see them."""
    rem = Remittance.query.filter_by(proof_file=filename).first()
    claim = Claim.query.filter_by(payment_proof_file=filename).first()
    exp = Expense.query.filter_by(receipt_file=filename).first()
    if rem:
        allowed = (current_user.is_officer or current_user.is_accountant
                   or current_user.center_id == rem.center_id)
        name = rem.proof_original_name
    elif claim:
        allowed = current_user.is_officer or current_user.is_accountant
        name = claim.payment_proof_original_name
    elif exp:
        allowed = True  # expense receipts are public for transparency
        name = exp.receipt_original_name
    else:
        abort(404)
    if not allowed:
        abort(403)
    return send_from_directory(current_app.config["UPLOAD_FOLDER"], filename, download_name=name)
