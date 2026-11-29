import os
import uuid
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from functools import wraps

from flask import abort, current_app, flash, redirect, request, url_for
from flask_login import current_user, login_required
from markupsafe import Markup, escape
from werkzeug.utils import secure_filename

from . import db
from .models import AuditLog, Setting

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]


# ---------------------------------------------------------------------------
# Access control
# ---------------------------------------------------------------------------
def roles_required(*roles):
    """Allow only users whose role is in `roles`."""

    def decorator(fn):
        @wraps(fn)
        @login_required
        def wrapper(*args, **kwargs):
            if current_user.role not in roles:
                abort(403)
            return fn(*args, **kwargs)

        return wrapper

    return decorator


def audit(action, summary):
    db.session.add(AuditLog(
        user_id=current_user.id if current_user.is_authenticated else None,
        action=action,
        summary=summary[:300],
    ))


# ---------------------------------------------------------------------------
# Parsing helpers
# ---------------------------------------------------------------------------
def parse_money(value, field="Amount", allow_zero=False):
    try:
        amount = Decimal(str(value).replace(",", "").strip()).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise ValueError(f"{field} must be a number.")
    if amount < 0 or (amount == 0 and not allow_zero):
        raise ValueError(f"{field} must be greater than zero.")
    return amount


def parse_date(value, field="Date"):
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except (TypeError, ValueError):
        raise ValueError(f"{field} is not a valid date.")


def parse_period(value):
    try:
        datetime.strptime(value, "%Y-%m")
    except (TypeError, ValueError):
        raise ValueError("Please choose a valid month.")
    return value


def current_period():
    return date.today().strftime("%Y-%m")


def period_label(period):
    try:
        y, m = period.split("-")
        return f"{MONTHS[int(m) - 1]} {y}"
    except Exception:
        return period or ""


def periods_of_year(year):
    return [f"{year}-{m:02d}" for m in range(1, 13)]


def shift_period(period, months):
    y, m = map(int, period.split("-"))
    idx = y * 12 + (m - 1) + months
    return f"{idx // 12}-{idx % 12 + 1:02d}"


# ---------------------------------------------------------------------------
# File uploads (proof of payment / receipts)
# ---------------------------------------------------------------------------
def save_upload(file_storage, prefix):
    """Save an uploaded file with a random name. Returns (stored_name, original_name) or (None, None)."""
    if not file_storage or not file_storage.filename:
        return None, None
    original = secure_filename(file_storage.filename) or "file"
    ext = original.rsplit(".", 1)[-1].lower() if "." in original else ""
    if ext not in current_app.config["ALLOWED_EXTENSIONS"]:
        raise ValueError("Proof must be a PDF or image (PDF, PNG, JPG, WEBP).")
    stored = f"{prefix}_{uuid.uuid4().hex}.{ext}"
    path = os.path.join(current_app.config["UPLOAD_FOLDER"], stored)
    if ext in ("png", "jpg", "jpeg", "webp") and _shrink_image(file_storage, path):
        return stored, original
    file_storage.stream.seek(0)
    file_storage.save(path)
    return stored, original


def _shrink_image(file_storage, path, max_side=1600):
    """Resize big phone photos so proofs stay small (keeps free hosting storage low)."""
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return False
    try:
        img = ImageOps.exif_transpose(Image.open(file_storage.stream))
        img.thumbnail((max_side, max_side))
        fmt = {"png": "PNG", "webp": "WEBP"}.get(path.rsplit(".", 1)[-1], "JPEG")
        if fmt == "JPEG" and img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        img.save(path, fmt, quality=80, optimize=True)
        return True
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Template helpers
# ---------------------------------------------------------------------------
def money(value):
    currency = Setting.get("currency")
    try:
        v = Decimal(value or 0)
    except Exception:
        v = Decimal(0)
    sign = "-" if v < 0 else ""
    return f"{sign}{currency} {abs(v):,.2f}"


def nl2br(text):
    return Markup("<br>".join(escape(text or "").split("\n")))


def register_template_helpers(app):
    from .models import ROLES

    app.jinja_env.filters["money"] = money
    app.jinja_env.filters["period"] = period_label
    app.jinja_env.filters["nl2br"] = nl2br

    @app.template_filter("dt")
    def fmt_dt(value, fmt="%d %b %Y"):
        return value.strftime(fmt) if value else ""

    @app.context_processor
    def inject_globals():
        return {
            "org_name": Setting.get("org_name"),
            "currency": Setting.get("currency"),
            "ROLES": ROLES,
            "today": date.today(),
        }

    @app.errorhandler(403)
    def forbidden(_e):
        from flask import render_template
        return render_template("error.html", code=403,
                               message="You do not have permission to view this page."), 403

    @app.errorhandler(404)
    def not_found(_e):
        from flask import render_template
        return render_template("error.html", code=404, message="Page not found."), 404

    @app.errorhandler(413)
    def too_large(_e):
        flash("That file is too large. Maximum upload size is 8 MB.", "danger")
        return redirect(request.referrer or url_for("main.dashboard"))

    @app.before_request
    def force_password_change():
        if (current_user.is_authenticated and current_user.must_change_password
                and request.endpoint not in ("auth.change_password", "auth.logout", "static")):
            return redirect(url_for("auth.change_password"))
