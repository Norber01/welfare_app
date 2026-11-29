import csv
import io
import secrets

from flask import Blueprint, abort, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required

from .. import db
from ..models import ROLE_ADMIN, ROLE_MEMBER, ROLES, Center, Setting, User
from ..utils import audit, parse_money, roles_required

bp = Blueprint("admin", __name__, url_prefix="/admin")


def _temp_password():
    return "Wf-" + secrets.token_hex(3)


def _can_manage_staff(center_id=None):
    if current_user.is_admin:
        return True
    return current_user.is_accountant and (center_id is None or center_id == current_user.center_id)


# ---------------------------------------------------------------------------
# Staff
# ---------------------------------------------------------------------------
@bp.route("/staff")
@roles_required("admin", "welfare_officer", "accountant")
def staff():
    q = User.query.join(Center)
    center_id = request.args.get("center", type=int)
    if current_user.is_accountant:
        center_id = current_user.center_id
    if center_id:
        q = q.filter(User.center_id == center_id)
    search = request.args.get("q", "").strip()
    if search:
        like = f"%{search}%"
        q = q.filter(db.or_(User.full_name.ilike(like), User.staff_id.ilike(like)))
    users = q.order_by(Center.code, User.full_name).all()
    return render_template("admin/staff.html", users=users, centers=Center.query.order_by(Center.code).all(),
                           center_id=center_id, search=search)


@bp.route("/staff/new", methods=["GET", "POST"])
@bp.route("/staff/<int:uid>/edit", methods=["GET", "POST"])
@roles_required("admin", "accountant")
def edit_staff(uid=None):
    user = db.get_or_404(User, uid) if uid else None
    if user and not _can_manage_staff(user.center_id):
        abort(403)
    centers = Center.query.order_by(Center.code).all()
    if request.method == "POST":
        f = request.form
        center_id = f.get("center_id", type=int) if current_user.is_admin else current_user.center_id
        role = f.get("role") if current_user.is_admin else (user.role if user else ROLE_MEMBER)
        staff_id = f.get("staff_id", "").strip().upper()
        full_name = f.get("full_name", "").strip()
        error = None
        if not staff_id or not full_name:
            error = "Staff ID and full name are required."
        elif role not in ROLES:
            error = "Invalid role."
        elif not db.session.get(Center, center_id):
            error = "Choose a center."
        else:
            dup = User.query.filter_by(center_id=center_id, staff_id=staff_id).first()
            if dup and (not user or dup.id != user.id):
                error = "That Staff ID already exists at this center."
        if user and user.id == current_user.id and role != ROLE_ADMIN and current_user.is_admin:
            error = "You cannot remove your own administrator role."
        if error:
            flash(error, "danger")
            return render_template("admin/edit_staff.html", user=user, centers=centers, form=f)
        temp = None
        if not user:
            user = User(must_change_password=True)
            temp = _temp_password()
            user.set_password(temp)
            db.session.add(user)
        user.staff_id, user.full_name, user.center_id, user.role = staff_id, full_name, center_id, role
        user.phone = f.get("phone", "").strip()
        if current_user.is_admin or user.id != current_user.id:
            user.active = bool(f.get("active"))
        audit("staff.save", f"Staff {staff_id} ({full_name}) saved as {ROLES[role]}")
        db.session.commit()
        if temp:
            flash(f"Account created. Login: Center {user.center.code} / Staff ID {staff_id} / "
                  f"temporary password {temp} (they must change it on first login).", "success")
        else:
            flash("Staff details saved.", "success")
        return redirect(url_for("admin.staff"))
    form = {}
    if user:
        form = {"staff_id": user.staff_id, "full_name": user.full_name, "phone": user.phone,
                "center_id": user.center_id, "role": user.role, "active": user.active}
    else:
        form = {"center_id": current_user.center_id, "role": ROLE_MEMBER, "active": True}
    return render_template("admin/edit_staff.html", user=user, centers=centers, form=form)


