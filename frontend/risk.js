/* =========================================================
   LoanLens – risk.js
   Read / Update / Delete / Analyze, connected to FastAPI.
   ========================================================= */

LL.requireLogin();   // manager login required (see auth.js)

/* ---------- API layer (talks to FastAPI with the manager's token) ---------- */
const enc = encodeURIComponent;
const api = {
  list: async () => (await LL.request('/applicants')).map(a => ({ ...a, id: String(a.id) })),  // ids as strings everywhere in the UI
  update: (id, data) => LL.request(`/applicants/${enc(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: id => LL.request(`/applicants/${enc(id)}`, { method: 'DELETE' }),     // closes the loan
  analyze: id => LL.request(`/applicants/${enc(id)}/risk`, { method: 'POST' })  // random forest result
};

/* FIELD_GROUPS (details drawer + edit form) now lives in fields.js */

/* ---------- Helpers ---------- */
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Number(n).toLocaleString('en-IN');
const displayName = a => a.name && a.name.trim() ? a.name : `Applicant ${a.id}`;
const initials = a => displayName(a).split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const levelLabel = l => ({ low: 'Low Risk', medium: 'Medium Risk', high: 'High Risk' }[l]);

/* ---------- Expected profit (worked out by the server, see profit.py) ---------- */
const rupee = n => (n < 0 ? '−' : '') + '₹' + Math.abs(Math.round(n)).toLocaleString('en-IN');
const hasProfit = r => r && r.expected_profit !== null && r.expected_profit !== undefined;
const customerLabel = r => `${r.rate}% (${r.rate_kind} rate)`;
const PROFIT_CAPTION = 'Estimate based on simple interest and an assumed loss on default. Decision support only.';

function profitHTML(r) {
  if (!hasProfit(r)) return '';
  const good = r.expected_profit >= 0;
  return `<div class="result-description" style="flex-basis:100%;border-top:1px solid #eae1f7;padding-top:12px">
    <span class="result-label">EXPECTED PROFIT</span>
    <span class="risk-badge ${good ? 'low' : 'high'}" style="margin:0 10px">Estimated profit over loan term: ${rupee(r.expected_profit)}</span>
    <span>Rate ${esc(customerLabel(r))}. This loan loses money above a ${esc(r.break_even_prob)}% default chance.</span>
    <div style="margin-top:8px;font-size:11px">${PROFIT_CAPTION}</div></div>`;
}

function formatValue(f, v) {
  if (v === undefined || v === null || v === '') return '—';
  if (f.fmt === 'currency') return money(v);
  if (f.fmt === 'percent') return v + '%';
  return v;
}

let applicants = [];
let openResults = new Set();
let pendingDeleteId = null;
let editingId = null;

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2800);
}

/* ---------- Render ---------- */
async function load() {
  try {
    applicants = await api.list();
  } catch (e) {
    applicants = [];
    toast(e.message || 'Could not load applicants.');
  }
  render();
}

function render() {
  const analyzed = applicants.filter(a => a.risk).length;
  $('totalApplicants').textContent = applicants.length;
  $('analyzedCount').textContent = analyzed;
  $('pendingCount').textContent = applicants.length - analyzed;

  const q = $('searchInput').value.trim().toLowerCase();
  const shown = applicants.filter(a =>
    displayName(a).toLowerCase().includes(q) || String(a.id).toLowerCase().includes(q));

  $('applicantRows').innerHTML = shown.map(rowHTML).join('');

  const empty = $('emptyState');
  empty.hidden = shown.length > 0;
  if (!shown.length) {
    empty.innerHTML = applicants.length
      ? 'No applicants match your search.'
      : 'No active loans yet. Loans appear here after a manager approves an application.';
  }
  $('tableNote').textContent = `Showing ${shown.length} of ${applicants.length} applicant${applicants.length === 1 ? '' : 's'}.`;
}

function rowHTML(a) {
  const id = esc(a.id);
  const analyzed = !!a.risk;
  const assessment = analyzed
    ? `<span class="risk-badge ${a.risk.level}">● ${levelLabel(a.risk.level)}</span>`
    : `<span class="not-analyzed">Not analyzed</span>`;

  let html = `
  <tr>
    <td><div class="applicant-cell"><div class="avatar">${esc(initials(a))}</div>
      <div><div class="applicant-name">${esc(displayName(a))}</div><div class="applicant-id">${id}</div></div></div></td>
    <td class="amount">${money(a.loan_amount)}</td>
    <td class="term">${esc(a.loan_term)} months</td>
    <td>${assessment}</td>
    <td><div class="actions">
      <button class="action-btn details" data-action="details" data-id="${id}">Details</button>
      <button class="action-btn analyze" data-action="analyze" data-id="${id}">${analyzed ? 'View Analysis' : 'Analyze'}</button>
      <button class="icon-btn edit" data-action="edit" data-id="${id}" aria-label="Edit ${esc(displayName(a))}" title="Edit">
        <svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
      </button>
      <button class="icon-btn delete" data-action="delete" data-id="${id}" aria-label="Delete ${esc(displayName(a))}" title="Delete">
        <svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
      </button>
    </div></td>
  </tr>`;

  if (analyzed && openResults.has(a.id)) {
    html += `
  <tr class="result-row"><td colspan="5"><div class="result-panel">
    <span class="result-label">REPAYMENT RISK</span>
    <span class="risk-badge ${a.risk.level}">${levelLabel(a.risk.level)}</span>
    <span class="risk-percent">${esc(a.risk.probability)}% probability</span>
    <span class="result-description">${esc(a.risk.description)}</span>
    ${profitHTML(a.risk)}
  </div></td></tr>`;
  }
  return html;
}

/* ---------- Table click handling ---------- */
$('applicantRows').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const a = applicants.find(x => x.id === id);
  if (!a) return;

  switch (btn.dataset.action) {
    case 'details': openDrawer(a); break;
    case 'edit': openEdit(a); break;
    case 'delete': openDelete(a); break;
    case 'analyze':
      if (a.risk) {                       // already analyzed: toggle the result panel
        openResults.has(id) ? openResults.delete(id) : openResults.add(id);
        render();
        break;
      }
      btn.disabled = true;
      btn.textContent = 'Analyzing…';
      try {
        await api.analyze(id);            // FastAPI runs the random forest and saves the result
        openResults.add(id);
        await load();
      } catch (err) {
        toast(err.message || 'Analysis failed. Please try again.');
        btn.disabled = false;
        btn.textContent = 'Analyze';
      }
      break;
  }
});

$('searchInput').addEventListener('input', render);

/* ---------- READ: details drawer ---------- */
function openDrawer(a) {
  $('drawerName').textContent = displayName(a);
  $('drawerId').textContent = `Application ${a.id}`;

  let html = FIELD_GROUPS.map(g => `
    <div class="detail-group-title">${g.title}</div>
    ${g.fields.filter(f => f.name !== 'name').map(f =>
      `<div class="detail-item"><span>${f.label}</span><strong>${esc(formatValue(f, a[f.name]))}</strong></div>`).join('')}
  `).join('');

  html += `<div class="detail-group-title">RISK ASSESSMENT</div>` + (a.risk
    ? `<div class="detail-item"><span>Repayment risk</span><strong>${levelLabel(a.risk.level)} (${esc(a.risk.probability)}%)</strong></div>`
    : `<div class="detail-item"><span>Repayment risk</span><strong>Not analyzed</strong></div>`);

  if (a.risk && hasProfit(a.risk)) {
    const r = a.risk, color = r.expected_profit >= 0 ? '#238653' : '#c03d46';
    html += `<div class="detail-group-title">EXPECTED PROFIT</div>
      <div class="detail-item"><span>Estimated profit over loan term</span><strong style="color:${color}">${rupee(r.expected_profit)}</strong></div>
      <div class="detail-item"><span>Interest earned if repaid</span><strong>${rupee(r.interest_earned)}</strong></div>
      <div class="detail-item"><span>Assumed loss if it defaults</span><strong>${rupee(r.loss_on_default)}</strong></div>
      <div class="detail-item"><span>Interest rate used</span><strong>${esc(customerLabel(r))}</strong></div>
      <div class="detail-item"><span>Break-even default chance</span><strong>${esc(r.break_even_prob)}%</strong></div>
      <p class="drawer-disclaimer">${PROFIT_CAPTION}</p>`;
  }

  html += `<p class="drawer-disclaimer">These values are exactly as submitted on the loan application form. Predictions are intended for decision support only.</p>`;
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

/* ---------- UPDATE: edit modal ---------- */
function fieldHTML(f, value) {
  const v = esc(value ?? '');
  if (f.type === 'select') {
    return `<label>${f.label}<select name="${f.name}" required>
      <option value="">Select</option>
      ${f.options.map(o => `<option value="${esc(o)}"${o === value ? ' selected' : ''}>${esc(o)}</option>`).join('')}
    </select></label>`;
  }
  const attrs = ['min', 'max', 'step'].filter(k => f[k] !== undefined).map(k => `${k}="${f[k]}"`).join(' ');
  return `<label>${f.label}<input type="${f.type}" name="${f.name}" value="${v}" ${attrs}${f.readonly ? ' readonly' : ''} required></label>`;
}

function openEdit(a) {
  editingId = a.id;
  $('editTitle').textContent = `${displayName(a)} · ${a.id}`;
  $('editFields').innerHTML = FIELD_GROUPS.map(g => `
    <div class="edit-group-title">${g.title}</div>
    <div class="edit-grid">${g.fields.map(f => fieldHTML(f, a[f.name])).join('')}</div>`).join('');
  $('editOverlay').hidden = false;
}

function closeEdit() { $('editOverlay').hidden = true; editingId = null; }

$('editForm').addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = {};
  FIELD_GROUPS.forEach(g => g.fields.forEach(f => {
    const raw = fd.get(f.name);
    data[f.name] = f.type === 'number' ? Number(raw) : String(raw).trim();
  }));
  try {
    await api.update(editingId, data);
    openResults.delete(editingId);
    closeEdit();
    await load();
    toast('Applicant updated. Run the analysis again for a fresh result.');
  } catch (err) {
    toast(err.message || 'Update failed. Please try again.');
  }
});
$('closeEdit').addEventListener('click', closeEdit);
$('cancelEdit').addEventListener('click', closeEdit);
$('editOverlay').addEventListener('click', e => { if (e.target === $('editOverlay')) closeEdit(); });

/* ---------- DELETE: confirmation modal ---------- */
function openDelete(a) {
  pendingDeleteId = a.id;
  $('deleteText').textContent = `${displayName(a)} (${a.id}) will be closed and removed from active loans. The customer is saved in previous customers and their completed-loans count goes up by 1.`;
  $('deleteOverlay').hidden = false;
}
function closeDelete() { $('deleteOverlay').hidden = true; pendingDeleteId = null; }

$('confirmDelete').addEventListener('click', async () => {
  const id = pendingDeleteId;
  try {
    await api.remove(id);
    openResults.delete(id);
    closeDelete();
    await load();
    toast('Loan closed. Customer moved to previous customers.');
  } catch (err) {
    toast(err.message || 'Delete failed. Please try again.');
  }
});
$('cancelDelete').addEventListener('click', closeDelete);
$('deleteOverlay').addEventListener('click', e => { if (e.target === $('deleteOverlay')) closeDelete(); });

/* ---------- Misc ---------- */
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  closeDrawer(); closeEdit(); closeDelete();
});
$('mobileMenu').addEventListener('click', () => $('navLinks').classList.toggle('show'));

load();
