"""
LoanLens backend
FastAPI + MySQL + Gradient Boosting (risk, stage 2) + Random Forest (approval, stage 1)

Run:   uvicorn main:app --reload        (from the backend folder)
Docs:  http://127.0.0.1:8000/docs

Tables (created automatically on first start):
  applicants            active loans, approved by a manager
  pending_applications  model-approved applications waiting for a manager
  managers              manager login accounts (passwords are hashed)
  decision_log          every approve / reject decision, with who and when
  previous_customers    customers who finished a loan (+ how many) -> lower interest rate

Manager login (fixed, created automatically): see DEFAULT_MANAGER_* in the config below.
More managers can be added with:   python create_manager.py
"""
import base64
import hashlib
import hmac
import json
import math
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Literal

import joblib
import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, Float, Integer, String, create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from profit import LOSS_FRACTION, break_even_default_prob, expected_profit   # expected-profit feature (backend/profit.py)

# ----------------------------------------------------------------------------
# CONFIG  (edit these)
# ----------------------------------------------------------------------------
# Create the database first in MySQL:  CREATE DATABASE loanlens;
DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL environment variable is not set.")
BASE_DIR = Path(__file__).resolve().parent
RISK_MODEL_PATH = BASE_DIR / "models" / "Loan_Model.pkl"                   # stage 2: repayment-risk model (dict artifact)
APPROVAL_MODEL_PATH = BASE_DIR / "models" / "loan_approval_model.joblib"   # stage 1: approval model (sklearn Pipeline)
APPROVAL_META_PATH = BASE_DIR / "models" / "loan_approval_meta.json"       # holds the cost-optimal approval threshold

# Both training datasets are now on the same rupee scale as the form, so amounts go to the
# models unchanged. (It was 100 with the old datasets. Keep this at 1 for the current models.)
MONEY_FACTOR = 1

# Risk levels come from the threshold your random forest selected during training:
#   probability >= threshold                  -> high
#   probability >= threshold * MEDIUM_RATIO   -> medium
#   otherwise                                 -> low
MEDIUM_RATIO = 0.60
# Stage-1 approval threshold: chosen in training by minimising the explicit cost
# (false approval costs 5x a false rejection). Read from models/loan_approval_meta.json;
# 0.66 is the fallback if that file is missing.
try:
    APPROVAL_THRESHOLD = float(json.loads(APPROVAL_META_PATH.read_text())["threshold"])
except Exception:
    APPROVAL_THRESHOLD = 0.66

# Interest rate (% per year) is set by the SYSTEM, never typed by the user.
DEFAULT_INTEREST_RATE = 18.0      # new customers
RETURNING_INTEREST_RATE = 14.0    # customers who have repaid a loan before (fixed: the manager cannot change it)
MANAGER_MIN_RATE = 10.0           # lowest rate a manager may give a NEW customer (cut from 18% down to this)

# Login security
SECRET_KEY = os.getenv("LOANLENS_SECRET", "change-this-secret-key-before-submitting")
TOKEN_TTL_SECONDS = 30 * 60       # a login lasts 30 minutes
MAX_FAILED_ATTEMPTS = 5           # wrong passwords before the account is locked
LOCK_MINUTES = 5
PBKDF2_ROUNDS = 200_000

# The fixed manager account. It is created automatically every time the server starts.
# To change the login, edit these three lines and save: the account is updated on restart.
DEFAULT_MANAGER_NAME = "Bank Manager"
DEFAULT_MANAGER_USERNAME = "manager"
DEFAULT_MANAGER_PASSWORD = os.getenv("MANAGER_PASSWORD", "1234")   # demo login


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# ----------------------------------------------------------------------------
# DATABASE
# ----------------------------------------------------------------------------
connect_args = {}
if os.getenv("DB_SSL", "").lower() == "true":      # TiDB Cloud requires a secure connection
    connect_args = {
        "ssl_ca": "/etc/ssl/certs/ca-certificates.crt",
        "ssl_verify_cert": True,
        "ssl_verify_identity": True,
    }
