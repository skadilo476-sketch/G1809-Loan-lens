"""
LoanLens demo data  (put this file in backend/, next to main.py)

    python seed_demo.py --dry-run   only print what the two models say about each demo person
    python seed_demo.py --reset     clear pending applications, active loans, decisions and previous
                                    customers, then add the demo data   (use this before every demo)
    python seed_demo.py             add the demo data, skipping accounts that already exist

DATABASE_URL (and DB_SSL for TiDB) must be set first, exactly as for uvicorn. To seed a hosted database,
set DATABASE_URL to the hosted one and run this on your laptop.
The manager login is never touched. Scores come from the real models, so they match the website.

WHAT YOU GET
    Pending queue   201 Anita Rao   approved by Stage 1 but high default risk -> expected LOSS (review hint)
                    202 Rahul Verma approved, medium risk, positive profit
    Active loans    301 Meera Nair   strong profile, analysed, rate cut to 16% by a manager
                    302 Karan Mehta  medium profile, NOT analysed yet (click Analyze live)
                    303 Imran Sheikh very high risk, analysed, expected loss
    Returning       401 Sunita Das, 402 Vikram Singh   (apply with these accounts -> fixed 14% rate)
    Existing loan   apply with account 301, 302 or 303 -> the "clear your pending loan" popup
    Decision log    3 approvals (301-303) and 2 rejections with reasons
LIVE DEMO: use a NEW account (for example 101) that is not in this list.
"""
import sys
from datetime import timedelta
from types import SimpleNamespace

import main as lens   # the app's models and ML functions; this starts no server

# ---- reusable profiles (all values are inside the website's form limits) ----
COMMON = dict(education="Bachelor's", loan_purpose="Home", residential_assets_value=240000,
              commercial_assets_value=176000, luxury_assets_value=227000, bank_asset_value=80000)
STRONG = dict(COMMON, age=35, employment_type="Full-time", marital_status="Married", dependents=2,
              income=960000, cibil_score=778, months_employed=48, num_credit_lines=3, dti_ratio=0.35,
              loan_amount=299000, loan_term=48, has_mortgage="Yes", has_cosigner="No")
MEDIUM = dict(COMMON, age=35, employment_type="Full-time", marital_status="Single", dependents=1,
              income=800000, cibil_score=660, months_employed=36, num_credit_lines=4, dti_ratio=0.38,
              loan_amount=600000, loan_term=60, has_mortgage="No", has_cosigner="No")
RISKY_A = dict(COMMON, age=35, employment_type="Part-time", marital_status="Single", dependents=0,
               income=1800000, cibil_score=700, months_employed=6, num_credit_lines=6, dti_ratio=0.60,
               loan_amount=800000, loan_term=24, has_mortgage="No", has_cosigner="No")
RISKY_B = dict(COMMON, age=35, employment_type="Unemployed", marital_status="Single", dependents=0,
               income=1200000, cibil_score=660, months_employed=6, num_credit_lines=6, dti_ratio=0.70,
               loan_amount=1000000, loan_term=12, has_mortgage="No", has_cosigner="No")

# (account, name, profile, interest rate, hours ago)
PENDING = [("201", "Anita Rao", RISKY_A, 18.0, 5), ("202", "Rahul Verma", MEDIUM, 18.0, 3)]
# (account, name, profile, interest rate, analysed?, decision note)
ACTIVE = [("301", "Meera Nair", STRONG, 16.0, True, "Rate lowered from 18% to 16% by manager"),
          ("302", "Karan Mehta", MEDIUM, 18.0, False, ""),
          ("303", "Imran Sheikh", RISKY_B, 18.0, True, "")]
PREVIOUS = [("401", "Sunita Das", 1), ("402", "Vikram Singh", 2)]
# (account, name, loan amount, reason): rejected by a manager earlier
REJECTED = [("501", "Farah Khan", 450000, "Existing liabilities are too high"),
            ("502", "Dev Patel", 700000, "Income documents do not match")]


def person(name, profile, rate):
    return SimpleNamespace(name=name, interest_rate=rate, **profile)


