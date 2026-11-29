import re

from flask import Blueprint, flash, redirect, render_template, request, url_for
from flask_login import login_required
from markupsafe import Markup, escape

from .. import db
from ..models import ConstitutionArticle
from ..utils import audit, roles_required

bp = Blueprint("constitution", __name__, url_prefix="/constitution")


def render_body(text):
    """Very small formatter: blank line = new paragraph, '- ' = bullet, '1.1 ' = numbered clause."""
    html, bullets = [], []

    def flush():
        if bullets:
            html.append("<ul>" + "".join(f"<li>{b}</li>" for b in bullets) + "</ul>")
            bullets.clear()

    for line in (text or "").splitlines():
        s = line.strip()
        if not s:
            flush()
            continue
        if s.startswith(("- ", "* ")):
            bullets.append(escape(s[2:]))
            continue
        flush()
        m = re.match(r"^(\d+(\.\d+)*)\s+(.*)$", s)
        if m:
            html.append(f'<p class="clause"><span class="clause-no">{escape(m.group(1))}</span> {escape(m.group(3))}</p>')
        else:
            html.append(f"<p>{escape(s)}</p>")
    flush()
    return Markup("".join(html))


@bp.app_template_filter("constitution")
def constitution_filter(text):
    return render_body(text)


@bp.route("/")
@login_required
def view():
    articles = ConstitutionArticle.query.order_by(ConstitutionArticle.position).all()
    last = max((a.updated_at for a in articles if a.updated_at), default=None)
    q = request.args.get("q", "").strip()
    return render_template("constitution/view.html", articles=articles, last_updated=last, q=q)


@bp.route("/edit", methods=["GET", "POST"])
@roles_required("admin")
def edit():
    if request.method == "POST":
        ids = request.form.getlist("id")
        for i, aid in enumerate(ids):
            number = request.form.getlist("number")[i].strip()
            title = request.form.getlist("title")[i].strip()
            body = request.form.getlist("body")[i]
            delete = aid in request.form.getlist("delete")
            if aid == "new":
                if title:
                    db.session.add(ConstitutionArticle(position=i, number=number or f"Article {i}",
                                                       title=title, body=body))
                continue
            art = db.session.get(ConstitutionArticle, int(aid))
            if not art:
                continue
            if delete:
                db.session.delete(art)
                continue
            if (art.number, art.title, art.body, art.position) != (number, title, body, i):
                art.number, art.title, art.body, art.position = number, title, body, i
        audit("constitution.edit", "Constitution updated")
        db.session.commit()
        flash("Constitution saved.", "success")
        return redirect(url_for("constitution.view"))
    articles = ConstitutionArticle.query.order_by(ConstitutionArticle.position).all()
    return render_template("constitution/edit.html", articles=articles)
