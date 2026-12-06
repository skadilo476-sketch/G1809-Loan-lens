/* =========================================================
   LoanLens – manager.js
   Pending queue (approve / reject) + recent decisions.
   Every request carries the manager's login token (see auth.js).
   ========================================================= */
LL.requireLogin();

const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Number(n).toLocaleString('en-IN');
const rs = n => (n < 0 ? '−' : '') + '₹' + Math.abs(Math.round(n)).toLocaleString('en-IN');   // handles negative profit
const levelLabel = l => ({ low: 'Low Risk', medium: 'Medium Risk', high: 'High Risk' }[l]);
const nameOf = a => a.name && a.name.trim() ? a.name : `Applicant ${a.bank_account || a.id}`;
const initials = a => nameOf(a).split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const fmtDate = iso => iso
  ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '—';

function formatValue(f, v) {
  if (v === undefined || v === null || v === '') return '—';
  if (f.fmt === 'currency') return money(v);
  if (f.fmt === 'percent') return v + '%';
  return v;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3000);
}

let pending = [];
let decisions = { approved: 0, rejected: 0, recent: [] };
let decisionCtx = null;   // { action: 'approve' | 'reject', a }

/* ---------- load + render ---------- */
async function load() {
  try {
    const [p, d] = await Promise.all([LL.request('/pending'), LL.request('/decisions')]);
    pending = p.map(a => ({ ...a, id: String(a.id) }));
    decisions = d;
  } catch (e) {
    toast(e.message || 'Could not load applications.');
  }
  render();
  loadPortfolio();
}

function pendingRow(a) {
  const id = esc(a.id);
  return `
  <tr>
    <td><div class="applicant-cell"><div class="avatar">${esc(initials(a))}</div>
      <div><div class="applicant-name">${esc(nameOf(a))}</div>
      <div class="applicant-id">${id} · ${esc(fmtDate(a.submitted_at))}</div></div></div></td>
    <td class="amount">${money(a.loan_amount)}</td>
    <td class="term">${esc(a.loan_term)} months</td>
    <td><div class="eval">
      <span class="pill approved">● Approval ${esc(a.approval_probability)}%</span>
      <span class="pill ${esc(a.risk.level)}">● ${levelLabel(a.risk.level)} · ${esc(a.risk.probability)}%</span>
      ${profitPill(a.risk)}
    </div></td>
    <td><div class="actions">
      <button class="action-btn details" data-action="details" data-id="${id}">Details</button>
      <button class="action-btn approve" data-action="approve" data-id="${id}">Approve</button>
      <button class="action-btn reject" data-action="reject" data-id="${id}">Reject</button>
    </div></td>
  </tr>`;
}

function historyRow(r) {
  const who = { name: r.name, bank_account: r.bank_account };
  return `
  <tr>
    <td><div class="applicant-cell"><div class="avatar">${esc(initials(who))}</div>
      <div><div class="applicant-name">${esc(nameOf(who))}</div><div class="applicant-id">${esc(r.bank_account)}</div></div></div></td>
    <td class="amount">${money(r.loan_amount)}</td>
    <td><span class="pill ${esc(r.decision)}">● ${r.decision === 'approved' ? 'Approved' : 'Rejected'}</span></td>
    <td>${esc(r.decided_by)}</td>
    <td class="term">${esc(fmtDate(r.decided_at))}</td>
    <td class="reason-cell">${esc(r.reason || '—')}</td>
  </tr>`;
}

function render() {
  $('statPending').textContent = pending.length;
  $('statApproved').textContent = decisions.approved;
  $('statRejected').textContent = decisions.rejected;

  $('pendingRows').innerHTML = pending.length
    ? pending.map(pendingRow).join('')
    : `<tr><td colspan="5" class="empty-cell">No applications are waiting for review.</td></tr>`;
  $('pendingNote').textContent = `${pending.length} application${pending.length === 1 ? '' : 's'} awaiting a decision.`;

  $('historyRows').innerHTML = decisions.recent.length
    ? decisions.recent.map(historyRow).join('')
    : `<tr><td colspan="6" class="empty-cell">No decisions yet.</td></tr>`;

  const who = LL.name();
  if (who) $('welcomeText').textContent =
    `Welcome, ${who}. Review applications the model has approved. Approving moves the applicant into active loans; rejecting removes the application.`;
}