def evaluate(name, profile, rate):
    """Runs both real models and the profit formula for one demo person."""
    ns = person(name, profile, rate)
    approval, risk = lens.predict_approval(ns), lens.predict_risk(ns)
    profit = lens.profit_info(ns, risk["probability"]).get("expected_profit")
    return approval, risk, profit


def dry_run():
    print(f"{'account':8}{'name':15}{'rate':6}{'approval':>10}  {'risk':>16}  {'expected profit':>16}")
    for acct, name, prof, rate, *_ in PENDING + ACTIVE:
        ap, rk, pf = evaluate(name, prof, rate)
        print(f"{acct:8}{name:15}{rate:<6g}{str(ap['approval_probability']) + '%':>10}  "
              f"{rk['level'] + ' ' + str(rk['probability']) + '%':>16}  {'Rs ' + format(pf, ',') if pf is not None else '-':>16}")
    print("\nReturning customers:", ", ".join(f"{a} {n}" for a, n, _ in PREVIOUS))


def seed(reset):
    now = lens.utcnow()
    with lens.SessionLocal() as db:
        if reset:
            for table in (lens.PendingApplication, lens.Applicant, lens.PreviousCustomer, lens.DecisionLog):
                db.query(table).delete()
            db.commit()
            print("Cleared pending applications, active loans, previous customers and the decision log.")

        for acct, name, prof, rate, hours in PENDING:
            if db.get(lens.PendingApplication, acct) or db.get(lens.Applicant, acct):
                print("skip", acct, "(already exists)"); continue
            ap, rk, _ = evaluate(name, prof, rate)
            db.add(lens.PendingApplication(
                bank_account=acct, name=name, interest_rate=rate, **prof,
                approval_probability=ap["approval_probability"], risk_level=rk["level"],
                risk_probability=rk["probability"], risk_description=rk["description"],
                submitted_at=now - timedelta(hours=hours)))

        for i, (acct, name, prof, rate, analysed, note) in enumerate(ACTIVE):
            if db.get(lens.Applicant, acct) or db.get(lens.PendingApplication, acct):
                print("skip", acct, "(already exists)"); continue
            ap, rk, _ = evaluate(name, prof, rate)
            row = lens.Applicant(bank_account=acct, name=name, interest_rate=rate, **prof,
                                 created_at=now - timedelta(days=6 - i))
            if analysed:   # an unanalysed loan keeps empty risk fields, so "Analyze" can be clicked live
                row.risk_level, row.risk_probability, row.risk_description = rk["level"], rk["probability"], rk["description"]
            db.add(row)
            db.add(lens.DecisionLog(
                bank_account=acct, name=name, loan_amount=prof["loan_amount"], decision="approved",
                approval_probability=ap["approval_probability"], risk_level=rk["level"], reason=note,
                decided_by=lens.DEFAULT_MANAGER_USERNAME, decided_at=now - timedelta(days=6 - i)))

        for acct, name, repaid in PREVIOUS:
            if not db.get(lens.PreviousCustomer, acct):
                db.add(lens.PreviousCustomer(bank_account=acct, name=name, loans_repaid=repaid,
                                             first_repaid_at=now - timedelta(days=90), last_repaid_at=now - timedelta(days=20)))

        for j, (acct, name, amount, reason) in enumerate(REJECTED):
            db.add(lens.DecisionLog(
                bank_account=acct, name=name, loan_amount=amount, decision="rejected",
                approval_probability=88.0, risk_level="high", reason=reason,
                decided_by=lens.DEFAULT_MANAGER_USERNAME, decided_at=now - timedelta(days=4 - j)))
        db.commit()
    print("Demo data added. Pending:", len(PENDING), "| active loans:", len(ACTIVE),
          "| returning customers:", len(PREVIOUS), "| decisions:", len(ACTIVE) + len(REJECTED))


if __name__ == "__main__":
    args = set(sys.argv[1:])
    if "--dry-run" in args:
        dry_run()
    else:
        seed(reset="--reset" in args)
