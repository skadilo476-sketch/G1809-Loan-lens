/* =========================================================
   LoanLens – applicant.js  (step 1: personal details + loan check)
   ========================================================= */

const API = '/api';
const STORAGE_KEY = 'loanlens_applicant';   // read by approval.js to prefill the long form

const $ = id => document.getElementById(id);
const money = n => '₹' + Number(n).toLocaleString('en-IN');

const form = $('applicantForm');
let pending = null;   // { data, info } while the repayment popup is open

/* ---------- helpers ---------- */
async function post(path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error('Cannot reach the server. Is FastAPI running?');
  }
  let payload = null;
  try { payload = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    const d = payload && payload.detail;
    throw new Error(typeof d === 'string' ? d : 'Please check the details you entered.');
  }
  return payload;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2800);
}

function showError(el, msg) { el.textContent = msg; el.hidden = false; }
function hideError(el) { el.hidden = true; }

function collect() {
  const fd = new FormData(form);
  return {
    name: String(fd.get('name')).trim(),
    bank_account: String(fd.get('bank_account')).trim(),
    age: Number(fd.get('age')),
    education: fd.get('education'),
    employment_type: fd.get('employment_type'),
    marital_status: fd.get('marital_status'),
    dependents: Number(fd.get('dependents'))
  };
}

function proceed(data) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  window.location.href = 'approval.html';
}

/* ---------- submit: does this account already have a loan? ---------- */
form.addEventListener('submit', async e => {
  e.preventDefault();
  hideError($('formError'));

  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }

  const data = collect();
  const btn = $('continueBtn');
  btn.disabled = true;

  try {
    const info = await post('/customers/check', { bank_account: data.bank_account });
    if (info.status === 'active') {
      openRepay(data, info);                       // has a loan: must repay first
    } else if (info.status === 'pending') {
      showError($('formError'),
        'An application for this bank account is already waiting for the bank manager to review it. ' +
        'Please wait for the decision before applying again.');
    } else if (info.status === 'returning') {
      const n = info.loans_repaid;
      toast(`Welcome back! ${n} loan${n === 1 ? '' : 's'} repaid, so the returning-customer rate applies.`);
      setTimeout(() => proceed(data), 1300);
    } else {
      proceed(data);                               // new customer: go to the loan application
    }
  } catch (err) {
    showError($('formError'), err.message);
  } finally {
    btn.disabled = false;
  }
});

/* ---------- repayment popup ---------- */
function openRepay(data, info) {
  pending = { data, info };
  const who = info.name && info.name.trim() ? info.name : 'This account';
  $('repayText').textContent =
    `${who} (account ${data.bank_account}) already has an active loan. ` +
    `Clear the pending amount below to apply for a new loan.`;
  $('pendingAmount').textContent = money(info.loan_amount);
  $('repayForm').reset();
  hideError($('repayError'));
  $('repayOverlay').hidden = false;
}

function closeRepay() {
  $('repayOverlay').hidden = true;
  pending = null;
}

$('repayForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!pending) return;
  hideError($('repayError'));

  const fd = new FormData(e.target);
  const btn = $('payBtn');
  btn.disabled = true;
  btn.textContent = 'Processing…';

  try {
    await post('/customers/repay', {
      bank_account: pending.data.bank_account,
      amount: Number(fd.get('amount')),
      mode: fd.get('mode')
    });
    const data = pending.data;
    closeRepay();
    toast('Loan cleared. Opening your application…');
    setTimeout(() => proceed(data), 900);
  } catch (err) {
    showError($('repayError'), err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Pay & continue';
  }
});

$('closeRepay').addEventListener('click', closeRepay);
$('cancelRepay').addEventListener('click', closeRepay);
$('repayOverlay').addEventListener('click', e => { if (e.target === $('repayOverlay')) closeRepay(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('repayOverlay').hidden) closeRepay(); });
