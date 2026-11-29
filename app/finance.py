"""Calculations shared by the dashboard, ledger and reports."""
from collections import OrderedDict
from datetime import date
from decimal import Decimal

from sqlalchemy import func

from . import db
from .models import Center, Claim, Contribution, Expense, Remittance, Setting, User
from .utils import periods_of_year


def D(value):
    return Decimal(str(value or 0)).quantize(Decimal("0.01"))


def period_bounds(period):
    y, m = map(int, period.split("-"))
    start = date(y, m, 1)
    end = date(y + (m == 12), (m % 12) + 1, 1)
    return start, end


def monthly_due():
    return D(Setting.get("monthly_due"))


def opening_balance():
    return D(Setting.get("opening_balance"))


# ---------------------------------------------------------------------------
# Money in / out
# ---------------------------------------------------------------------------
def income(start=None, end=None, status=Remittance.VERIFIED):
    q = db.session.query(func.coalesce(func.sum(Remittance.amount), 0))
    q = q.filter(Remittance.status == status)
    if start:
        q = q.filter(Remittance.payment_date >= start)
    if end:
        q = q.filter(Remittance.payment_date < end)
    return D(q.scalar())


def claims_paid(start=None, end=None):
    q = db.session.query(func.coalesce(func.sum(Claim.amount_paid), 0)).filter(Claim.status == Claim.PAID)
    if start:
        q = q.filter(Claim.paid_on >= start)
    if end:
        q = q.filter(Claim.paid_on < end)
    return D(q.scalar())


def expenses_total(start=None, end=None):
    q = db.session.query(func.coalesce(func.sum(Expense.amount), 0))
    if start:
        q = q.filter(Expense.spent_on >= start)
    if end:
        q = q.filter(Expense.spent_on < end)
    return D(q.scalar())


def balance_at(end=None):
    """Fund balance from verified income minus claims paid and expenses, before `end` (exclusive)."""
    return opening_balance() + income(end=end) - claims_paid(end=end) - expenses_total(end=end)


def fund_summary():
    pending = income(status=Remittance.PENDING)
    awaiting = D(
        db.session.query(func.coalesce(func.sum(Claim.amount_approved), 0))
        .filter(Claim.status == Claim.AWAITING_PAYMENT).scalar()
    )
    return {
        "opening": opening_balance(),
        "income": income(),
        "pending": pending,
        "claims_paid": claims_paid(),
        "expenses": expenses_total(),
        "balance": balance_at(),
        "awaiting_claims": awaiting,
    }


# ---------------------------------------------------------------------------
# Center compliance
# ---------------------------------------------------------------------------
def center_period_status(period, centers=None):
    """For each center: expected vs paid for a given month and a status flag."""
    centers = centers or Center.query.filter_by(active=True).order_by(Center.code).all()
    due = monthly_due()
    rows = []
    for c in centers:
        rems = c.remittances.filter(Remittance.period == period).all()
        live = [r for r in rems if r.status != Remittance.REJECTED]
        paid = sum((D(r.amount) for r in live), Decimal("0"))
        verified = sum((D(r.amount) for r in live if r.status == Remittance.VERIFIED), Decimal("0"))
        staff = c.active_staff_count
        expected = due * staff
        if not live:
            status = "rejected" if rems else "missing"
        elif any(r.status == Remittance.PENDING for r in live):
            status = "pending"
        else:
            status = "verified"
        if live and paid < expected:
            status = "partial" if status == "verified" else status
        rows.append({
            "center": c, "staff": staff, "expected": expected, "paid": paid,
            "verified": verified, "variance": paid - expected, "status": status,
            "remittances": rems,
        })
    return rows


def compliance_matrix(year):
    centers = Center.query.filter_by(active=True).order_by(Center.code).all()
    periods = periods_of_year(year)
    lookup = {}
    for r in Remittance.query.filter(Remittance.period.in_(periods)).all():
        key = (r.center_id, r.period)
        cur = lookup.get(key)
        rank = {Remittance.VERIFIED: 3, Remittance.PENDING: 2, Remittance.REJECTED: 1}
        if cur is None or rank[r.status] > rank[cur]:
            lookup[key] = r.status
    today_period = date.today().strftime("%Y-%m")
    matrix = []
    for c in centers:
        cells = []
        for p in periods:
            st = lookup.get((c.id, p))
            if st is None:
                st = "future" if p > today_period else "missing"
            cells.append(st)
        score = sum(1 for s in cells if s == "verified")
        due_months = sum(1 for p in periods if p <= today_period)
        matrix.append({"center": c, "cells": cells, "score": score, "due_months": due_months})
    return periods, matrix


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------
def month_report(period):
    start, end = period_bounds(period)
    opening = balance_at(start)
    inc = income(start, end)
    paid_claims = claims_paid(start, end)
    exp = expenses_total(start, end)
    centers = center_period_status(period)

    claims_by_type = OrderedDict()
    for c in Claim.query.filter(Claim.status == Claim.PAID, Claim.paid_on >= start, Claim.paid_on < end):
        row = claims_by_type.setdefault(c.claim_type, {"count": 0, "amount": Decimal("0")})
        row["count"] += 1
        row["amount"] += D(c.amount_paid)

    exp_by_cat = OrderedDict()
    for e in Expense.query.filter(Expense.spent_on >= start, Expense.spent_on < end).order_by(Expense.spent_on):
        row = exp_by_cat.setdefault(e.category, {"count": 0, "amount": Decimal("0")})
        row["count"] += 1
        row["amount"] += D(e.amount)

    expected = sum((r["expected"] for r in centers), Decimal("0"))
    contributed = sum((r["paid"] for r in centers), Decimal("0"))
    paid_centers = sum(1 for r in centers if r["status"] in ("verified", "pending", "partial"))
    return {
        "period": period,
        "opening": opening,
        "income": inc,
        "claims_paid": paid_claims,
        "expenses": exp,
        "closing": opening + inc - paid_claims - exp,
        "centers": centers,
        "expected": expected,
        "contributed_for_period": contributed,
        "collection_rate": (contributed / expected * 100) if expected else Decimal("0"),
        "paid_centers": paid_centers,
        "total_centers": len(centers),
        "claims_by_type": claims_by_type,
        "expenses_by_category": exp_by_cat,
        "new_claims": Claim.query.filter(Claim.created_at >= start, Claim.created_at < end).count(),
        "active_members": User.query.filter_by(active=True).count(),
    }


def year_trend(year):
    rows = []
    for p in periods_of_year(year):
        start, end = period_bounds(p)
        rows.append({
            "period": p,
            "income": income(start, end),
            "claims": claims_paid(start, end),
            "expenses": expenses_total(start, end),
        })
    return rows


def member_statement(user, year=None):
    q = (Contribution.query.join(Remittance)
         .filter(Contribution.member_id == user.id)
         .order_by(Contribution.period.desc()))
    if year:
        q = q.filter(Contribution.period.like(f"{year}-%"))
    return q.all()