/* ---------- table buttons ---------- */
$('pendingRows').addEventListener('click', e => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const a = pending.find(x => x.id === btn.dataset.id);
  if (!a) return;
  if (btn.dataset.action === 'details') openDrawer(a);
  else openDecision(btn.dataset.action, a);
});

/* ---------- details drawer ---------- */
function openDrawer(a) {
  $('drawerName').textContent = nameOf(a);
  $('drawerId').textContent = `Bank account ${a.id}`;

  let html = FIELD_GROUPS.map(g => `
    <div class="detail-group-title">${g.title}</div>
    ${g.fields.filter(f => f.name !== 'name').map(f =>
      `<div class="detail-item"><span>${f.label}</span><strong>${esc(formatValue(f, a[f.name]))}</strong></div>`).join('')}
  `).join('');

  html += `<div class="detail-group-title">MODEL EVALUATION</div>
    <div class="detail-item"><span>Loan approval model</span><strong>Likely approved (${esc(a.approval_probability)}%)</strong></div>
    <div class="detail-item"><span>Default risk model</span><strong>${levelLabel(a.risk.level)} (${esc(a.risk.probability)}%)</strong></div>
    ${a.risk.expected_profit == null ? '' : `<div class="detail-item"><span>Estimated profit over loan term</span><strong style="color:${a.risk.expected_profit >= 0 ? '#238653' : '#c03d46'}">${rs(a.risk.expected_profit)}</strong></div>
    <div class="detail-item"><span>Interest rate used</span><strong>${esc(a.risk.rate)}% (${esc(a.risk.rate_kind)} rate)</strong></div>`}
    <div class="detail-item"><span>Submitted</span><strong>${esc(fmtDate(a.submitted_at))}</strong></div>
    <p class="drawer-disclaimer">Model results support the decision; the final approval is yours.</p>`;

  $('drawerContent').innerHTML = html;
  $('drawerOverlay').classList.add('open');
  $('detailsDrawer').classList.add('open');
  $('detailsDrawer').setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  $('drawerOverlay').classList.remove('open');
  $('detailsDrawer').classList.remove('open');
  $('detailsDrawer').setAttribute('aria-hidden', 'true');
}
$('closeDrawer').addEventListener('click', closeDrawer);
$('drawerOverlay').addEventListener('click', closeDrawer);

/* ---------- approve / reject ---------- */
function openDecision(action, a) {
  decisionCtx = { action, a };
  const approve = action === 'approve';
  $('decisionTitle').textContent = approve ? 'Approve this loan?' : 'Reject this application?';
  $('decisionText').textContent = approve
    ? `${nameOf(a)} will be added to active loans for ${money(a.loan_amount)} at ${a.interest_rate}% interest.`
    : `${nameOf(a)}'s application will be removed from the queue. This cannot be undone.`;
  $('reasonField').hidden = approve;
  $('reasonInput').value = '';
  const btn = $('confirmDecision');
  btn.textContent = approve ? 'Approve loan' : 'Reject application';
  btn.className = 'action-btn ' + (approve ? 'approve-solid' : 'reject-solid');
  setupRatePanel(approve, a);
  $('decisionOverlay').hidden = false;
}

function closeDecision() {
  $('decisionOverlay').hidden = true;
  decisionCtx = null;
}

