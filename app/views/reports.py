import csv
import io
from datetime import date
from decimal import Decimal

from flask import Blueprint, Response, render_template, request
from flask_login import login_required

from ..finance import balance_at, center_period_status, compliance_matrix, month_report, period_bounds, year_trend
from ..utils import current_period, parse_period, period_label, shift_period

bp = Blueprint("reports", __name__, url_prefix="/reports")


@bp.route("/")
@login_required
def monthly():
    period = request.args.get("period") or shift_period(current_period(), -1)
    try:
        parse_period(period)
    except ValueError:
        period = shift_period(current_period(), -1)
    report = month_report(period)
    return render_template("reports/monthly.html", r=report, prev=shift_period(period, -1),
                           next=shift_period(period, 1), printable=request.args.get("print") == "1")


@bp.route("/annual")
@login_required
def annual():
    year = request.args.get("year", date.today().year, type=int)
    trend = year_trend(year)
    start, end = date(year, 1, 1), date(year + 1, 1, 1)
    opening = balance_at(start)
    totals = {
        "income": sum((t["income"] for t in trend), Decimal("0")),
        "claims": sum((t["claims"] for t in trend), Decimal("0")),
        "expenses": sum((t["expenses"] for t in trend), Decimal("0")),
    }
    closing = opening + totals["income"] - totals["claims"] - totals["expenses"]
    periods, matrix = compliance_matrix(year)
    ranking = sorted(matrix, key=lambda r: (-r["score"], r["center"].code))
    return render_template("reports/annual.html", year=year, trend=trend, totals=totals, opening=opening,
                           closing=closing, periods=periods, ranking=ranking,
                           printable=request.args.get("print") == "1")


@bp.route("/monthly.csv")
@login_required
def monthly_csv():
    period = request.args.get("period") or shift_period(current_period(), -1)
    parse_period(period)
    r = month_report(period)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([f"Welfare report – {period_label(period)}"])
    w.writerow([])
    for label, key in [("Opening balance", "opening"), ("Verified income", "income"),
                       ("Claims paid", "claims_paid"), ("Expenses", "expenses"), ("Closing balance", "closing")]:
        w.writerow([label, f"{r[key]:.2f}"])
    w.writerow([])
    w.writerow(["Center code", "Center", "Active staff", "Expected", "Paid", "Variance", "Status"])
    for row in r["centers"]:
        w.writerow([row["center"].code, row["center"].name, row["staff"], f"{row['expected']:.2f}",
                    f"{row['paid']:.2f}", f"{row['variance']:.2f}", row["status"]])
    w.writerow([])
    w.writerow(["Claims paid by type (beneficiaries confidential)", "Count", "Amount"])
    for k, v in r["claims_by_type"].items():
        w.writerow([k, v["count"], f"{v['amount']:.2f}"])
    w.writerow([])
    w.writerow(["Expenses by category", "Count", "Amount"])
    for k, v in r["expenses_by_category"].items():
        w.writerow([k, v["count"], f"{v['amount']:.2f}"])
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename=welfare-report-{period}.csv"})
