/* =========================================================
   LoanLens – auth.js  (shared by login, manager and risk pages)
   One global object, LL, holds the login token and the API helper.
   ========================================================= */
const LL = (() => {
  const API = '/api';
  const TOKEN_KEY = 'loanlens_token';
  const NAME_KEY = 'loanlens_manager_name';

  const currentPage = () => location.pathname.split('/').pop() || 'index.html';
  const toLogin = () => location.replace('login.html?next=' + encodeURIComponent(currentPage()));

  return {
    API,
    token: () => sessionStorage.getItem(TOKEN_KEY),
    name: () => sessionStorage.getItem(NAME_KEY) || '',

    save(token, name) {
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(NAME_KEY, name || '');
    },
    clear() {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(NAME_KEY);
    },

    /* Call at the top of a protected page: no token -> go to the login page. */
    requireLogin() {
      if (!this.token()) { toLogin(); return false; }
      return true;
    },

    logout() {
      this.clear();
      location.href = 'login.html';
    },

    /* fetch + JSON + token header + friendly errors. A 401 (expired or missing login) sends the
       user to the login page. Pass { noRedirect: true } for the login request itself. */
    async request(path, options = {}) {
      const { noRedirect, ...opts } = options;
      const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      const token = this.token();
      if (token) headers.Authorization = 'Bearer ' + token;

      let res;
      try {
        res = await fetch(API + path, { ...opts, headers });
      } catch {
        throw new Error('Cannot reach the server. Is FastAPI running?');
      }

      if (res.status === 401 && !noRedirect) {
        this.clear();
        toLogin();
        throw new Error('Your session ended. Please log in again.');
      }
      if (!res.ok) {
        let msg = 'Request failed';
        try {
          const body = await res.json();
          msg = typeof body.detail === 'string' ? body.detail : 'Some values are invalid.';
        } catch { /* no body */ }
        throw new Error(msg);
      }
      return res.status === 204 ? null : res.json();
    }
  };
})();

/* Any element with id="logoutLink" becomes a log-out button. */
(function bindLogout() {
  const attach = () => {
    const link = document.getElementById('logoutLink');
    if (link) link.addEventListener('click', e => { e.preventDefault(); LL.logout(); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  else attach();
})();