@bp.route("/staff/<int:uid>/reset-password", methods=["POST"])
@roles_required("admin", "accountant")
def reset_password(uid):
    user = db.get_or_404(User, uid)
    if not _can_manage_staff(user.center_id) or (user.is_admin and not current_user.is_admin):
        abort(403)
    temp = _temp_password()
    user.set_password(temp)
    user.must_change_password = True
    audit("staff.reset_password", f"Password reset for {user.staff_id} ({user.full_name})")
    db.session.commit()
    flash(f"Temporary password for {user.full_name}: {temp}", "success")
    return redirect(url_for("admin.staff"))


@bp.route("/staff/import", methods=["GET", "POST"])
@roles_required("admin")
def import_staff():
    """Bulk add staff from CSV: center_code, staff_id, full_name, phone, role (optional)."""
    created = []
    if request.method == "POST":
        file = request.files.get("csv")
        if not file or not file.filename:
            flash("Choose a CSV file.", "danger")
            return redirect(request.url)
        text = file.read().decode("utf-8-sig", errors="replace")
        reader = csv.DictReader(io.StringIO(text))
        centers = {c.code.upper(): c for c in Center.query}
        skipped = 0
        for row in reader:
            row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
            center = centers.get(row.get("center_code", "").upper())
            sid = row.get("staff_id", "").upper()
            name = row.get("full_name", "")
            role = row.get("role") or ROLE_MEMBER
            if not center or not sid or not name or role not in ROLES:
                skipped += 1
                continue
            if User.query.filter_by(center_id=center.id, staff_id=sid).first():
                skipped += 1
                continue
            temp = _temp_password()
            u = User(staff_id=sid, full_name=name, phone=row.get("phone", ""), center=center, role=role)
            u.set_password(temp)
            db.session.add(u)
            created.append((center.code, sid, name, temp))
        audit("staff.import", f"Imported {len(created)} staff ({skipped} skipped)")
        db.session.commit()
        flash(f"Imported {len(created)} staff. {skipped} row(s) skipped.", "success")
    return render_template("admin/import_staff.html", created=created)


# ---------------------------------------------------------------------------
# Centers
# ---------------------------------------------------------------------------
@bp.route("/centers", methods=["GET", "POST"])
@roles_required("admin")
def centers():
    if request.method == "POST":
        cid = request.form.get("id", type=int)
        code = request.form.get("code", "").strip().upper()
        name = request.form.get("name", "").strip()
        if not code or not name:
            flash("Center ID and name are required.", "danger")
            return redirect(url_for("admin.centers"))
        dup = Center.query.filter_by(code=code).first()
        center = db.session.get(Center, cid) if cid else None
        if dup and (not center or dup.id != center.id):
            flash("That Center ID is already used.", "danger")
            return redirect(url_for("admin.centers"))
        if not center:
            center = Center()
            db.session.add(center)
        center.code, center.name = code, name
        center.location = request.form.get("location", "").strip()
        center.active = bool(request.form.get("active"))
        audit("center.save", f"Center {code} – {name} saved")
        db.session.commit()
        flash("Center saved.", "success")
        return redirect(url_for("admin.centers"))
    return render_template("admin/centers.html", centers=Center.query.order_by(Center.code).all())


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
@bp.route("/settings", methods=["GET", "POST"])
@roles_required("admin")
def settings():
    if request.method == "POST":
        try:
            due = parse_money(request.form.get("monthly_due"), "Monthly contribution")
            opening = parse_money(request.form.get("opening_balance") or "0", "Opening balance", allow_zero=True)
        except ValueError as exc:
            flash(str(exc), "danger")
            return redirect(url_for("admin.settings"))
        Setting.set("org_name", request.form.get("org_name", "").strip() or Setting.DEFAULTS["org_name"])
        Setting.set("currency", request.form.get("currency", "").strip() or Setting.DEFAULTS["currency"])
        Setting.set("monthly_due", due)
        Setting.set("opening_balance", opening)
        audit("settings.save", f"Settings updated (monthly due {due}, opening balance {opening})")
        db.session.commit()
        flash("Settings saved.", "success")
        return redirect(url_for("admin.settings"))
    keys = ["org_name", "currency", "monthly_due", "opening_balance"]
    return render_template("admin/settings.html", s={k: Setting.get(k) for k in keys})
