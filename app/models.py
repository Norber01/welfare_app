from datetime import datetime, date

from flask_login import UserMixin
from werkzeug.security import generate_password_hash, check_password_hash

from . import db

# ---------------------------------------------------------------------------
# Roles
# ---------------------------------------------------------------------------
ROLE_MEMBER = "member"
ROLE_ACCOUNTANT = "accountant"
ROLE_OFFICER = "welfare_officer"
ROLE_ADMIN = "admin"

ROLES = {
    ROLE_MEMBER: "Staff Member",
    ROLE_ACCOUNTANT: "Center Accountant",
    ROLE_OFFICER: "Welfare Official",
    ROLE_ADMIN: "System Administrator",
}

CLAIM_TYPES = [
    "Bereavement (spouse / child)",
    "Bereavement (parent)",
    "Bereavement (member)",
    "Wedding",
    "Childbirth",
    "Hospitalisation / illness",
    "Retirement / exit benefit",
    "Disaster / emergency",
    "Other",
]

EXPENSE_CATEGORIES = [
    "Wedding support (TnT)",
    "Funeral support (TnT)",
    "Hospital visit",
    "Transport",
    "Bank charges",
    "Stationery & printing",
    "Meetings & refreshments",
    "Other",
]

PAYMENT_METHODS = ["Mobile Money", "Bank Transfer", "Bank Deposit", "Cash", "Cheque"]


class Setting(db.Model):
    key = db.Column(db.String(64), primary_key=True)
    value = db.Column(db.Text, nullable=False, default="")

    DEFAULTS = {
        "org_name": "Staff Welfare Association",
        "currency": "GH₵",
        "monthly_due": "50",
        "opening_balance": "0",
        "financial_year_start": "1",
    }

    @classmethod
    def get(cls, key, default=None):
        row = db.session.get(cls, key)
        if row is None:
            return cls.DEFAULTS.get(key, default)
        return row.value

    @classmethod
    def set(cls, key, value):
        row = db.session.get(cls, key)
        if row is None:
            row = cls(key=key, value=str(value))
            db.session.add(row)
        else:
            row.value = str(value)


class Center(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    code = db.Column(db.String(20), unique=True, nullable=False, index=True)
    name = db.Column(db.String(120), nullable=False)
    location = db.Column(db.String(120), default="")
    active = db.Column(db.Boolean, default=True)

    staff = db.relationship("User", back_populates="center", lazy="dynamic")
    remittances = db.relationship("Remittance", back_populates="center", lazy="dynamic")

    @property
    def active_staff_count(self):
        return self.staff.filter_by(active=True).count()

    def __repr__(self):
        return f"<Center {self.code}>"


class User(UserMixin, db.Model):
    id = db.Column(db.Integer, primary_key=True)
    staff_id = db.Column(db.String(40), nullable=False)
    full_name = db.Column(db.String(120), nullable=False)
    phone = db.Column(db.String(40), default="")
    center_id = db.Column(db.Integer, db.ForeignKey("center.id"), nullable=False)
    role = db.Column(db.String(30), nullable=False, default=ROLE_MEMBER)
    password_hash = db.Column(db.String(255), nullable=False)
    active = db.Column(db.Boolean, default=True)
    must_change_password = db.Column(db.Boolean, default=True)
    joined_on = db.Column(db.Date, default=date.today)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    last_login = db.Column(db.DateTime)

    center = db.relationship("Center", back_populates="staff")
    contributions = db.relationship("Contribution", back_populates="member", lazy="dynamic")

    __table_args__ = (db.UniqueConstraint("center_id", "staff_id", name="uq_center_staff"),)

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)

    @property
    def is_active(self):
        return bool(self.active)

    @property
    def role_label(self):
        return ROLES.get(self.role, self.role)

    # permission helpers -----------------------------------------------------
    @property
    def is_admin(self):
        return self.role == ROLE_ADMIN

    @property
    def is_officer(self):
        """Welfare officials (and the system admin) can see confidential claim details."""
        return self.role in (ROLE_OFFICER, ROLE_ADMIN)

    @property
    def is_accountant(self):
        return self.role == ROLE_ACCOUNTANT

    def can_record_remittance(self, center_id=None):
        if not self.is_accountant:
            return False
        return center_id is None or center_id == self.center_id

    @property
    def total_contributed(self):
        return (
            db.session.query(db.func.coalesce(db.func.sum(Contribution.amount), 0))
            .join(Remittance)
            .filter(Contribution.member_id == self.id, Remittance.status != Remittance.REJECTED)
            .scalar()
        )


