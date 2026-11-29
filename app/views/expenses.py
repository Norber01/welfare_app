from datetime import date
from decimal import Decimal

from flask import Blueprint, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required

from .. import db
from ..finance import D
from ..models import EXPENSE_CATEGORIES, Expense
from ..utils import audit, parse_date, parse_money, roles_required, save_upload

bp = Blueprint("expenses", __name__, url_prefix="/expenses")


@bp.route("/")
@login_required
def index():
    year = request.args.get("year", type=int)
    q = Expense.query
    if year:
        q = q.filter(Expense.spent_on >= date(year, 1, 1), Expense.spent_on < date(year + 1, 1, 1))
    category = request.args.get("category")
    if category:
        q = q.filter(Expense.category == category)
    items = q.order_by(Expense.spent_on.desc()).all()
    by_cat = {}
    for e in items:
        by_cat[e.category] = by_cat.get(e.category, Decimal("0")) + D(e.amount)
    years = sorted({e.spent_on.year for e in Expense.query} | {date.today().year}, reverse=True)
    return render_template("expenses/index.html", items=items, by_cat=by_cat, categories=EXPENSE_CATEGORIES,
                           total=sum(by_cat.values(), Decimal("0")), year=year, years=years, category=category)


@bp.route("/new", methods=["GET", "POST"])
@roles_required("welfare_officer", "admin")
def new():
    form = request.form
    if request.method == "POST":
        try:
            category = form.get("category")
            if category not in EXPENSE_CATEGORIES:
                raise ValueError("Choose a category.")
            description = form.get("description", "").strip()
            if not description:
                raise ValueError("Describe what the money was used for.")
            amount = parse_money(form.get("amount"))
            spent_on = parse_date(form.get("spent_on"))
            if spent_on > date.today():
                raise ValueError("Date cannot be in the future.")
            stored, original = save_upload(request.files.get("receipt"), "exp")
        except ValueError as exc:
            flash(str(exc), "danger")
            return render_template("expenses/new.html", categories=EXPENSE_CATEGORIES, form=form)
        e = Expense(category=category, description=description[:255], amount=amount, spent_on=spent_on,
                    receipt_file=stored, receipt_original_name=original, recorded_by=current_user)
        db.session.add(e)
        audit("expense.create", f"Expense {category}: {amount} – {description[:120]}")
        db.session.commit()
        flash("Expense recorded.", "success")
        return redirect(url_for("expenses.index"))
    return render_template("expenses/new.html", categories=EXPENSE_CATEGORIES,
                           form={"spent_on": date.today().isoformat()})


@bp.route("/<int:eid>/delete", methods=["POST"])
@roles_required("admin")
def delete(eid):
    e = db.get_or_404(Expense, eid)
    audit("expense.delete", f"Deleted expense {e.category}: {e.amount} – {e.description[:120]}")
    db.session.delete(e)
    db.session.commit()
    flash("Expense deleted.", "info")
    return redirect(url_for("expenses.index"))
