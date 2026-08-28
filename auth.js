/* ==========================================================================
   LibraTech — Admin Access Script
   Vanilla ES6 — no dependencies.
   This is a single hardcoded security code check. There is no login,
   no password, no user accounts, and no session management — a correct
   code simply navigates to admin-dashboard.html.
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {

  const SECURITY_CODE = 'DYP2026';

  const form = document.getElementById('adminAccessForm');
  if (!form) return; // this script only runs on the admin access page

  const codeInput = document.getElementById('securityCode');
  const codeError = document.getElementById('securityCodeError');
  const note = document.getElementById('adminFormNote');

  form.addEventListener('submit', (e) => {
    e.preventDefault();

    const entered = codeInput.value.trim();

    if (entered === SECURITY_CODE) {
      codeInput.classList.remove('field-invalid');
      codeError.textContent = '';
      note.classList.remove('error');
      note.textContent = 'Code accepted — redirecting…';
      window.location.href = 'admin-dashboard.html';
      return;
    }

    codeInput.classList.add('field-invalid');
    codeError.textContent = 'Invalid Security Code';
    note.classList.add('error');
    note.textContent = 'Invalid Security Code';
  });

  // Clear the error state as soon as the user starts correcting their input
  codeInput.addEventListener('input', () => {
    if (codeInput.classList.contains('field-invalid')) {
      codeInput.classList.remove('field-invalid');
      codeError.textContent = '';
      note.textContent = '';
      note.classList.remove('error');
    }
  });

});
