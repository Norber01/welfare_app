import os

from flask import Flask
from flask_login import LoginManager
from flask_sqlalchemy import SQLAlchemy
from flask_wtf.csrf import CSRFProtect

db = SQLAlchemy()
login_manager = LoginManager()
login_manager.login_view = "auth.login"
login_manager.login_message = "Please log in with your Center ID and Staff ID."
login_manager.login_message_category = "info"
csrf = CSRFProtect()


def create_app(config_object="config.Config", **overrides):
    app = Flask(__name__, instance_relative_config=True)
    app.config.from_object(config_object)
    app.config.update(overrides)

    os.makedirs(app.instance_path, exist_ok=True)
    if not os.environ.get("SECRET_KEY") and "SECRET_KEY" not in overrides:
        # No key supplied: create a random one once and keep it in the instance folder.
        key_file = os.path.join(app.instance_path, "secret_key")
        if not os.path.exists(key_file):
            import secrets
            with open(key_file, "w") as fh:
                fh.write(secrets.token_hex(32))
        with open(key_file) as fh:
            app.config["SECRET_KEY"] = fh.read().strip()
    os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)

    db.init_app(app)
    login_manager.init_app(app)
    csrf.init_app(app)

    from .models import User

    @login_manager.user_loader
    def load_user(user_id):
        return db.session.get(User, int(user_id))

    from . import utils
    utils.register_template_helpers(app)

    from .views import auth, main, contributions, claims, expenses, reports, constitution, admin, notices

    for bp in (
        auth.bp, main.bp, contributions.bp, claims.bp, expenses.bp,
        reports.bp, constitution.bp, admin.bp, notices.bp,
    ):
        app.register_blueprint(bp)

    from . import seed
    seed.register_cli(app)

    with app.app_context():
        db.create_all()
        seed.ensure_defaults()

    return app
