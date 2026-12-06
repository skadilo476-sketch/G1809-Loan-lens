/* =========================================================
   LoanLens – fields.js
   Field list shared by the Risk page (details + edit form) and the Manager page (details).
   ========================================================= */
const FIELD_GROUPS = [
  { title: 'PERSONAL PROFILE', fields: [
    { name: 'name', label: 'Applicant name', type: 'text' },
    { name: 'age', label: 'Age', type: 'number', min: 21, max: 65, step: 1 },
    { name: 'education', label: 'Education', type: 'select', options: ['High School', "Bachelor's", "Master's", 'PhD'] },
    { name: 'employment_type', label: 'Employment type', type: 'select', options: ['Full-time', 'Part-time', 'Self-employed', 'Unemployed'] },
    { name: 'marital_status', label: 'Marital status', type: 'select', options: ['Single', 'Married', 'Divorced'] },
    { name: 'dependents', label: 'Dependents', type: 'number', min: 0, max: 5, step: 1 }
  ]},
  { title: 'FINANCIAL INFORMATION', fields: [
    { name: 'income', label: 'Annual income', type: 'number', min: 100000, max: 2000000, step: 'any', fmt: 'currency' },
    { name: 'cibil_score', label: 'CIBIL score', type: 'number', min: 300, max: 900, step: 1 },
    { name: 'months_employed', label: 'Months employed', type: 'number', min: 0, max: 480, step: 1 },
    { name: 'num_credit_lines', label: 'Credit lines', type: 'number', min: 1, max: 8, step: 1 },
    { name: 'interest_rate', label: 'Interest rate (fixed)', type: 'number', min: 0, step: 'any', fmt: 'percent', readonly: true },
    { name: 'dti_ratio', label: 'Debt-to-income ratio', type: 'number', min: 0, max: 0.75, step: 'any' }
  ]},
  { title: 'LOAN DETAILS', fields: [
    { name: 'loan_amount', label: 'Loan amount', type: 'number', min: 30000, max: 1000000, step: 'any', fmt: 'currency' },
    { name: 'loan_term', label: 'Loan term (months)', type: 'number', min: 12, max: 60, step: 1 },
    { name: 'loan_purpose', label: 'Loan purpose', type: 'select', options: ['Home', 'Auto', 'Education', 'Business', 'Other'] }
  ]},
  { title: 'ASSET INFORMATION', fields: [
    { name: 'residential_assets_value', label: 'Residential assets', type: 'number', min: 0, step: 'any', fmt: 'currency' },
    { name: 'commercial_assets_value', label: 'Commercial assets', type: 'number', min: 0, step: 'any', fmt: 'currency' },
    { name: 'luxury_assets_value', label: 'Luxury assets', type: 'number', min: 0, step: 'any', fmt: 'currency' },
    { name: 'bank_asset_value', label: 'Bank assets', type: 'number', min: 0, step: 'any', fmt: 'currency' }
  ]},
  { title: 'ADDITIONAL INFORMATION', fields: [
    { name: 'has_mortgage', label: 'Has mortgage', type: 'select', options: ['Yes', 'No'] },
    { name: 'has_cosigner', label: 'Has co-signer', type: 'select', options: ['Yes', 'No'] }
  ]}
];
