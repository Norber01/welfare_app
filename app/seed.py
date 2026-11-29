"""Initial data, CLI commands and demo data."""
import random
from datetime import date, datetime, timedelta

import click

from . import db
from .models import (
    ROLE_ACCOUNTANT, ROLE_ADMIN, ROLE_MEMBER, ROLE_OFFICER,
    Announcement, Center, Claim, ConstitutionArticle, Contribution, Expense,
    Remittance, Setting, User,
)

DEFAULT_ADMIN_CENTER = "C01"
DEFAULT_ADMIN_STAFF_ID = "ADMIN"
DEFAULT_ADMIN_PASSWORD = "ChangeMe123"

CONSTITUTION_TEMPLATE = [
    ("Preamble", "Preamble",
     "We, the staff of the organisation across all our centers, desiring to support one another in times of joy "
     "and sorrow, to promote unity and to provide financial relief to members, do hereby establish this Welfare "
     "Association and adopt this Constitution.\n\n"
     "NOTE: This is a starting template. The administrator should replace each article with the wording of the "
     "Association's approved constitution (Constitution > Edit)."),
    ("Article 1", "Name and Office",
     "1.1 The Association shall be known as the Staff Welfare Association (hereinafter \"the Association\").\n"
     "1.2 The Association shall operate across all fourteen (14) centers of the organisation."),
    ("Article 2", "Aims and Objectives",
     "The objectives of the Association are to:\n"
     "- Provide financial support to members during bereavement, illness, childbirth, marriage and other approved events.\n"
     "- Foster unity, friendship and cooperation among staff of all centers.\n"
     "- Keep accurate, transparent records of all contributions, claims and expenses.\n"
     "- Undertake any other lawful activity that promotes the welfare of members."),
    ("Article 3", "Membership",
     "3.1 Membership is open to every staff member of the organisation who agrees to abide by this Constitution.\n"
     "3.2 A member becomes eligible for benefits after contributing for at least three (3) consecutive months.\n"
     "3.3 A member who fails to contribute for three (3) consecutive months shall lose benefits until arrears are paid.\n"
     "3.4 Membership ceases on resignation, retirement, dismissal or death."),
    ("Article 4", "Contributions",
     "4.1 Every member shall pay a monthly welfare contribution of the amount approved by the General Meeting.\n"
     "4.2 The accountant of each center shall collect the contributions of all staff at that center and remit "
     "them to the Association's account not later than the 10th day of the following month.\n"
     "4.3 Each remittance shall be recorded in the welfare system with proof of payment (bank slip, mobile money "
     "receipt or transfer confirmation).\n"
     "4.4 Contributions are not refundable except as provided in Article 11."),
    ("Article 5", "Benefits",
     "Subject to eligibility, the Association shall pay the following benefits (amounts set by the General Meeting):\n"
     "- Death of a member: support to the next of kin.\n"
     "- Death of a spouse or child: support to the member.\n"
     "- Death of a parent: support to the member.\n"
     "- Wedding of a member: a gift to the member.\n"
     "- Childbirth: a gift to the member.\n"
     "- Hospitalisation exceeding three (3) days: support to the member.\n"
     "- Retirement or honourable exit: a send-off package.\n"
     "The Executive may, in addition, present a token (TnT) at weddings and funerals on behalf of the Association."),
    ("Article 6", "Claims Procedure",
     "6.1 A member shall notify a welfare official of the event within thirty (30) days.\n"
     "6.2 Supporting evidence (funeral programme, medical report, marriage certificate, etc.) may be requested.\n"
     "6.3 Only welfare officials shall record and approve claims. Personal details of beneficiaries are confidential "
     "and shall be visible only to welfare officials.\n"
     "6.4 Approved claims shall be paid by the accountant, who shall record the payment and attach proof.\n"
     "6.5 Total amounts paid out shall be published to all members without revealing beneficiaries."),
    ("Article 7", "Executive Committee",
     "7.1 The Association shall be managed by an Executive Committee consisting of the Chairperson, Vice "
     "Chairperson, Secretary, Treasurer/Accountant, Organiser and a representative of each center.\n"
     "7.2 Executives shall be elected at the Annual General Meeting and hold office for two (2) years, eligible for "
     "re-election once.\n"
     "7.3 The Executive shall meet at least once every quarter."),
    ("Article 8", "Finance and Accounts",
     "8.1 All funds shall be kept in an account in the name of the Association with at least two signatories.\n"
     "8.2 No expenditure shall be made without the approval of the Executive. Every expense shall be recorded with "
     "a receipt.\n"
     "8.3 The financial year runs from 1st January to 31st December.\n"
     "8.4 A financial report shall be presented to members every quarter and an audited statement at the AGM."),
    ("Article 9", "Meetings",
     "9.1 The Annual General Meeting (AGM) shall be held once every year.\n"
     "9.2 An Extraordinary General Meeting may be called by the Executive or on the written request of one-third of "
     "the members.\n"
     "9.3 The quorum for a General Meeting shall be one-half of the members."),
    ("Article 10", "Discipline",
     "Any member or official found guilty of misappropriating the Association's funds shall refund the amount, be "
     "removed from office and may be suspended or expelled from the Association."),
    ("Article 11", "Withdrawal and Exit",
     "A member who resigns, retires or leaves the organisation in good standing may be given a send-off package as "
     "determined by the Executive."),
    ("Article 12", "Amendments",
     "This Constitution may be amended by a two-thirds majority of members present and voting at a General Meeting, "
     "provided notice of the proposed amendment was circulated at least fourteen (14) days before the meeting."),
    ("Article 13", "Dissolution",
     "The Association may be dissolved by a resolution passed by three-quarters of all members. Remaining assets "
     "shall be distributed as the dissolution meeting decides."),
]