engine = create_engine(DATABASE_URL, pool_pre_ping=True, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
Base = declarative_base()

DOUBLE = Float(53)   # double precision on MySQL (plain FLOAT would round large amounts)


class ProfileMixin:
    """Columns shared by `applicants` and `pending_applications`."""
    bank_account = Column(String(18), primary_key=True)   # unique identifier of each customer
    name = Column(String(120), default="")
    age = Column(Integer)
    education = Column(String(30))
    employment_type = Column(String(30))
    marital_status = Column(String(30))
    dependents = Column(Integer)
    income = Column(DOUBLE)
    cibil_score = Column(Integer)
    months_employed = Column(Integer)
    num_credit_lines = Column(Integer)
    interest_rate = Column(DOUBLE)
    dti_ratio = Column(DOUBLE)
    loan_amount = Column(DOUBLE)
    loan_term = Column(Integer)
    loan_purpose = Column(String(30))
    residential_assets_value = Column(DOUBLE)
    commercial_assets_value = Column(DOUBLE)
    luxury_assets_value = Column(DOUBLE)
    bank_asset_value = Column(DOUBLE)
    has_mortgage = Column(String(3))
    has_cosigner = Column(String(3))
    # model result (for applicants: NULL until analysed / re-analysed)
    risk_level = Column(String(10), nullable=True)
    risk_probability = Column(DOUBLE, nullable=True)
    risk_description = Column(String(255), nullable=True)


class Applicant(ProfileMixin, Base):
    """Active loans (approved by a manager). The Risk page works on this table."""
    __tablename__ = "applicants"
    created_at = Column(DateTime, default=utcnow)


class PendingApplication(ProfileMixin, Base):
    """Approved by the model, waiting for the manager's decision."""
    __tablename__ = "pending_applications"
    approval_probability = Column(DOUBLE)
    submitted_at = Column(DateTime, default=utcnow)


class Manager(Base):
    __tablename__ = "managers"
    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(120), nullable=False)
    username = Column(String(50), unique=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    failed_attempts = Column(Integer, default=0)
    locked_until = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow)


class DecisionLog(Base):
    __tablename__ = "decision_log"
    id = Column(Integer, primary_key=True, autoincrement=True)
    bank_account = Column(String(18), index=True)
    name = Column(String(120))
    loan_amount = Column(DOUBLE)
    decision = Column(String(10))                 # approved / rejected
    approval_probability = Column(DOUBLE)
    risk_level = Column(String(10))
    reason = Column(String(255))
    decided_by = Column(String(50))
    decided_at = Column(DateTime, default=utcnow)


class PreviousCustomer(Base):
    """Customers who finished a loan. loans_repaid goes up every time they finish another."""
    __tablename__ = "previous_customers"
    bank_account = Column(String(18), primary_key=True)
    name = Column(String(120))
    loans_repaid = Column(Integer, default=1)
    first_repaid_at = Column(DateTime, default=utcnow)
    last_repaid_at = Column(DateTime, default=utcnow)


Base.metadata.create_all(bind=engine)  # creates any missing tables

INPUT_FIELDS = [
    "name", "age", "education", "employment_type", "marital_status", "dependents",
    "income", "cibil_score", "months_employed", "num_credit_lines", "interest_rate",
    "dti_ratio", "loan_amount", "loan_term", "loan_purpose",
    "residential_assets_value", "commercial_assets_value", "luxury_assets_value",
    "bank_asset_value", "has_mortgage", "has_cosigner",
]
RISK_FIELDS = ["risk_level", "risk_probability", "risk_description"]
CARRY_FIELDS = ["bank_account"] + INPUT_FIELDS + RISK_FIELDS   # copied when a row moves tables


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def iso(dt):
    return dt.isoformat() + "Z" if dt else None


