/* ==========================================================================
   LibraTech / DYP Library Portal — Admin Access Script
   Vanilla ES6 — no dependencies, no accounts system, no Firebase Auth.
   The admin profile (name, designation, department, avatar, PIN) lives
   in Firestore now, in a single-document collection called
   "adminProfile" — the exact same collection dashboard2.js's My Profile
   page reads and edits. That means the profile and PIN set up here are
   no longer per-device: any device that opens this page (or the admin
   dashboard) sees the same profile, live, via onSnapshot.
   First visit (no profile document yet, anywhere): create a profile and
   choose a PIN. Every visit after that: enter the PIN to continue.
   ========================================================================== */

import { db, collection, addDoc, updateDoc, deleteDoc, doc, onSnapshot } from "./firebase.js";

document.addEventListener('DOMContentLoaded', () => {

  const setupCard = document.getElementById('setupCard');
  const loginCard = document.getElementById('loginCard');
  if (!setupCard || !loginCard) return; // this script only runs on the admin access page

  // The single admin profile document, Firestore-backed. null until the
  // first onSnapshot response arrives (or forever, if no profile exists yet).
  let adminProfileDoc = null;

  function validateField(input, errorEl, message) {
    input.classList.toggle('field-invalid', Boolean(message));
    if (errorEl) errorEl.textContent = message || '';
    return !message;
  }

  /* ---------------------------------------------------------------------
     Decide which card to show: setup (no profile/PIN yet) or login (a
     profile with a PIN exists). Live — if the profile is reset from
     another device, this page updates on its own, no refresh needed.
  --------------------------------------------------------------------- */
  function renderMode() {
    const hasPin = !!(adminProfileDoc && adminProfileDoc.pin);

    setupCard.hidden = hasPin;
    loginCard.hidden = !hasPin;

    if (hasPin) {
      const greeting = document.getElementById('loginGreeting');
      const firstName = adminProfileDoc.fullName ? adminProfileDoc.fullName.split(' ')[0] : '';
      greeting.textContent = firstName ? `Welcome back, ${firstName}` : 'Welcome back';
    }
  }

  function subscribeToAdminProfile() {
    return onSnapshot(
      collection(db, "adminProfile"),
      (snapshot) => {
        const docSnap = snapshot.docs[0];
        adminProfileDoc = docSnap ? { id: docSnap.id, ...docSnap.data() } : null;
        renderMode();
      },
      (error) => {
        console.error("Firestore admin profile error:", error);
        setupNote.classList.add('error');
        setupNote.textContent = 'Could not reach Firebase. Check your connection and try again.';
      }
    );
  }

  /* ---------------------------------------------------------------------
     First-time setup: create profile + set PIN
  --------------------------------------------------------------------- */
  const setupForm = document.getElementById('adminSetupForm');
  const setupNote = document.getElementById('setupFormNote');

  setupForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const fullName = document.getElementById('setupFullName');
    const designation = document.getElementById('setupDesignation');
    const department = document.getElementById('setupDepartment');
    const pin = document.getElementById('setupPin');
    const pinConfirm = document.getElementById('setupPinConfirm');

    const validName = validateField(fullName, document.getElementById('setupFullNameError'),
      fullName.value.trim() ? '' : 'Full name is required.');
    const validDesignation = validateField(designation, document.getElementById('setupDesignationError'),
      designation.value.trim() ? '' : 'Designation is required.');
    const validDepartment = validateField(department, document.getElementById('setupDepartmentError'),
      department.value.trim() ? '' : 'Department is required.');
    const validPin = validateField(pin, document.getElementById('setupPinError'),
      /^\d{4,6}$/.test(pin.value.trim()) ? '' : 'PIN must be 4–6 digits.');
    const validConfirm = validateField(pinConfirm, document.getElementById('setupPinConfirmError'),
      pinConfirm.value.trim() === pin.value.trim() && pinConfirm.value.trim() ? '' : 'PINs do not match.');

    if (!validName || !validDesignation || !validDepartment || !validPin || !validConfirm) {
      setupNote.classList.add('error');
      setupNote.textContent = 'Please fix the highlighted fields.';
      return;
    }

    const submitBtn = setupForm.querySelector('button[type="submit"]');
    submitBtn.disabled = true;

    const profileData = {
      fullName: fullName.value.trim(),
      designation: designation.value.trim(),
      department: department.value.trim(),
      avatar: '',
      pin: pin.value.trim(),
    };

    try {
      if (adminProfileDoc && adminProfileDoc.id) {
        // A profile document already exists without a PIN (edge case) — set it.
        await updateDoc(doc(db, "adminProfile", adminProfileDoc.id), profileData);
      } else {
        await addDoc(collection(db, "adminProfile"), profileData);
      }
    } catch (error) {
      console.error("Error saving admin profile to Firestore:", error);
      setupNote.classList.add('error');
      setupNote.textContent = 'Could not save your profile to Firebase. Please try again.';
      submitBtn.disabled = false;
      return;
    }

    submitBtn.disabled = false;
    setupNote.classList.remove('error');
    setupNote.textContent = 'Profile created — redirecting…';
    setTimeout(() => { window.location.href = 'admin-dashboard.html'; }, 600);
  });

  // Clear the error state as soon as the user starts correcting a field
  ['setupFullName', 'setupDesignation', 'setupDepartment', 'setupPin', 'setupPinConfirm'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
      if (e.target.classList.contains('field-invalid')) {
        e.target.classList.remove('field-invalid');
        const err = document.getElementById(`${id}Error`);
        if (err) err.textContent = '';
      }
    });
  });

  /* ---------------------------------------------------------------------
     Returning admin: enter PIN (checked against the Firestore-synced
     adminProfileDoc — no network round-trip needed at submit time since
     the profile is already live via onSnapshot)
  --------------------------------------------------------------------- */
  const loginForm = document.getElementById('adminAccessForm');
  const codeInput = document.getElementById('securityCode');
  const codeError = document.getElementById('securityCodeError');
  const loginNote = document.getElementById('adminFormNote');

  loginForm.addEventListener('submit', (e) => {
    e.preventDefault();

    const entered = codeInput.value.trim();

    if (adminProfileDoc && adminProfileDoc.pin && entered === adminProfileDoc.pin) {
      codeInput.classList.remove('field-invalid');
      codeError.textContent = '';
      loginNote.classList.remove('error');
      loginNote.textContent = 'PIN accepted — redirecting…';
      window.location.href = 'admin-dashboard.html';
      return;
    }

    codeInput.classList.add('field-invalid');
    codeError.textContent = 'Incorrect PIN';
    loginNote.classList.add('error');
    loginNote.textContent = 'Incorrect PIN';
  });

  codeInput.addEventListener('input', () => {
    if (codeInput.classList.contains('field-invalid')) {
      codeInput.classList.remove('field-invalid');
      codeError.textContent = '';
      loginNote.textContent = '';
      loginNote.classList.remove('error');
    }
  });

  /* ---------------------------------------------------------------------
     Reset: forgot PIN — deletes the shared Firestore profile document
     and returns to setup, on every device (not just this one)
  --------------------------------------------------------------------- */
  const resetPinBtn = document.getElementById('resetPinBtn');
  resetPinBtn.addEventListener('click', async () => {
    const confirmed = window.confirm(
      'This will erase the admin profile and PIN stored in Firebase — shared across every device — including name, designation, department, and photo. This cannot be undone. Continue?'
    );
    if (!confirmed) return;

    resetPinBtn.disabled = true;

    if (adminProfileDoc && adminProfileDoc.id) {
      try {
        await deleteDoc(doc(db, "adminProfile", adminProfileDoc.id));
      } catch (error) {
        console.error("Error resetting admin profile in Firestore:", error);
        loginNote.classList.add('error');
        loginNote.textContent = 'Could not reset the profile in Firebase. Please try again.';
        resetPinBtn.disabled = false;
        return;
      }
    }

    resetPinBtn.disabled = false;
    loginForm.reset();
    setupForm.reset();
    // renderMode() runs automatically once the delete propagates through
    // the onSnapshot listener — no manual call needed here.
  });

  subscribeToAdminProfile();

});