$('confirmDecision').addEventListener('click', async () => {
  if (!decisionCtx) return;
  const { action, a } = decisionCtx;
  const btn = $('confirmDecision');
  btn.disabled = true;
  try {
    await LL.request(`/pending/${encodeURIComponent(a.id)}/${action}`, {
      method: 'POST',
      body: JSON.stringify(action === 'reject' ? { reason: $('reasonInput').value.trim() } : (chosenRate() === null ? {} : { interest_rate: chosenRate() }))
    });
    closeDecision();
    toast(action === 'approve'
      ? `${nameOf(a)} approved and added to active loans.`
      : `${nameOf(a)} rejected.`);
    await load();
  } catch (err) {
    toast(err.message || 'Something went wrong. Please try again.');
  } finally {
    btn.disabled = false;
  }
});
$('cancelDecision').addEventListener('click', closeDecision);
$('decisionOverlay').addEventListener('click', e => { if (e.target === $('decisionOverlay')) closeDecision(); });

/* ---------- misc ---------- */
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  closeDrawer(); closeDecision();
});
$('mobileMenu').addEventListener('click', () => $('navLinks').classList.toggle('show'));

/* ---------- tabs + model analysis ---------- */
const tabBtns = document.querySelectorAll('.tab-btn');
let analysisLoaded = false;
tabBtns.forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

function showTab(name) {
  tabBtns.forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on);
  });
  $('tabReview').hidden = name !== 'review';
  $('tabAnalysis').hidden = name !== 'analysis';
  if (name === 'analysis' && !analysisLoaded) loadAnalysis();
}

async function loadAnalysis() {
  try {
    $('analysisBody').innerHTML = analysisHTML(await LL.request('/analysis'));
    analysisLoaded = true;
  } catch (e) {
    $('analysisBody').innerHTML = `<p class="empty-state">${esc(e.message)}</p>`;
  }
}

const pct = v => (v * 100).toFixed(1) + '%';

function curveSVG(points, thr) {
  const W = 320, H = 120, xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const y0 = Math.min(...ys), y1 = Math.max(...ys), x0 = xs[0], x1 = xs[xs.length - 1];
  const X = t => 10 + (t - x0) / (x1 - x0) * (W - 20);
  const Y = c => H - 10 - (c - y0) / ((y1 - y0) || 1) * (H - 20);
  return `<svg viewBox="0 0 ${W} ${H}" class="curve" role="img" aria-label="Cost against threshold">
    <polyline fill="none" stroke="#7829df" stroke-width="2" points="${points.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}"/>
    <line x1="${X(thr)}" x2="${X(thr)}" y1="6" y2="${H - 6}" stroke="#c03d46" stroke-dasharray="4"/></svg>`;
}

function stageHTML(s) {
  const max = Math.max(...s.features.map(f => f.value)) || 1;
  const bars = s.features.map(f => `<div class="bar-row"><span class="bar-name">${esc(f.name)}</span>
    <div class="bar-track"><div class="bar-fill" style="width:${(f.value / max * 100).toFixed(0)}%"></div></div>
    <span class="bar-val">${f.value.toFixed(3)}</span></div>`).join('');
  const best = Math.min(...s.strategies.map(r => r.cost));
  const strat = s.strategies.map(r => `<tr class="${r.cost === best ? 'best' : ''}"><td>${esc(r.name)}</td>
    <td>${pct(r.acc)}</td><td>${r.fp}</td><td>${r.fn}</td><td>${r.cost.toFixed(3)}</td></tr>`).join('');
  const groups = s.groups.map(g => `<tr><td>${esc(g.variable)}</td><td>${pct(g.err_min)} – ${pct(g.err_max)}</td>
    <td>${pct(g.gap_fp)}</td><td>${pct(g.gap_fn)}</td>
    <td><span class="pill ${g.sig === 'YES' ? 'high' : 'low'}">${g.sig === 'YES' ? 'Difference found' : 'No significant difference'}</span></td></tr>`).join('');
  return `<section class="applicants-section analysis-card">
    <div class="section-top"><div><h2>${esc(s.title)}</h2><p>${esc(s.purpose)}</p></div></div>
    <div class="kpi-grid">
      <div class="kpi"><span>Model</span><strong>${esc(s.model)}</strong></div>
      <div class="kpi"><span>Test accuracy</span><strong>${pct(s.accuracy)}</strong></div>
      <div class="kpi"><span>ROC-AUC</span><strong>${s.auc.toFixed(2)}</strong></div>
      <div class="kpi"><span>Decision threshold</span><strong>${s.threshold}</strong></div>
    </div>
    <div class="analysis-body">
      <h3>Influential features</h3><p class="hint">Drop in ROC-AUC when the input is shuffled (bigger = more influential).</p>${bars}
      <h3>Cost framework</h3><p class="hint">Costs: ${esc(s.costs)}. Threshold chosen to minimise total cost on validation data (red line).</p>
      ${curveSVG(s.curve, s.threshold)}
      <div class="table-wrap"><table class="mini"><thead><tr><th>STRATEGY (TEST SET)</th><th>ACCURACY</th><th>${esc(s.labels.fp.replace(' gap', 's').toUpperCase())}</th><th>${esc(s.labels.fn.replace(' gap', 's').toUpperCase())}</th><th>COST / PERSON</th></tr></thead><tbody>${strat}</tbody></table></div>
      <h3>Do errors differ across groups?</h3><p class="hint">Gaps are the largest difference between groups in that error rate; tested with chi-square, Bonferroni-corrected.</p>
      <div class="table-wrap"><table class="mini"><thead><tr><th>GROUP VARIABLE</th><th>OVERALL ERROR RANGE</th><th>${esc(s.labels.fp.toUpperCase())}</th><th>${esc(s.labels.fn.toUpperCase())}</th><th>RESULT</th></tr></thead><tbody>${groups}</tbody></table></div>
    </div></section>`;
}