def profit_info(a, probability_pct) -> dict:
    """Expected profit for a loan, worked out from the risk model's default probability (see profit.py).
    Uses the interest rate the server stored for this loan, so nothing here is typed by the user."""
    try:
        rate = float(a.interest_rate)
        p = float(probability_pct) / 100
        result = expected_profit(a.loan_amount, a.loan_term, rate, p)
        result.update({
            "rate": rate,
            "rate_kind": "discounted" if rate < DEFAULT_INTEREST_RATE else "standard",   # below 18% = returning-customer rate or a manager cut
            "break_even_prob": round(break_even_default_prob(a.loan_amount, a.loan_term, rate) * 100, 1),
        })
        return result
    except (TypeError, ValueError):
        return {"expected_profit": None}


def to_dict(a) -> dict:
    """Shape the frontend expects: flat fields + a nested `risk` object (or null)."""
    d = {f: getattr(a, f) for f in INPUT_FIELDS}
    d["id"] = d["bank_account"] = a.bank_account   # frontend uses `id`; it is the bank account
    d["risk"] = (
        {"level": a.risk_level, "probability": a.risk_probability, "description": a.risk_description,
         **profit_info(a, a.risk_probability)}
        if a.risk_level
        else None
    )
    return d


def pending_to_dict(p: PendingApplication) -> dict:
    d = to_dict(p)
    d["approval_probability"] = p.approval_probability
    d["submitted_at"] = iso(p.submitted_at)
    return d


# ----------------------------------------------------------------------------
# SCHEMAS  (validation matches the form limits)
# ----------------------------------------------------------------------------
class ApplicantIn(BaseModel):
    name: str = ""
    age: int = Field(ge=21, le=65)
    education: Literal["High School", "Bachelor's", "Master's", "PhD"]
    employment_type: Literal["Full-time", "Part-time", "Self-employed", "Unemployed"]
    marital_status: Literal["Single", "Married", "Divorced"]
    dependents: int = Field(ge=0, le=5)
    income: float = Field(ge=100000, le=2000000)
    cibil_score: int = Field(ge=300, le=900)
    months_employed: int = Field(ge=0, le=480)
    num_credit_lines: int = Field(ge=1, le=8)
    interest_rate: float = Field(ge=0)
    dti_ratio: float = Field(ge=0, le=0.75)
    loan_amount: float = Field(ge=30000, le=1000000)
    loan_term: int = Field(ge=12, le=60)
    loan_purpose: Literal["Home", "Auto", "Education", "Business", "Other"]
    residential_assets_value: float = Field(ge=0)
    commercial_assets_value: float = Field(ge=0)
    luxury_assets_value: float = Field(ge=0)
    bank_asset_value: float = Field(ge=0)
    has_mortgage: Literal["Yes", "No"]
    has_cosigner: Literal["Yes", "No"]


class ApplicantCreate(ApplicantIn):
    """A NEW application (bank account required)."""
    name: str = Field(min_length=1, max_length=120)
    bank_account: str = Field(pattern=r"^\d{3,18}$")


class AccountIn(BaseModel):
    bank_account: str = Field(pattern=r"^\d{3,18}$")


class RepayIn(AccountIn):
    amount: float = Field(gt=0)
    mode: str


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=128)


class ApproveIn(BaseModel):
    interest_rate: float | None = None   # optional: manager lowers the quoted rate (see approve_pending)


class RejectIn(BaseModel):
    reason: str = Field(default="", max_length=255)


# ----------------------------------------------------------------------------
# ML: load models + build feature rows
# ----------------------------------------------------------------------------
risk_artifact = joblib.load(RISK_MODEL_PATH)      # dict: model, threshold, feature_columns, ...
risk_model = risk_artifact["model"]   # stage 2: predicts FUTURE default (Default = 1)
RISK_THRESHOLD = float(risk_artifact["threshold"])
RISK_COLUMNS = risk_artifact["feature_columns"]

approval_model = joblib.load(APPROVAL_MODEL_PATH)  # stage 1: predicts HISTORICAL approval decision


