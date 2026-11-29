from flask import Blueprint, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required

from .. import db
from ..models import Announcement
from ..utils import audit, roles_required

bp = Blueprint("notices", __name__, url_prefix="/notices")


@bp.route("/")
@login_required
def index():
    items = Announcement.query.order_by(Announcement.pinned.desc(), Announcement.created_at.desc()).all()
    return render_template("notices/index.html", items=items)


@bp.route("/new", methods=["POST"])
@roles_required("welfare_officer", "admin")
def new():
    title = request.form.get("title", "").strip()
    body = request.form.get("body", "").strip()
    if not title or not body:
        flash("A notice needs a title and a message.", "danger")
    else:
        db.session.add(Announcement(title=title[:200], body=body, pinned=bool(request.form.get("pinned")),
                                    created_by=current_user))
        audit("notice.create", f"Notice posted: {title[:150]}")
        db.session.commit()
        flash("Notice posted.", "success")
    return redirect(url_for("notices.index"))


@bp.route("/<int:nid>/delete", methods=["POST"])
@roles_required("welfare_officer", "admin")
def delete(nid):
    n = db.get_or_404(Announcement, nid)
    db.session.delete(n)
    audit("notice.delete", f"Notice removed: {n.title[:150]}")
    db.session.commit()
    return redirect(url_for("notices.index"))
