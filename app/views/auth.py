from datetime import datetime

from flask import Blueprint, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required, login_user, logout_user

from .. import db
from ..models import Center, User
from ..utils import audit

bp = Blueprint("auth", __name__)


@bp.route("/login", methods=["GET", "POST"])
def login():
    if current_user.is_authenticated:
        return redirect(url_for("main.dashboard"))
    centers = Center.query.filter_by(active=True).order_by(Center.code).all()
    if request.method == "POST":
        code = request.form.get("center_code", "").strip().upper()
        staff_id = request.form.get("staff_id", "").strip().upper()
        password = request.form.get("password", "")
        center = Center.query.filter(db.func.upper(Center.code) == code).first()
        user = None
        if center:
            user = User.query.filter(User.center_id == center.id,
                                     db.func.upper(User.staff_id) == staff_id).first()
        if not user or not user.check_password(password):
            flash("Center ID, Staff ID or password is incorrect.", "danger")
        elif not user.active:
            flash("Your account has been deactivated. Please contact a welfare official.", "danger")
        else:
            login_user(user, remember=bool(request.form.get("remember")))
            user.last_login = datetime.utcnow()
            audit("login", f"{user.full_name} logged in")
            db.session.commit()
            nxt = request.args.get("next")
            if nxt and nxt.startswith("/") and not nxt.startswith("//"):
                return redirect(nxt)
            return redirect(url_for("main.dashboard"))
    return render_template("auth/login.html", centers=centers)


@bp.route("/logout")
@login_required
def logout():
    logout_user()
    flash("You have been logged out.", "info")
    return redirect(url_for("auth.login"))


@bp.route("/change-password", methods=["GET", "POST"])
@login_required
def change_password():
    if request.method == "POST":
        current = request.form.get("current_password", "")
        new = request.form.get("new_password", "")
        confirm = request.form.get("confirm_password", "")
        if not current_user.check_password(current):
            flash("Your current password is incorrect.", "danger")
        elif len(new) < 8:
            flash("New password must be at least 8 characters.", "danger")
        elif new != confirm:
            flash("The new passwords do not match.", "danger")
        elif new == current:
            flash("Choose a password different from the current one.", "danger")
        else:
            current_user.set_password(new)
            current_user.must_change_password = False
            audit("password", f"{current_user.full_name} changed their password")
            db.session.commit()
            flash("Password updated.", "success")
            return redirect(url_for("main.dashboard"))
    return render_template("auth/change_password.html")
