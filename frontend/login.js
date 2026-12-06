/* =========================================================
   LoanLens – login.js  (bank manager login)
   ========================================================= */
const $ = id => document.getElementById(id);
const form = $('loginForm');

const ALLOWED_NEXT = ['manager.html', 'risk.html'];
const wanted = new URLSearchParams(location.search).get('next');
const next = ALLOWED_NEXT.includes(wanted) ? wanted : 'manager.html';

// Already logged in? Go straight on. (If the token has expired, the next page's request
// gets a 401, clears it and returns here, so this cannot loop.)
if (LL.token()) location.replace(next);

$('showPass').addEventListener('change', e => {
  form.elements.password.type = e.target.checked ? 'text' : 'password';
});

form.addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('loginError');
  err.hidden = true;

  if (!form.checkValidity()) { form.reportValidity(); return; }

  const btn = $('loginBtn');
  btn.disabled = true;
  const original = btn.innerHTML;
  btn.textContent = 'Signing in…';

  try {
    const data = await LL.request('/auth/login', {
      method: 'POST',
      noRedirect: true,
      body: JSON.stringify({
        username: form.elements.username.value.trim(),
        password: form.elements.password.value
      })
    });
    LL.save(data.token, data.name);
    location.href = next;
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
    form.elements.password.value = '';
    form.elements.password.focus();
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
});