def ensure_defaults():
    """Make sure a fresh database has 14 centers, an administrator and a constitution."""
    changed = False
    if Center.query.count() == 0:
        for i in range(1, 15):
            db.session.add(Center(code=f"C{i:02d}", name=f"Center {i:02d}", location=""))
        changed = True
        db.session.flush()

    if User.query.count() == 0:
        center = Center.query.filter_by(code=DEFAULT_ADMIN_CENTER).first() or Center.query.first()
        admin = User(staff_id=DEFAULT_ADMIN_STAFF_ID, full_name="System Administrator",
                     center=center, role=ROLE_ADMIN, must_change_password=True)
        admin.set_password(DEFAULT_ADMIN_PASSWORD)
        db.session.add(admin)
        changed = True

    if ConstitutionArticle.query.count() == 0:
        for pos, (num, title, body) in enumerate(CONSTITUTION_TEMPLATE):
            db.session.add(ConstitutionArticle(position=pos, number=num, title=title, body=body))
        changed = True

    if changed:
        db.session.commit()


def seed_demo(months=8):
    """Populate realistic sample data so the dashboards have something to show."""
    rng = random.Random(42)
    first_names = ["Ama", "Kofi", "Akosua", "Kwame", "Efua", "Yaw", "Abena", "Kojo", "Esi", "Kwesi",
                   "Adwoa", "Fiifi", "Afia", "Kwabena", "Araba", "Nana", "Akua", "Ekow", "Yaa", "Paa"]
    last_names = ["Mensah", "Owusu", "Boateng", "Asante", "Addo", "Osei", "Appiah", "Darko", "Quaye",
                  "Ansah", "Amoah", "Badu", "Frimpong", "Agyeman", "Larbi", "Ofori"]
    centers = Center.query.order_by(Center.code).all()
    for c in centers:
        c.location = c.location or rng.choice(["Accra", "Kumasi", "Takoradi", "Tamale", "Ho", "Cape Coast",
                                                "Koforidua", "Sunyani", "Tema", "Winneba"])
    admin = User.query.filter_by(role=ROLE_ADMIN).first()

    staff_by_center = {}
    for c in centers:
        n = rng.randint(3, 6)
        members = []
        for i in range(1, n + 1):
            role = ROLE_ACCOUNTANT if i == 1 else ROLE_MEMBER
            if c.code == "C02" and i == 2:
                role = ROLE_OFFICER
            sid = f"S{c.code[1:]}{i:02d}"
            u = User.query.filter_by(center_id=c.id, staff_id=sid).first()
            if not u:
                u = User(staff_id=sid, center=c, role=role,
                         full_name=f"{rng.choice(first_names)} {rng.choice(last_names)}",
                         phone=f"024{rng.randint(1000000, 9999999)}", must_change_password=False,
                         joined_on=date(2024, rng.randint(1, 12), 1))
                u.set_password("password")
                db.session.add(u)
            members.append(u)
        staff_by_center[c.id] = members
    db.session.flush()

    officer = User.query.filter_by(role=ROLE_OFFICER).first()
    due = int(Setting.get("monthly_due"))
    today = date.today()
    periods = []
    y, m = today.year, today.month
    for _ in range(months):
        m -= 1
        if m == 0:
            y, m = y - 1, 12
        periods.append(f"{y}-{m:02d}")
    periods.reverse()

    for idx, p in enumerate(periods):
        py, pm = map(int, p.split("-"))
        pay_month = date(py + (pm == 12), pm % 12 + 1, 1)
        for c in centers:
            if Remittance.query.filter_by(center_id=c.id, period=p).first():
                continue
            if idx == len(periods) - 1 and rng.random() < 0.3:
                continue  # some centers have not paid the latest month yet
            if rng.random() < 0.06:
                continue
            members = staff_by_center[c.id]
            accountant = members[0]
            pay_date = pay_month + timedelta(days=rng.randint(1, 9))
            status = Remittance.VERIFIED if idx < len(periods) - 1 or rng.random() < 0.5 else Remittance.PENDING
            r = Remittance(center=c, period=p, amount=due * len(members), payment_date=pay_date,
                           payment_method=rng.choice(["Mobile Money", "Bank Transfer", "Bank Deposit"]),
                           reference=f"TX{rng.randint(10000000, 99999999)}", status=status,
                           recorded_by=accountant, notes="")
            if status == Remittance.VERIFIED:
                r.reviewed_by = officer
                r.reviewed_at = datetime.combine(pay_date + timedelta(days=2), datetime.min.time())
            db.session.add(r)
            for mbr in members:
                db.session.add(Contribution(remittance=r, member=mbr, period=p, amount=due))

    all_members = [u for ms in staff_by_center.values() for u in ms]
    accountant = staff_by_center[centers[0].id][0]
    amounts = {"Bereavement (parent)": 800, "Wedding": 500, "Childbirth": 400,
               "Hospitalisation / illness": 600, "Bereavement (spouse / child)": 1000}
    for i in range(10):
        ctype = rng.choice(list(amounts))
        mbr = rng.choice(all_members)
        created = today - timedelta(days=rng.randint(5, 30 * months - 10))
        cl = Claim(ref=f"CLM-{created.year}-{i + 1:04d}", claim_type=ctype, member=mbr,
                   beneficiary_note="", event_date=created - timedelta(days=3),
                   amount_approved=amounts[ctype], created_by=officer or admin,
                   created_at=datetime.combine(created, datetime.min.time()))
        if i < 8:
            cl.status = Claim.PAID
            cl.amount_paid = amounts[ctype]
            cl.paid_on = min(today, created + timedelta(days=rng.randint(1, 6)))
            cl.payment_method = "Mobile Money"
            cl.payment_reference = f"MM{rng.randint(1000000, 9999999)}"
            cl.paid_by = accountant
            cl.paid_recorded_at = datetime.combine(cl.paid_on, datetime.min.time())
        db.session.add(cl)

    for i in range(8):
        cat = rng.choice(["Wedding support (TnT)", "Funeral support (TnT)", "Transport", "Bank charges",
                          "Stationery & printing"])
        spent = today - timedelta(days=rng.randint(3, 30 * months - 10))
        desc = {"Wedding support (TnT)": "Association's TnT at a member's wedding",
                "Funeral support (TnT)": "Association's TnT at a member's family funeral",
                "Transport": "Transport for officials to attend event",
                "Bank charges": "Monthly account maintenance fee",
                "Stationery & printing": "Printing of quarterly report"}[cat]
        db.session.add(Expense(category=cat, description=desc, spent_on=spent,
                               amount={"Bank charges": 25, "Stationery & printing": 80, "Transport": 150}.get(cat, 300),
                               recorded_by=officer or admin))

    db.session.add(Announcement(
        title="Welcome to the new welfare portal",
        body="All staff can now log in with their Center ID and Staff ID to see their contributions. "
             "Center accountants should record each month's remittance with proof of payment by the 10th.",
        pinned=True, created_by=admin))
    db.session.commit()


def register_cli(app):
    @app.cli.command("seed-demo")
    def seed_demo_cmd():
        """Add sample staff, payments, claims and expenses (for trying the app out)."""
        seed_demo()
        click.echo("Demo data added. Staff log in with password 'password' (e.g. Center C01, Staff S0101).")

    @app.cli.command("reset-admin")
    @click.option("--password", default=DEFAULT_ADMIN_PASSWORD)
    def reset_admin(password):
        """Reset (or create) the ADMIN account password."""
        admin = User.query.filter_by(staff_id=DEFAULT_ADMIN_STAFF_ID).first()
        if not admin:
            center = Center.query.order_by(Center.code).first()
            admin = User(staff_id=DEFAULT_ADMIN_STAFF_ID, full_name="System Administrator",
                         center=center, role=ROLE_ADMIN)
            db.session.add(admin)
        admin.set_password(password)
        admin.must_change_password = True
        admin.active = True
        db.session.commit()
        click.echo(f"Admin login: Center {admin.center.code} / Staff ID {admin.staff_id} / password {password}")
