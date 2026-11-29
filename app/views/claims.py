"""Claims.

* Welfare officials record claims and are the only people who see who benefited.
* Accountants record the payment of an approved claim (by claim reference) with proof.
* Everyone else sees claim type, amount and date only - never the beneficiary.
"""
from datetime import date, datetime
from decimal import Decimal

from flask import Blueprint, abort, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required

from .. import db
from ..finance import D
from ..models import CLAIM_TYPES, PAYMENT_METHODS, Center, Claim, User
from ..utils import audit, parse_date, parse_money, roles_required, save_upload

bp = Blueprint("claims", __name__, url_prefix="/claims")


def _next_ref():
    year = date.today().year
    prefix = f"CLM-{year}-"
    last = Claim.query.filter(Claim.ref.like(prefix + "%")).order_by(Claim.ref.desc()).first()
    n = int(last.ref.rsplit("-", 1)[1]) + 1 if last else 1
    return f"{prefix}{n:04d}"


@bp.route("/")
@login_required
def index():
    q = Claim.query
    status = request.args.get("status")
    if status in Claim.STATUS_LABELS:
        q = q.filter(Claim.status == status)
    ctype = request.args.get("type")
    if ctype:
        q = q.filter(Claim.claim_type == ctype)
    claims = q.order_by(Claim.created_at.desc()).all()

    paid = [c for c in Claim.query.filter_by(status=Claim.PAID)]
    by_type = {}
    for c in paid:
        row = by_type.setdefault(c.claim_type, {"count": 0, "amount": Decimal("0")})
        row["count"] += 1
        row["amount"] += D(c.amount_paid)
    by_type = dict(sorted(by_type.items(), key=lambda kv: kv[1]["amount"], reverse=True))
    totals = {
        "paid_count": len(paid),
        "paid_amount": sum((D(c.amount_paid) for c in paid), Decimal("0")),
        "awaiting": Claim.query.filter_by(status=Claim.AWAITING_PAYMENT).count(),
        "this_year": sum((D(c.amount_paid) for c in paid if c.paid_on and c.paid_on.year == date.today().year),
                         Decimal("0")),
    }
    return render_template("claims/index.html", claims=claims, by_type=by_type, totals=totals,
                           types=CLAIM_TYPES, status=status, ctype=ctype,
                           confidential=current_user.is_officer)


@bp.route("/new", methods=["GET", "POST"])
@roles_required("welfare_officer", "admin")
def new():
    members = (User.query.join(Center).filter(User.active.is_(True)).order_by(Center.code, User.full_name).all())
    form = request.form
    if request.method == "POST":
        try:
            ctype = form.get("claim_type")
            if ctype not in CLAIM_TYPES:
                raise ValueError("Choose a claim type.")
            member = db.session.get(User, form.get("member_id", type=int))
            if not member:
                raise ValueError("Choose the staff member making the claim.")
            amount = parse_money(form.get("amount_approved"), "Approved amount")
            event_date = parse_date(form.get("event_date"), "Event date") if form.get("event_date") else None
        except ValueError as exc:
            flash(str(exc), "danger")
            return render_template("claims/new.html", members=members, types=CLAIM_TYPES, form=form)
        claim = Claim(ref=_next_ref(), claim_type=ctype, member=member, amount_approved=amount,
                      event_date=event_date, beneficiary_note=form.get("beneficiary_note", "").strip(),
                      officer_notes=form.get("officer_notes", "").strip(), created_by=current_user)
        db.session.add(claim)
        audit("claim.create", f"Claim {claim.ref} ({ctype}) approved for {amount}")
        db.session.commit()
        flash(f"Claim {claim.ref} recorded and sent to the accountant for payment.", "success")
        return redirect(url_for("claims.detail", cid=claim.id))
    return render_template("claims/new.html", members=members, types=CLAIM_TYPES, form={})


@bp.route("/<int:cid>")
@login_required
def detail(cid):
    claim = db.get_or_404(Claim, cid)
    return render_template("claims/detail.html", claim=claim, confidential=current_user.is_officer,
                           methods=PAYMENT_METHODS)


@bp.route("/<int:cid>/pay", methods=["POST"])
@roles_required("accountant")
def pay(cid):
    claim = db.get_or_404(Claim, cid)
    if claim.status != Claim.AWAITING_PAYMENT:
        flash("This claim is not awaiting payment.", "warning")
        return redirect(url_for("claims.detail", cid=cid))
    form = request.form
    try:
        amount = parse_money(form.get("amount_paid"), "Amount paid")
        paid_on = parse_date(form.get("paid_on"), "Payment date")
        if paid_on > date.today():
            raise ValueError("Payment date cannot be in the future.")
        method = form.get("payment_method")
        if method not in PAYMENT_METHODS:
            raise ValueError("Choose a payment method.")
        stored, original = save_upload(request.files.get("proof"), f"claim_{claim.ref}")
        if not stored:
            raise ValueError("Please attach proof of payment.")
    except ValueError as exc:
        flash(str(exc), "danger")
        return redirect(url_for("claims.detail", cid=cid))
    claim.amount_paid = amount
    claim.paid_on = paid_on
    claim.payment_method = method
    claim.payment_reference = form.get("payment_reference", "").strip()
    claim.payment_proof_file = stored
    claim.payment_proof_original_name = original
    claim.paid_by = current_user
    claim.paid_recorded_at = datetime.utcnow()
    claim.status = Claim.PAID
    audit("claim.pay", f"Claim {claim.ref} paid: {amount} via {method}")
    db.session.commit()
    flash(f"Payment for {claim.ref} recorded.", "success")
    return redirect(url_for("claims.detail", cid=cid))


@bp.route("/<int:cid>/cancel", methods=["POST"])
@roles_required("welfare_officer", "admin")
def cancel(cid):
    claim = db.get_or_404(Claim, cid)
    if claim.status != Claim.AWAITING_PAYMENT:
        abort(400)
    claim.status = Claim.CANCELLED
    reason = request.form.get("reason", "").strip()
    claim.officer_notes = (claim.officer_notes + f"\nCancelled: {reason}").strip()
    audit("claim.cancel", f"Claim {claim.ref} cancelled")
    db.session.commit()
    flash("Claim cancelled.", "info")
    return redirect(url_for("claims.detail", cid=cid))