class Remittance(db.Model):
    """A monthly welfare payment made by a center, recorded by its accountant."""

    PENDING = "pending"
    VERIFIED = "verified"
    REJECTED = "rejected"

    id = db.Column(db.Integer, primary_key=True)
    center_id = db.Column(db.Integer, db.ForeignKey("center.id"), nullable=False, index=True)
    period = db.Column(db.String(7), nullable=False, index=True)  # YYYY-MM
    amount = db.Column(db.Numeric(12, 2), nullable=False)
    payment_date = db.Column(db.Date, nullable=False)
    payment_method = db.Column(db.String(40), nullable=False)
    reference = db.Column(db.String(120), default="")
    proof_file = db.Column(db.String(255))
    proof_original_name = db.Column(db.String(255))
    notes = db.Column(db.Text, default="")
    status = db.Column(db.String(20), default=PENDING, nullable=False)
    recorded_by_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    reviewed_by_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    reviewed_at = db.Column(db.DateTime)
    review_note = db.Column(db.Text, default="")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    center = db.relationship("Center", back_populates="remittances")
    recorded_by = db.relationship("User", foreign_keys=[recorded_by_id])
    reviewed_by = db.relationship("User", foreign_keys=[reviewed_by_id])
    lines = db.relationship(
        "Contribution", back_populates="remittance", cascade="all, delete-orphan", lazy="dynamic"
    )


class Contribution(db.Model):
    """One staff member's share of a center remittance."""

    id = db.Column(db.Integer, primary_key=True)
    remittance_id = db.Column(db.Integer, db.ForeignKey("remittance.id"), nullable=False, index=True)
    member_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=False, index=True)
    period = db.Column(db.String(7), nullable=False, index=True)
    amount = db.Column(db.Numeric(12, 2), nullable=False)

    remittance = db.relationship("Remittance", back_populates="lines")
    member = db.relationship("User", back_populates="contributions")


class Claim(db.Model):
    """A welfare benefit. Beneficiary details are confidential to welfare officials."""

    AWAITING_PAYMENT = "awaiting_payment"
    PAID = "paid"
    CANCELLED = "cancelled"

    STATUS_LABELS = {
        AWAITING_PAYMENT: "Awaiting payment",
        PAID: "Paid",
        CANCELLED: "Cancelled",
    }

    id = db.Column(db.Integer, primary_key=True)
    ref = db.Column(db.String(30), unique=True, nullable=False)
    claim_type = db.Column(db.String(80), nullable=False)
    member_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=False)
    beneficiary_note = db.Column(db.String(200), default="")  # e.g. "late father"
    event_date = db.Column(db.Date)
    amount_approved = db.Column(db.Numeric(12, 2), nullable=False)
    officer_notes = db.Column(db.Text, default="")
    status = db.Column(db.String(30), default=AWAITING_PAYMENT, nullable=False)
    created_by_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    # payment (recorded by an accountant)
    amount_paid = db.Column(db.Numeric(12, 2))
    paid_on = db.Column(db.Date)
    payment_method = db.Column(db.String(40))
    payment_reference = db.Column(db.String(120))
    payment_proof_file = db.Column(db.String(255))
    payment_proof_original_name = db.Column(db.String(255))
    paid_by_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    paid_recorded_at = db.Column(db.DateTime)

    member = db.relationship("User", foreign_keys=[member_id])
    created_by = db.relationship("User", foreign_keys=[created_by_id])
    paid_by = db.relationship("User", foreign_keys=[paid_by_id])

    @property
    def status_label(self):
        return self.STATUS_LABELS.get(self.status, self.status)


class Expense(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    category = db.Column(db.String(80), nullable=False)
    description = db.Column(db.String(255), nullable=False)
    amount = db.Column(db.Numeric(12, 2), nullable=False)
    spent_on = db.Column(db.Date, nullable=False)
    receipt_file = db.Column(db.String(255))
    receipt_original_name = db.Column(db.String(255))
    recorded_by_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    recorded_by = db.relationship("User")


class ConstitutionArticle(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    position = db.Column(db.Integer, nullable=False, default=0)
    number = db.Column(db.String(20), nullable=False)
    title = db.Column(db.String(200), nullable=False)
    body = db.Column(db.Text, nullable=False, default="")
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Announcement(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(200), nullable=False)
    body = db.Column(db.Text, nullable=False)
    pinned = db.Column(db.Boolean, default=False)
    created_by_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    created_by = db.relationship("User")


class AuditLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"))
    action = db.Column(db.String(60), nullable=False)
    summary = db.Column(db.String(300), nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow, index=True)

    user = db.relationship("User")