def risk_features(a) -> pd.DataFrame:
    """Form/DB fields -> the exact columns the random forest was trained on."""
    row = {
        "Age": a.age,
        "Income": a.income / MONEY_FACTOR,
        "LoanAmount": a.loan_amount / MONEY_FACTOR,
        "CreditScore": a.cibil_score,
        "MonthsEmployed": a.months_employed,
        "NumCreditLines": a.num_credit_lines,
        "InterestRate": a.interest_rate,
        "LoanTerm": a.loan_term,                     # months in both datasets
        "DTIRatio": a.dti_ratio,
        "Education": "Doctorate" if a.education == "PhD" else a.education,   # dataset calls it Doctorate
        "EmploymentType": a.employment_type,
        "MaritalStatus": a.marital_status,
        "HasMortgage": a.has_mortgage,
        "HasDependents": "Yes" if a.dependents > 0 else "No",
        "LoanPurpose": a.loan_purpose,
        "HasCoSigner": a.has_cosigner,
    }
    return pd.DataFrame([row])[RISK_COLUMNS]


DESCRIPTIONS = {
    "low": "Repayment risk is low based on the submitted profile.",
    "medium": "Repayment risk is moderate based on the submitted profile.",
    "high": "Repayment risk is high based on the submitted profile.",
}


def predict_risk(a) -> dict:
    p = float(risk_model.predict_proba(risk_features(a))[0, 1])   # class 1 = Default
    if p >= RISK_THRESHOLD:
        level = "high"
    elif p >= RISK_THRESHOLD * MEDIUM_RATIO:
        level = "medium"
    else:
        level = "low"
    return {"level": level, "probability": round(p * 100, 1), "description": DESCRIPTIONS[level]}


def lowest_allowed_rate(quoted: float) -> float:
    """Returning customers (quoted below the standard rate) keep a FIXED rate. A new customer's rate can be
    cut by the manager, down to MANAGER_MIN_RATE."""
    return quoted if quoted < DEFAULT_INTEREST_RATE else min(MANAGER_MIN_RATE, quoted)


def rate_options_for(p) -> dict:
    """What-if table for the manager: for each allowed interest rate, the default chance the risk model
    gives at that rate, the expected profit, and the break-even default chance.
    The manager may only LOWER the quoted rate, down to the returning-customer rate (the floor)."""
    quoted = float(p.interest_rate)
    floor = lowest_allowed_rate(quoted)
    rates = sorted({quoted, floor, *range(math.ceil(floor), int(quoted) + 1, 2)}, reverse=True)
    options = []
    for r in rates:
        what_if = SimpleNamespace(**{f: getattr(p, f) for f in INPUT_FIELDS})
        what_if.interest_rate = float(r)
        prob = predict_risk(what_if)["probability"]
        info = profit_info(what_if, prob)
        options.append({"rate": float(r), "default_prob": prob,
                        "expected_profit": info["expected_profit"], "break_even_prob": info["break_even_prob"]})
    return {"quoted_rate": quoted, "min_rate": floor, "fixed": quoted < DEFAULT_INTEREST_RATE, "options": options}


def portfolio_summary(loans, pending) -> dict:
    """Totals over all active loans. Loans not analysed yet are scored on the fly (nothing is saved).
    expected loss = default chance x loan amount x LOSS_FRACTION (the same assumed loss used for profit)."""
    rows, lent, loss, profit, at_loss = [], 0.0, 0.0, 0, 0
    for a in loans:
        risk = {"level": a.risk_level, "probability": a.risk_probability} if a.risk_level else predict_risk(a)
        ep = profit_info(a, risk["probability"]).get("expected_profit") or 0
        lent += a.loan_amount
        loss += risk["probability"] / 100 * a.loan_amount * LOSS_FRACTION
        profit += ep
        at_loss += ep < 0
        rows.append({"id": a.bank_account, "name": a.name, "loan_amount": a.loan_amount,
                     "probability": risk["probability"], "level": risk["level"], "expected_profit": ep})
    rows.sort(key=lambda r: r["probability"], reverse=True)
    pending_negative = sum(
        1 for p in pending
        if p.risk_probability is not None and (profit_info(p, p.risk_probability).get("expected_profit") or 0) < 0)
    return {"loans": len(rows), "total_lent": round(lent), "total_expected_loss": round(loss),
            "total_expected_profit": round(profit), "loans_at_loss": int(at_loss),
            "riskiest": rows[:5], "pending_negative": pending_negative}


