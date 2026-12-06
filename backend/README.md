# LoanLens – setup

## Folder layout
```
loanlens/
├── backend/
│   ├── main.py
│   ├── requirements.txt
│   └── models/
│       ├── Loan_Model.pkl                 (random forest – risk)
│       └── loan_approval_model.joblib     (logistic regression – approval)
└── frontend/
    ├── index.html
    ├── applicant.html  applicant.js        (step 1: personal details + loan check)
    ├── approval.html   approval.js  approval.css   (step 2: full application)
    ├── risk.html       risk.js      risk.css       (CRUD + risk analysis)
    ├── flow.css                              (shared popup/result styles)
    └── loan_image.webp
```

## One-time setup
1. MySQL:  `CREATE DATABASE loanlens;`
2. In `main.py` set your password in `DATABASE_URL`.
3. `pip install -r requirements.txt`  (use the same scikit-learn version you trained with)
4. If you had an older `applicants` table:  `DROP TABLE applicants;`  (tables are created automatically)

## Run
- Backend:  `cd backend && uvicorn main:app --reload`   (API docs: http://127.0.0.1:8000/docs)
- Frontend: `cd frontend && python -m http.server 5500`  then open http://127.0.0.1:5500/applicant.html

## Flow
1. applicant.html  -> enter personal details + bank account
   - account NOT in table `applicants` -> goes to approval.html (details prefilled)
   - account exists -> popup: pending loan amount, payment mode, amount; exact match clears the loan
2. approval.html   -> both models run; approved applicants are saved in `applicants`
3. risk.html       -> list / view / edit / delete applicants, run risk analysis

## Links to update
Point the "Loan Approval" link in index.html and risk.html (and any home-page button) to applicant.html.
