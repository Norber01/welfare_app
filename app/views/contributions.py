from datetime import date, datetime
from decimal import Decimal

from flask import Blueprint, abort, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required

from .. import db
from ..finance import D, member_statement, monthly_due
from ..models import PAYMENT_METHODS, Center, Contribution, Remittance, User
from ..utils import audit, current_period, parse_date, parse_money, parse_period, roles_required, save_upload, shift_period

bp = Blueprint("contributions", __name__)


def _can_view_center(center_id):
    return current_user.is_officer or current_user.is_accountant or current_user.center_id == center_id


@bp.route("/my-contributions")
@login_required
def mine():
    year = request.args.get("year", type=int)
    lines = member_statement(current_user, year)
    years = sorted({int(l.period[:4]) for l in member_statement(current_user)} | {date.today().year}, reverse=True)
    total = sum((D(l.amount) for l in lines if l.remittance.status != Remittance.REJECTED), Decimal("0"))
    verified = sum((D(l.amount) for l in lines if l.remittance.status == Remittance.VERIFIED), Decimal("0"))
    printable = request.args.get("print") == "1"
    return render_template("contributions/mine.html", lines=lines, years=years, year=year,
                           total=total, verified=verified, printable=printable)


@bp.route("/remittances")
@login_required
def remittances():
    q = Remittance.query.join(Center)
    center_id = request.args.get("center", type=int)
    if not (current_user.is_officer or current_user.is_accountant):
        center_id = current_user.center_id
    if center_id:
        q = q.filter(Remittance.center_id == center_id)
    status = request.args.get("status")
    if status in (Remittance.PENDING, Remittance.VERIFIED, Remittance.REJECTED):
        q = q.filter(Remittance.status == status)
    period = request.args.get("period")
    if period:
        q = q.filter(Remittance.period == period)
    items = q.order_by(Remittance.period.desc(), Center.code).all()
    centers = Center.query.order_by(Center.code).all()
    return render_template("contributions/remittances.html", items=items, centers=centers,
                           center_id=center_id, status=status, period=period)


@bp.route("/remittances/new", methods=["GET", "POST"])
@roles_required("accountant")
def new_remittance():
    center = current_user.center
    staff = center.staff.filter_by(active=True).order_by(User.full_name).all()
    due = monthly_due()
    form = request.form
    if request.method == "POST":
        try:
            period = parse_period(form.get("period"))
            pay_date = parse_date(form.get("payment_date"), "Payment date")
            if pay_date > date.today():
                raise ValueError("Payment date cannot be in the future.")
            method = form.get("payment_method")
            if method not in PAYMENT_METHODS:
                raise ValueError("Choose a payment method.")
            lines = []
            for u in staff:
                if form.get(f"include_{u.id}"):
                    amt = parse_money(form.get(f"amount_{u.id}"), f"Amount for {u.full_name}")
                    already = (Contribution.query.join(Remittance)
                               .filter(Contribution.member_id == u.id, Contribution.period == period,
                                       Remittance.status != Remittance.REJECTED).first())
                    if already:
                        raise ValueError(f"{u.full_name} already has a contribution recorded for {period}.")
                    lines.append((u, amt))
            if not lines:
                raise ValueError("Tick at least one staff member included in this payment.")
            total = sum((a for _, a in lines), Decimal("0"))
            proof = request.files.get("proof")
            if not proof or not proof.filename:
                raise ValueError("Please attach proof of payment (receipt, bank slip or MoMo screenshot).")
            stored, original = save_upload(proof, f"rem_{center.code}_{period}")
        except ValueError as exc:
            flash(str(exc), "danger")
            return render_template("contributions/new_remittance.html", center=center, staff=staff, due=due,
                                   methods=PAYMENT_METHODS, form=form)

        rem = Remittance(center=center, period=period, amount=total, payment_date=pay_date,
                         payment_method=method, reference=form.get("reference", "").strip(),
                         notes=form.get("notes", "").strip(), proof_file=stored,
                         proof_original_name=original, recorded_by=current_user)
        db.session.add(rem)
        for u, amt in lines:
            db.session.add(Contribution(remittance=rem, member=u, period=period, amount=amt))
        audit("remittance.create", f"{center.code} recorded {period} welfare payment of {total} for {len(lines)} staff")
        db.session.commit()
        flash("Payment recorded. A welfare official will verify the proof of payment.", "success")
        return redirect(url_for("contributions.remittance_detail", rid=rem.id))

    defaults = {"period": shift_period(current_period(), -1), "payment_date": date.today().isoformat()}
    return render_template("contributions/new_remittance.html", center=center, staff=staff, due=due,
                           methods=PAYMENT_METHODS, form=defaults)


@bp.route("/remittances/<int:rid>")
@login_required
def remittance_detail(rid):
    rem = db.get_or_404(Remittance, rid)
    if not _can_view_center(rem.center_id):
        abort(403)
    lines = rem.lines.join(User).order_by(User.full_name).all()
    return render_template("contributions/remittance_detail.html", rem=rem, lines=lines)


@bp.route("/remittances/<int:rid>/review", methods=["POST"])
@roles_required("welfare_officer", "admin")
def review_remittance(rid):
    rem = db.get_or_404(Remittance, rid)
    decision = request.form.get("decision")
    if decision not in ("verify", "reject"):
        abort(400)
    note = request.form.get("review_note", "").strip()
    if decision == "reject" and not note:
        flash("Please give a reason when rejecting a payment.", "danger")
        return redirect(url_for("contributions.remittance_detail", rid=rid))
    rem.status = Remittance.VERIFIED if decision == "verify" else Remittance.REJECTED
    rem.reviewed_by = current_user
    rem.reviewed_at = datetime.utcnow()
    rem.review_note = note
    audit(f"remittance.{decision}", f"{rem.center.code} {rem.period} payment of {rem.amount} marked {rem.status}")
    db.session.commit()
    flash(f"Payment marked as {rem.status}.", "success")
    return redirect(url_for("contributions.remittance_detail", rid=rid))


@bp.route("/remittances/<int:rid>/delete", methods=["POST"])
@roles_required("accountant")
def delete_remittance(rid):
    rem = db.get_or_404(Remittance, rid)
    if rem.center_id != current_user.center_id or rem.status == Remittance.VERIFIED:
        abort(403)
    audit("remittance.delete", f"{rem.center.code} deleted {rem.status} {rem.period} payment of {rem.amount}")
    db.session.delete(rem)
    db.session.commit()
    flash("Payment record deleted.", "info")
    return redirect(url_for("contributions.remittances"))