function analysisHTML(d) {
  return `<p class="analysis-intro">${esc(d.intro)}</p>${d.stages.map(stageHTML).join('')}
    <section class="note-box"><strong>Limitations</strong><ul>${d.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></section>`;
}

/* ---------- expected profit: portfolio summary, review hint, manager rate cut ---------- */
async function loadPortfolio() {
  try { renderPortfolio(await LL.request('/portfolio')); } catch { /* summary is optional */ }
}

function portfolioHTML(d) {
  const card = (cls, icon, label, value) =>
    `<article class="stat-card"><div class="stat-icon ${cls}">${icon}</div><div><p>${label}</p><strong>${value}</strong></div></article>`;
  const rows = d.riskiest.map(r => `<tr>
    <td><div class="applicant-name">${esc(r.name || 'Applicant ' + r.id)}</div><div class="applicant-id">${esc(r.id)}</div></td>
    <td class="amount">${money(r.loan_amount)}</td>
    <td><span class="pill ${esc(r.level)}">● ${levelLabel(r.level)} · ${esc(r.probability)}%</span></td>
    <td style="font-weight:700;color:${r.expected_profit >= 0 ? '#238653' : '#c03d46'}">${rs(r.expected_profit)}</td></tr>`).join('');
  const hint = d.pending_negative
    ? `<p class="hint" style="margin:0 25px 16px;color:#a76c11;background:#fff8ea;border-radius:9px;padding:10px 12px">
        ${d.pending_negative} pending application${d.pending_negative === 1 ? ' is' : 's are'} approved by the model but expected to lose money. Consider manual review.</p>` : '';
  const body = d.loans ? `
    <div class="stats-grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));padding:0 25px;margin-bottom:20px">
      ${card('purple', '▣', 'Total money lent', rs(d.total_lent))}
      ${card('amber', '◷', 'Expected loss on defaults', rs(d.total_expected_loss))}
      ${card(d.total_expected_profit >= 0 ? 'green' : 'red', '₹', 'Total expected profit', rs(d.total_expected_profit))}
      ${card('red', '!', 'Active loans expected to lose money', d.loans_at_loss)}
    </div>${hint}
    <div class="table-wrap"><table class="mini"><thead><tr><th>5 RISKIEST ACTIVE LOANS</th><th>AMOUNT</th><th>DEFAULT RISK</th><th>EXPECTED PROFIT</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `${hint}<p class="empty-state" style="padding:20px">No active loans yet.</p>`;
  return `<div class="section-top"><div><h2>Portfolio summary</h2>
    <p>All ${d.loans} active loan${d.loans === 1 ? '' : 's'}, including ones not analysed yet. Estimates only: simple interest and an assumed loss on default.</p></div></div>${body}`;
}

function renderPortfolio(d) {
  let box = $('portfolioBox');
  if (!box) {
    box = document.createElement('section');
    box.id = 'portfolioBox';
    box.className = 'applicants-section';
    box.style.marginBottom = '28px';
    $('tabReview').prepend(box);
  }
  box.innerHTML = portfolioHTML(d);
}

/* Manager rate cut: what-if table inside the Approve dialog */
let rateReq = 0;
const chosenRate = () => {
  const r = document.querySelector('#ratePanel input[name="rateChoice"]:checked');
  return r ? Number(r.value) : null;
};

function rateOptionsHTML(o) {
  const can = o.options.length > 1;
  const rows = o.options.map(x => `<label style="display:grid;grid-template-columns:${can ? '24px ' : ''}1fr 1fr 1fr 1.3fr;gap:8px;align-items:center;padding:9px 10px;border:1px solid #f0edf4;border-radius:9px;margin-top:6px;font-size:12px;cursor:${can ? 'pointer' : 'default'}">
    ${can ? `<input type="radio" name="rateChoice" value="${x.rate}"${x.rate === o.quoted_rate ? ' checked' : ''}>` : ''}
    <strong>${x.rate}%${x.rate === o.quoted_rate ? ' (quoted)' : ''}</strong><span>${x.default_prob}% default</span>
    <strong style="color:${x.expected_profit >= 0 ? '#238653' : '#c03d46'}">${rs(x.expected_profit)}</strong>
    <span>breaks even at ${x.break_even_prob}%</span></label>`).join('');
  return `<div style="margin-top:14px"><span class="result-label">WHAT-IF: INTEREST RATE &rarr; EXPECTED PROFIT</span>${rows}
    <p class="hint" style="margin-top:10px">${can
      ? `You can lower the quoted rate to reward a trusted customer (lowest allowed: ${o.min_rate}%). The server re-checks the default risk at the chosen rate.`
      : (o.fixed ? `Returning customers keep a fixed rate (${o.min_rate}%); it cannot be changed.` : `Already at the lowest allowed rate (${o.min_rate}%).`)} Estimate based on simple interest and an assumed loss on default. Decision support only.</p></div>`;
}

async function setupRatePanel(approve, a) {
  let panel = $('ratePanel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'ratePanel';
    $('decisionText').after(panel);
    panel.addEventListener('change', () => {
      const r = chosenRate();
      if (r !== null && decisionCtx) $('decisionText').textContent =
        `${nameOf(decisionCtx.a)} will be added to active loans for ${money(decisionCtx.a.loan_amount)} at ${r}% interest.`;
    });
  }
  document.querySelector('#decisionOverlay .modal').style.width = approve ? 'min(600px,100%)' : '';
  panel.hidden = !approve;
  panel.innerHTML = '';
  if (!approve) return;
  const mine = ++rateReq;
  panel.innerHTML = '<p class="hint" style="margin-top:12px">Loading profit what-if…</p>';
  try {
    const o = await LL.request(`/pending/${encodeURIComponent(a.id)}/rate-options`);
    if (mine === rateReq && decisionCtx) panel.innerHTML = rateOptionsHTML(o);
  } catch { if (mine === rateReq) panel.innerHTML = ''; }   // approving still works at the quoted rate
}

/* Pill shown on every pending row: expected profit, red with a review hint when it is negative */
function profitPill(r) {
  if (!r || r.expected_profit == null) return '';
  return r.expected_profit < 0
    ? `<span class="pill high">▲ Expected loss ${rs(r.expected_profit)} · review manually</span>`
    : `<span class="pill low">● Expected profit ${rs(r.expected_profit)}</span>`;
}

if (location.hash === '#analysis') showTab('analysis');

load();
