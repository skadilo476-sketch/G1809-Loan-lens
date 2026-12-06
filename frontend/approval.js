/* =========================================================
   LoanLens – approval.js  (step 2: full application + both ML models)
   ========================================================= */

const API = '/api';
const STORAGE_KEY = 'loanlens_applicant';

const loanForm = document.getElementById('loanForm');
const resultPanel = document.getElementById('resultPanel');
const closeResult = document.getElementById('closeResult');
const resetForm = document.getElementById('resetForm');
const submitBtn = document.getElementById('submitBtn');

const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const levelLabel = l => ({ low: 'Low Risk', medium: 'Medium Risk', high: 'High Risk' }[l]);

/* ---------- guard + prefill from step 1 ---------- */
let saved = null;
try { saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null'); } catch { /* ignore */ }

if (!saved || !saved.bank_account) {
  // user skipped step 1: send them back
  window.location.replace('applicant.html');
} else {
  Object.entries(saved).forEach(([key, value]) => {
    const field = loanForm.elements[key];
    if (field) field.value = value;
  });

  // Show the interest rate the server will assign (falls back to the 18 in the HTML)
  fetch(`${API}/interest-rate/${encodeURIComponent(saved.bank_account)}`)
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (!d || d.rate == null) return;
      const field = loanForm.elements['interest_rate'];
      field.value = d.rate;
      if (d.returning && !field.parentElement.querySelector('.rate-note')) {
        field.parentElement.insertAdjacentHTML('beforeend', '<span class="rate-note">Returning-customer rate applied</span>');
      }
    })
    .catch(() => { /* keep default */ });
}

/* ---------- show results ---------- */
function showPanel(title, message, isError = false) {
  $('resultTitle').textContent = title;
  const p = $('resultMessage');
  p.textContent = message;
  p.classList.toggle('error-text', isError);
  resultPanel.hidden = false;
  resultPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function showResult(r) {
  if (r.submitted_for_review) {
    showPanel('Sent for manager review',
      'The model assessment is positive. The application has been sent to the bank manager, who makes the final decision.');
  } else {
    showPanel('Loan not approved',
      'Based on the submitted profile, this applicant is unlikely to be approved for the requested loan.');
  }

  $('resultDetails').innerHTML = `
    <div class="result-tile">
      <span class="tile-label">MODEL ELIGIBILITY</span>
      <span class="status-badge ${r.approved ? 'approved' : 'rejected'}">● ${r.approved ? 'Likely approved' : 'Not approved'}</span>
      <span class="tile-value">${esc(r.approval_probability)}% approval probability</span>
    </div>
    <div class="result-tile">
      <span class="tile-label">REPAYMENT DEFAULT RISK</span>
      <span class="status-badge ${esc(r.risk.level)}">● ${levelLabel(r.risk.level)}</span>
      <span class="tile-value">${esc(r.risk.probability)}% default probability</span>
    </div>`;

  $('resultFoot').innerHTML = r.submitted_for_review
    ? `Interest rate offered: <strong>${esc(r.interest_rate)}%</strong> per year. The loan starts once the manager approves it.`
    : 'The model did not approve this application, so it was not sent for review. You can adjust the details and evaluate again.';
}

/* ---------- submit ---------- */
loanForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!loanForm.checkValidity()) { loanForm.reportValidity(); return; }

  const payload = {};
  for (const el of loanForm.elements) {
    if (!el.name) continue;
    payload[el.name] = el.type === 'number' ? Number(el.value) : el.value.trim();
  }

  submitBtn.disabled = true;
  const originalHTML = submitBtn.innerHTML;
  submitBtn.textContent = 'Evaluating…';
  $('resultDetails').innerHTML = '';
  $('resultFoot').textContent = '';

  try {
    let res;
    try {
      res = await fetch(`${API}/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch {
      throw new Error('Cannot reach the server. Is FastAPI running?');
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const d = body && body.detail;
      throw new Error(typeof d === 'string' ? d : 'Some values are invalid. Please review the form.');
    }
    showResult(body);
    if (body.submitted_for_review) sessionStorage.removeItem(STORAGE_KEY);   // sent for review: start fresh next time
  } catch (err) {
    showPanel('Could not evaluate', err.message, true);
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = originalHTML;
  }
});

closeResult.addEventListener('click', () => resultPanel.hidden = true);

resetForm.addEventListener('click', () => {
  sessionStorage.removeItem(STORAGE_KEY);
  window.location.href = 'applicant.html';     // next applicant starts at step 1
});