GRADUATE = {"Bachelor's", "Master's", "PhD"}


def approval_features(a) -> pd.DataFrame:
    """Same feature engineering as the approval training script (add_features).
    loan_term is in MONTHS, exactly as in training (years x 12)."""
    income = a.income / MONEY_FACTOR
    loan = a.loan_amount / MONEY_FACTOR
    assets = (
        a.residential_assets_value + a.commercial_assets_value
        + a.luxury_assets_value + a.bank_asset_value
    ) / MONEY_FACTOR
    row = {
        "no_of_dependents": a.dependents,
        "education": int(a.education in GRADUATE),
        "self_employed": int(a.employment_type == "Self-employed"),
        "income_annum": income,
        "loan_amount": loan,
        "loan_term": a.loan_term,
        "cibil_score": a.cibil_score,
        "total_assets": assets,
        "loan_to_income": loan / income if income else float("nan"),
        "loan_to_assets": loan / (assets + 1),
    }
    return pd.DataFrame([row])[list(approval_model.feature_names_in_)]


def predict_approval(a) -> dict:
    p = float(approval_model.predict_proba(approval_features(a))[0, 1])
    return {"approved": p >= APPROVAL_THRESHOLD, "approval_probability": round(p * 100, 1)}


# --- SECURITY START ----------------------------------------------------------
# Passwords: PBKDF2-SHA256 with a random salt (standard library only).
# Login token: base64(payload).signature, signed with SECRET_KEY, expires after TOKEN_TTL_SECONDS.
def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, rounds, salt, digest = stored.split("$")
        calc = hashlib.pbkdf2_hmac("sha256", password.encode(), _unb64(salt), int(rounds))
        return hmac.compare_digest(_b64(calc), digest)
    except Exception:
        return False


