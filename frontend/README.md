# LoanLens – setup and guide

## Folder layout
```
loanlens/
├── backend/
│   ├── main.py
│   ├── create_manager.py
│   ├── requirements.txt
│   ├── schema.sql                     (optional – tables are created automatically)
│   └── models/
│       ├── Loan_Model.pkl                 (random forest – risk)
│       └── loan_approval_model.joblib     (logistic regression – approval)
└── frontend/
    ├── index.html   style.css
    ├── applicant.html  applicant.js      step 1: personal details + loan check
    ├── approval.html   approval.js       step 2: full application
    ├── login.html      login.js          manager login
    ├── manager.html    manager.js        pending applications: approve / reject
    ├── risk.html       risk.js           active loans: view / edit / close / analyze
    ├── auth.js  fields.js                shared helpers
    ├── approval.css  flow.css  risk.css  manager.css
    └── loan_image.webp
```

## One-time setup
1. MySQL:  `CREATE DATABASE loanlens;`
2. In `main.py` set your MySQL password in `DATABASE_URL`.
3. `pip install -r requirements.txt`  (same scikit-learn version the models were trained with)
4. Start the backend once:  `cd backend && uvicorn main:app --reload`
   - Missing tables are created automatically. Your existing `applicants` table keeps working.
   - New tables: `pending_applications`, `managers`, `decision_log`, `previous_customers`.
5. Create the first manager (stop nothing – open a second terminal):  `cd backend && python create_manager.py`
6. Change `LOANLENS_SECRET` (top of `main.py`, or an environment variable) before you submit the project.

## Run
- Backend:  `cd backend && uvicorn main:app --reload`   (API docs: http://127.0.0.1:8000/docs)
- Frontend: `cd frontend && python -m http.server 5500`  ->  http://127.0.0.1:5500/index.html

## How it works
**Employee side (no login):** applicant.html -> approval.html
1. Enter personal details + bank account. The server answers with one of four statuses:
   - **active**: the account has a loan -> repayment popup. The exact pending amount clears it, the customer
     moves to `previous_customers` (count + 1), then the application form opens.
   - **pending**: an application is already waiting for the manager -> message, cannot apply again.
   - **returning**: repaid a loan before -> application form with the **14%** interest rate.
   - **new**: application form with the **18%** interest rate.
2. Both ML models evaluate the application. If the approval model says no, nothing is stored.
   If it says yes, the application goes to `pending_applications`.

**Manager side (login required):** login.html -> manager.html / risk.html
- **manager.html**: pending applications with both model results, a Details view, and **Approve / Reject**.
  - Approve -> the row moves to `applicants` (active loans) and is written to `decision_log`.
  - Reject -> the row is removed and written to `decision_log` with an optional reason.
- **risk.html**: active loans. View, edit, analyze (random forest). The delete button **closes the loan**:
  the customer moves to `previous_customers` and their count goes up by 1.

## Tables
| Table | Purpose |
|---|---|
| applicants | active loans approved by a manager (primary key: bank_account) |
| pending_applications | model-approved, waiting for the manager |
| managers | login accounts (password hash, lockout counters) |
| decision_log | every approve / reject: who, when, model results, reason |
| previous_customers | customers who finished a loan + how many (gets the 14% rate) |

## Security notes
- Passwords are stored hashed (PBKDF2-SHA256 with a random salt), never in plain text.
- Login returns a signed token that expires after 30 minutes; it is kept in `sessionStorage`, so closing the tab logs out.
- The server checks the token on every manager endpoint (pending, decisions, applicants, risk). Hiding a page link is not what protects the data.
- 5 wrong passwords in a row lock that account for 5 minutes.
- There is no public sign-up. Managers are created with `create_manager.py`.
- This is built for a college project on localhost. For a real deployment you would add HTTPS and restrict CORS.

## Where to extend
- Interest rates: `get_interest_rate()` in `main.py`.
- Risk levels: `MEDIUM_RATIO` in `main.py`.