def make_token(manager_id: int, username: str) -> str:
    payload = _b64(json.dumps({"sub": manager_id, "u": username, "exp": int(time.time()) + TOKEN_TTL_SECONDS}).encode())
    sig = _b64(hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{sig}"


def read_token(token: str):
    """Returns the token data if the signature is valid and it hasn't expired, else None."""
    try:
        payload, sig = token.split(".")
        expected = _b64(hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            return None
        data = json.loads(_unb64(payload))
        return data if data["exp"] >= time.time() else None
    except Exception:
        return None
# --- SECURITY END ------------------------------------------------------------

DUMMY_HASH = hash_password("not-a-real-password")   # used so unknown usernames take equally long


def seed_default_manager():
    """Makes sure the fixed manager account exists with the password from the config above.
    Also clears any lockout, so restarting the server always lets you back in."""
    with SessionLocal() as db:
        m = db.query(Manager).filter(Manager.username == DEFAULT_MANAGER_USERNAME).first()
        if not m:
            m = Manager(name=DEFAULT_MANAGER_NAME, username=DEFAULT_MANAGER_USERNAME,
                        password_hash=hash_password(DEFAULT_MANAGER_PASSWORD))
            db.add(m)
        elif not verify_password(DEFAULT_MANAGER_PASSWORD, m.password_hash):
            m.password_hash = hash_password(DEFAULT_MANAGER_PASSWORD)
        m.failed_attempts = 0
        m.locked_until = None
        db.commit()


seed_default_manager()


def get_current_manager(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> Manager:
    """Every manager-only endpoint depends on this: no valid token -> 401."""
    scheme, _, token = authorization.partition(" ")
    data = read_token(token) if scheme.lower() == "bearer" else None
    manager = db.get(Manager, data["sub"]) if data else None
    if not manager:
        raise HTTPException(401, "Please log in again.")
    return manager


# ----------------------------------------------------------------------------
# HELPERS
# ----------------------------------------------------------------------------
def get_interest_rate(bank_account: str, db: Session) -> float:
    """Single place that decides the interest rate:
    14% for customers who have repaid a loan before, 18% for everyone else."""
    return RETURNING_INTEREST_RATE if db.get(PreviousCustomer, bank_account) else DEFAULT_INTEREST_RATE


def archive_customer(db: Session, a: Applicant) -> int:
    """A loan has ended (repaid, or closed by the manager): remove it from `applicants`
    and add 1 to the customer's count in `previous_customers`. Caller commits."""
    now = utcnow()
    prev = db.get(PreviousCustomer, a.bank_account)
    if prev:
        prev.loans_repaid = (prev.loans_repaid or 0) + 1
        prev.last_repaid_at = now
        if a.name:
            prev.name = a.name
    else:
        prev = PreviousCustomer(
            bank_account=a.bank_account, name=a.name, loans_repaid=1,
            first_repaid_at=now, last_repaid_at=now,
        )
        db.add(prev)
    db.delete(a)
    return prev.loans_repaid


# ----------------------------------------------------------------------------
# APP
# ----------------------------------------------------------------------------
app = FastAPI(title="LoanLens API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],      # fine for development; restrict to your site when deploying
    allow_methods=["*"],
    allow_headers=["Authorization", "Content-Type"],   # Authorization must be listed explicitly
)


# ---------------------------- public: loan application flow ------------------
@app.post("/api/customers/check")
def check_customer(data: AccountIn, db: Session = Depends(get_db)):
    """Step 1: what is the status of this bank account?
    active = has a loan (must repay) | pending = application under review |
    returning = repaid before (lower rate) | new."""
    a = db.get(Applicant, data.bank_account)
    if a:
        prev = db.get(PreviousCustomer, data.bank_account)
        return {"status": "active", "name": a.name, "loan_amount": a.loan_amount,
                "loans_repaid": prev.loans_repaid if prev else 0}
    p = db.get(PendingApplication, data.bank_account)
    if p:
        return {"status": "pending", "name": p.name, "loan_amount": p.loan_amount, "loans_repaid": None}
    prev = db.get(PreviousCustomer, data.bank_account)
    if prev:
        return {"status": "returning", "name": prev.name, "loan_amount": None, "loans_repaid": prev.loans_repaid}
    return {"status": "new", "name": None, "loan_amount": None, "loans_repaid": 0}


@app.post("/api/customers/repay")
def repay_loan(data: RepayIn, db: Session = Depends(get_db)):
    """Demo repayment: the amount must equal the pending loan. Clearing it moves the customer
    to `previous_customers` (count + 1), so they can apply again at the lower rate."""
    a = db.get(Applicant, data.bank_account)
    if not a:
        raise HTTPException(404, "No active loan found for this account.")
    if round(data.amount, 2) != round(a.loan_amount, 2):
        raise HTTPException(400, f"Amount does not match the pending loan of Rs. {a.loan_amount:,.2f}.")
    count = archive_customer(db, a)
    db.commit()
    return {"cleared": True, "loans_repaid": count}


@app.get("/api/interest-rate/{bank_account}")
def interest_rate(bank_account: str, db: Session = Depends(get_db)):
    """Used by approval.html to show the rate the applicant will get."""
    rate = get_interest_rate(bank_account, db)
    return {"rate": rate, "returning": rate < DEFAULT_INTEREST_RATE}


@app.post("/api/applications")
def submit_application(data: ApplicantCreate, db: Session = Depends(get_db)):
    """Step 2: run BOTH models. If the model approves, the application goes to
    `pending_applications` for the manager. Rejected ones are not stored."""
    if db.get(Applicant, data.bank_account):
        raise HTTPException(409, "This bank account already has an active loan. Please repay it first.")
    if db.get(PendingApplication, data.bank_account):
        raise HTTPException(409, "An application for this bank account is already waiting for manager review.")

    data.interest_rate = get_interest_rate(data.bank_account, db)   # never trust the form value
    approval = predict_approval(data)
    risk = predict_risk(data)

    submitted = False
    if approval["approved"]:
        db.add(PendingApplication(
            **data.model_dump(),
            approval_probability=approval["approval_probability"],
            risk_level=risk["level"],
            risk_probability=risk["probability"],
            risk_description=risk["description"],
        ))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "An application for this bank account is already in progress.")
        submitted = True
    return {**approval, "risk": risk, "submitted_for_review": submitted, "interest_rate": data.interest_rate}


# ---------------------------- manager login ---------------------------------
@app.post("/api/auth/login")
def login(data: LoginIn, db: Session = Depends(get_db)):
    now = utcnow()
    m = db.query(Manager).filter(Manager.username == data.username.strip().lower()).first()

    if m and m.locked_until and m.locked_until > now:
        minutes = math.ceil((m.locked_until - now).total_seconds() / 60)
        raise HTTPException(429, f"Too many failed attempts. Try again in {minutes} minute(s).")

    ok = verify_password(data.password, m.password_hash if m else DUMMY_HASH)
    if not (m and ok):
        if m:
            m.failed_attempts = (m.failed_attempts or 0) + 1
            if m.failed_attempts >= MAX_FAILED_ATTEMPTS:
                m.failed_attempts = 0
                m.locked_until = now + timedelta(minutes=LOCK_MINUTES)
                db.commit()
                raise HTTPException(429, f"Too many failed attempts. Locked for {LOCK_MINUTES} minutes.")
            db.commit()
        raise HTTPException(401, "Invalid username or password.")

    m.failed_attempts = 0
    m.locked_until = None
    db.commit()
    return {"token": make_token(m.id, m.username), "name": m.name, "expires_in": TOKEN_TTL_SECONDS}


@app.get("/api/auth/me")
def me(manager: Manager = Depends(get_current_manager)):
    return {"name": manager.name, "username": manager.username}


# ---------------------------- manager only: pending queue --------------------
@app.get("/api/pending")
def list_pending(manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    rows = db.query(PendingApplication).order_by(PendingApplication.submitted_at.asc()).all()
    return [pending_to_dict(p) for p in rows]


@app.post("/api/pending/{bank_account}/approve")
def approve_pending(bank_account: str, data: ApproveIn = ApproveIn(), manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    """Moves the application into `applicants` (the permanent table).
    The manager may lower the quoted interest rate (never raise it, never below MANAGER_MIN_RATE; returning customers are fixed);
    the risk is then re-checked at the new rate and the change is written to the decision log."""
    p = db.get(PendingApplication, bank_account)
    if not p:
        raise HTTPException(404, "Pending application not found.")
    if db.get(Applicant, bank_account):
        raise HTTPException(409, "This account already has an active loan.")
    note = ""
    if data.interest_rate is not None and data.interest_rate != p.interest_rate:
        quoted = p.interest_rate
        if quoted < DEFAULT_INTEREST_RATE:
            raise HTTPException(400, "Returning-customer rates are fixed and cannot be changed.")
        if not (lowest_allowed_rate(quoted) <= data.interest_rate <= quoted):
            raise HTTPException(400, f"The rate must be between {lowest_allowed_rate(quoted):g}% and the quoted {quoted:g}%.")
        p.interest_rate = data.interest_rate
        risk = predict_risk(p)
        p.risk_level, p.risk_probability, p.risk_description = risk["level"], risk["probability"], risk["description"]
        note = f"Rate lowered from {quoted:g}% to {data.interest_rate:g}% by manager"
    db.add(Applicant(**{f: getattr(p, f) for f in CARRY_FIELDS}))
    db.add(DecisionLog(
        bank_account=p.bank_account, name=p.name, loan_amount=p.loan_amount, decision="approved",
        approval_probability=p.approval_probability, risk_level=p.risk_level,
        reason=note, decided_by=manager.username,
    ))
    db.delete(p)
    db.commit()
    return {"approved": True}


@app.post("/api/pending/{bank_account}/reject")
def reject_pending(bank_account: str, data: RejectIn, manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    """Removes the application from the queue and records the rejection."""
    p = db.get(PendingApplication, bank_account)
    if not p:
        raise HTTPException(404, "Pending application not found.")
    db.add(DecisionLog(
        bank_account=p.bank_account, name=p.name, loan_amount=p.loan_amount, decision="rejected",
        approval_probability=p.approval_probability, risk_level=p.risk_level,
        reason=data.reason.strip(), decided_by=manager.username,
    ))
    db.delete(p)
    db.commit()
    return {"rejected": True}


@app.get("/api/decisions")
def list_decisions(manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    approved = db.query(DecisionLog).filter(DecisionLog.decision == "approved").count()
    rejected = db.query(DecisionLog).filter(DecisionLog.decision == "rejected").count()
    recent = db.query(DecisionLog).order_by(DecisionLog.decided_at.desc(), DecisionLog.id.desc()).limit(20).all()
    return {
        "approved": approved,
        "rejected": rejected,
        "recent": [
            {
                "bank_account": r.bank_account, "name": r.name, "loan_amount": r.loan_amount,
                "decision": r.decision, "approval_probability": r.approval_probability,
                "risk_level": r.risk_level, "reason": r.reason, "decided_by": r.decided_by,
                "decided_at": iso(r.decided_at),
            }
            for r in recent
        ],
    }


# ---------------------------- manager only: active loans (Risk page) ---------
@app.get("/api/applicants")
def list_applicants(manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    rows = db.query(Applicant).order_by(Applicant.created_at.desc()).all()
    return [to_dict(a) for a in rows]


@app.put("/api/applicants/{applicant_id}")
def update_applicant(applicant_id: str, data: ApplicantIn, manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    a = db.get(Applicant, applicant_id)
    if not a:
        raise HTTPException(404, "Applicant not found")
    payload = data.model_dump()
    payload["interest_rate"] = a.interest_rate      # rate is system-assigned: ignore client value
    for k, v in payload.items():
        setattr(a, k, v)
    a.risk_level = a.risk_probability = a.risk_description = None  # old result is stale
    db.commit()
    db.refresh(a)
    return to_dict(a)


@app.delete("/api/applicants/{applicant_id}", status_code=204)
def close_loan(applicant_id: str, manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    """The Risk page's delete button: the loan is closed, the customer moves to
    `previous_customers` and their completed-loans count goes up by 1."""
    a = db.get(Applicant, applicant_id)
    if not a:
        raise HTTPException(404, "Applicant not found")
    archive_customer(db, a)
    db.commit()


@app.post("/api/applicants/{applicant_id}/risk")
def analyze_applicant(applicant_id: str, manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    a = db.get(Applicant, applicant_id)
    if not a:
        raise HTTPException(404, "Applicant not found")
    risk = predict_risk(a)
    a.risk_level = risk["level"]
    a.risk_probability = risk["probability"]
    a.risk_description = risk["description"]
    db.commit()
    return {**risk, **profit_info(a, risk["probability"])}



# ---------------------------- manager only: profit tools (portfolio summary + rate what-if) ----
@app.get("/api/portfolio")
def portfolio(manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    return portfolio_summary(db.query(Applicant).all(), db.query(PendingApplication).all())


@app.get("/api/pending/{bank_account}/rate-options")
def rate_options(bank_account: str, manager: Manager = Depends(get_current_manager), db: Session = Depends(get_db)):
    p = db.get(PendingApplication, bank_account)
    if not p:
        raise HTTPException(404, "Pending application not found.")
    return rate_options_for(p)


# ---------------------------- manager only: model analysis (Manager > Model analysis tab) ---
ANALYSIS_PATH = BASE_DIR / "models" / "model_analysis.json"


@app.get("/api/analysis")
def model_analysis(manager: Manager = Depends(get_current_manager)):
    """Pre-computed results of the two-stage analysis (features, cost framework, group errors)."""
    try:
        return json.loads(ANALYSIS_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise HTTPException(404, "models/model_analysis.json was not found.")


# ---------------------------- serve the website (must stay LAST) -------------
FRONTEND_DIR = BASE_DIR.parent / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
