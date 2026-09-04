import {
    db,
    collection,
    addDoc,
    getDocs,
    updateDoc,
    deleteDoc,
    doc,
    onSnapshot
} from "./firebase.js";

/* ==========================================================================
   LibraTech — Admin Dashboard Scripts (dashboard2.js)
   Books, borrow requests, issued books, extension requests, fines, and
   the admin profile (name/designation/department/avatar/PIN) all live in
   Firestore now, synced live via onSnapshot — this is what makes the app
   work in real time across two different devices, including admin login
   itself (see auth.js). Nothing in this file uses localStorage anymore.
   ========================================================================== */

(() => {
  'use strict';

  /* ---------------------------------------------------------------------
     0b. Books, borrow requests, issued books, extension requests, fines,
         and the admin profile — all Firestore, live-synced
  --------------------------------------------------------------------- */
  let booksCache = [];

  function getBookById(bookId) {
    return booksCache.find(book => book.id === bookId) || null;
  }

  function subscribeToBooks() {
    return onSnapshot(
      collection(db, "books"),
      (snapshot) => {
        booksCache = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));

        updateDashboard();
        renderEditBooks();
        renderDeleteBooks();
      },
      (error) => {
        console.error("Firestore books error:", error);
        showToast("Could not load books from Firebase.", "error");
      }
    );
  }

  let borrowRequestsCache = [];
  let issuedBooksCache = [];
  let extensionRequestsCache = [];
  let finesCache = [];

  // The admin profile (created/PIN-set on admin-login.html) lives in its
  // own single-document Firestore collection, "adminProfile" — there is
  // at most one document in it. adminProfileCache is that document (with
  // its Firestore id attached) or null if no profile has been created yet.
  let adminProfileCache = null;

  function getAdminProfile() { return adminProfileCache; }

  function subscribeToAdminProfile() {
    return onSnapshot(
      collection(db, "adminProfile"),
      (snapshot) => {
        const docSnap = snapshot.docs[0];
        adminProfileCache = docSnap ? { id: docSnap.id, ...docSnap.data() } : null;
        renderTopbarAdminProfile();
        loadAdminProfileIntoForm();
      },
      (error) => {
        console.error("Firestore admin profile error:", error);
        showToast("Could not load your profile from Firebase.", "error");
      }
    );
  }

  function subscribeToBorrowRequests() {
    return onSnapshot(
      collection(db, "borrowRequests"),
      (snapshot) => {
        borrowRequestsCache = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        updateDashboard();
        renderBorrowRequests();
        renderIssueBooks();
      },
      (error) => {
        console.error("Firestore borrow requests error:", error);
        showToast("Could not load borrow requests from Firebase.", "error");
      }
    );
  }

  function subscribeToIssuedBooks() {
    return onSnapshot(
      collection(db, "issuedBooks"),
      (snapshot) => {
        issuedBooksCache = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        updateDashboard();
        renderReturnBooks();
      },
      (error) => {
        console.error("Firestore issued books error:", error);
        showToast("Could not load issued books from Firebase.", "error");
      }
    );
  }

  function subscribeToExtensionRequests() {
    return onSnapshot(
      collection(db, "extensionRequests"),
      (snapshot) => {
        extensionRequestsCache = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        updateDashboard();
        renderExtensionRequests();
      },
      (error) => {
        console.error("Firestore extension requests error:", error);
        showToast("Could not load extension requests from Firebase.", "error");
      }
    );
  }

  function subscribeToFines() {
    return onSnapshot(
      collection(db, "fines"),
      (snapshot) => {
        finesCache = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        updateDashboard();
        renderFineDetails();
      },
      (error) => {
        console.error("Firestore fines error:", error);
        showToast("Could not load fine records from Firebase.", "error");
      }
    );
  }

  /* ---------------------------------------------------------------------
     1. Small utilities
  --------------------------------------------------------------------- */
  const genId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  const todayISO = () => new Date().toISOString().slice(0, 10);

  const addDaysISO = (isoDate, days) => {
    const d = new Date(isoDate);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };

  const daysBetween = (fromISO, toISO) => {
    const ms = new Date(toISO) - new Date(fromISO);
    return Math.round(ms / (1000 * 60 * 60 * 24));
  };

  const formatDisplay = (isoDate) => {
    if (!isoDate) return '—';
    const d = new Date(isoDate);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const escapeHtml = (str = '') =>
    String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));

  /* ---------------------------------------------------------------------
     1b. Image resize/compress — Firestore rejects any single field over
         ~1,048,487 bytes, and a raw phone-camera photo's base64 easily
         blows past that. Every image stored as base64 in Firestore (book
         covers, and the admin's own avatar) is downscaled and re-encoded
         as JPEG client-side before it's ever stored, so it always lands
         safely under the cap. No Firebase Storage involved — still a
         plain base64 string in Firestore.
  --------------------------------------------------------------------- */
  const MAX_IMAGE_BYTES = 700 * 1024; // stay comfortably under Firestore's ~1MB field cap
  const MAX_IMAGE_DIMENSION = 900; // px, longest side

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not read that image.'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.readAsDataURL(file);
    });
  }

  function dataUrlSizeBytes(dataUrl) {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    return Math.ceil((base64.length * 3) / 4);
  }

  async function resizeAndCompressImage(file) {
    const img = await loadImageFromFile(file);

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
      if (width >= height) {
        height = Math.round((height * MAX_IMAGE_DIMENSION) / width);
        width = MAX_IMAGE_DIMENSION;
      } else {
        width = Math.round((width * MAX_IMAGE_DIMENSION) / height);
        height = MAX_IMAGE_DIMENSION;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.82;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);

    // Step quality down first — cheapest way to shrink the payload
    while (dataUrlSizeBytes(dataUrl) > MAX_IMAGE_BYTES && quality > 0.3) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    // Still too big (very large/detailed original) — shrink dimensions too
    if (dataUrlSizeBytes(dataUrl) > MAX_IMAGE_BYTES) {
      const scale = Math.sqrt(MAX_IMAGE_BYTES / dataUrlSizeBytes(dataUrl));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    }

    return dataUrl;
  }

  /* ---------------------------------------------------------------------
     2. Toast notifications
  --------------------------------------------------------------------- */
  const toast = document.getElementById('toast');
  const toastIcon = document.getElementById('toastIcon');
  const toastMessage = document.getElementById('toastMessage');
  let toastTimer;

  function showToast(message, type = 'success') {
    toastMessage.textContent = message;
    toast.classList.remove('toast-success', 'toast-error');
    toast.classList.add(type === 'error' ? 'toast-error' : 'toast-success');
    toastIcon.textContent = type === 'error' ? 'error' : 'check_circle';
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  /* ---------------------------------------------------------------------
     3. Confirm dialog (generic, reusable — used by Delete Book)
  --------------------------------------------------------------------- */
  const confirmDialog = document.getElementById('confirmDialog');
  const confirmTitle = document.getElementById('confirmTitle');
  const confirmMessage = document.getElementById('confirmMessage');
  const confirmAccept = document.getElementById('confirmAccept');
  const confirmCancel = document.getElementById('confirmCancel');
  let confirmCallback = null;

  function openConfirm(title, message, onAccept) {
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    confirmCallback = onAccept;
    confirmDialog.classList.add('show');
  }

  function closeConfirm() {
    confirmDialog.classList.remove('show');
    confirmCallback = null;
  }

  confirmAccept.addEventListener('click', () => {
    if (typeof confirmCallback === 'function') confirmCallback();
    closeConfirm();
  });
  confirmCancel.addEventListener('click', closeConfirm);
  confirmDialog.addEventListener('click', (e) => {
    if (e.target === confirmDialog) closeConfirm();
  });

  /* ---------------------------------------------------------------------
     4. Ripple effect for [data-ripple] buttons
  --------------------------------------------------------------------- */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ripple]');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement('span');
    ripple.className = 'ripple-el';
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    btn.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove());
  });

  /* ---------------------------------------------------------------------
     5. Sidebar / topbar / view routing
  --------------------------------------------------------------------- */
  const appContainer = document.querySelector('.app-container');
  const sidebar = document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');
  const sidebarToggle = document.getElementById('sidebarToggle');
  const mobileMenuButton = document.getElementById('mobileMenuButton');
  const pageTitle = document.getElementById('pageTitle');
  const pageSubtitle = document.getElementById('pageSubtitle');

  const SECTION_META = {
    dashboardSection: ['Admin Dashboard', 'Digital Library Management System'],
    borrowRequestsSection: ['Borrow Requests', 'Approve or reject student requests'],
    addBookSection: ['Add Book', 'Add a new title to the catalog'],
    editBooksSection: ['Edit Books', 'Update existing catalog entries'],
    deleteBooksSection: ['Delete Books', 'Remove titles from the catalog'],
    issueBooksSection: ['Issue Books', 'Hand out approved books'],
    returnBooksSection: ['Return Books', 'Process returns and fines'],
    extensionRequestsSection: ['Due Date Extension', 'Review extension requests'],
    fineDetailsSection: ['Fine Details', 'All collected late fines'],
    adminProfileSection: ['My Profile', 'Manage how you appear across the admin console'],
  };

  function switchSection(sectionId) {
    document.querySelectorAll('.content-section').forEach(sec => {
      sec.classList.toggle('active-section', sec.id === sectionId);
    });
    document.querySelectorAll('.nav-link').forEach(link => {
      link.classList.toggle('active', link.dataset.section === sectionId);
    });
    const meta = SECTION_META[sectionId];
    if (meta) { pageTitle.textContent = meta[0]; pageSubtitle.textContent = meta[1]; }
    document.querySelector('.content-scroll').scrollTop = 0;
    closeMobileSidebar();
  }

  document.querySelectorAll('.nav-link, .quick-action-btn').forEach(btn => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section));
  });

  function isMobile() { return window.innerWidth <= 900; }

  function openMobileSidebar() {
    sidebar.classList.add('open');
    sidebarOverlay.classList.add('show');
  }
  function closeMobileSidebar() {
    sidebar.classList.remove('open');
    sidebarOverlay.classList.remove('show');
  }

  mobileMenuButton.addEventListener('click', () => {
    sidebar.classList.contains('open') ? closeMobileSidebar() : openMobileSidebar();
  });
  sidebarOverlay.addEventListener('click', closeMobileSidebar);

  sidebarToggle.addEventListener('click', () => {
    if (isMobile()) {
      closeMobileSidebar();
    } else {
      appContainer.classList.toggle('sidebar-collapsed');
    }
  });

  // Logout: no session exists to clear — simply return to the homepage.
  document.getElementById('logoutButton').addEventListener('click', () => {
    window.location.href = 'index.html';
  });

  // Live date display
  document.getElementById('currentDate').textContent =
    new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  /* ---------------------------------------------------------------------
     5b. My Profile (admin) — topbar sync + photo upload + form
        (getAdminProfile / adminProfileCache defined above, Firestore-backed)
  --------------------------------------------------------------------- */
  function renderTopbarAdminProfile() {
    const profile = getAdminProfile();
    const avatar = document.getElementById('topbarAdminAvatar');
    const nameEl = document.getElementById('topbarAdminName');
    const roleEl = document.getElementById('topbarAdminRole');

    if (profile && profile.fullName) {
      avatar.innerHTML = profile.avatar
        ? `<img src="${profile.avatar}" alt="${escapeHtml(profile.fullName)}">`
        : '<span class="material-symbols-outlined">account_circle</span>';
      nameEl.textContent = profile.fullName;
      roleEl.textContent = profile.designation || 'Library Admin';
    } else {
      avatar.innerHTML = '<span class="material-symbols-outlined">account_circle</span>';
      nameEl.textContent = 'Administrator';
      roleEl.textContent = 'Library Admin';
    }
  }

  document.getElementById('topbarAdminProfileBtn').addEventListener('click', () => switchSection('adminProfileSection'));

  // Photo upload (Choose Photo / Remove / large preview)
  const adminAvatarPreview = document.getElementById('adminAvatarPreview');
  const adminAvatarInput = document.getElementById('adminAvatarInput');
  const adminAvatarUploadTrigger = document.getElementById('adminAvatarUploadTrigger');
  const adminAvatarRemoveBtn = document.getElementById('adminAvatarRemoveBtn');
  const adminAvatarPreviewModal = document.getElementById('adminAvatarPreviewModal');
  const adminAvatarPreviewLargeImg = document.getElementById('adminAvatarPreviewLargeImg');
  let pendingAdminAvatarDataUrl = '';

  function setAdminAvatarPreview(dataUrl) {
    pendingAdminAvatarDataUrl = dataUrl || '';
    if (pendingAdminAvatarDataUrl) {
      adminAvatarPreview.innerHTML = `<img src="${pendingAdminAvatarDataUrl}" alt="Profile photo">`;
      adminAvatarPreview.classList.add('has-photo');
      adminAvatarUploadTrigger.hidden = true;
      adminAvatarRemoveBtn.hidden = false;
    } else {
      adminAvatarPreview.innerHTML = '<span class="material-symbols-outlined">person</span>';
      adminAvatarPreview.classList.remove('has-photo');
      adminAvatarUploadTrigger.hidden = false;
      adminAvatarRemoveBtn.hidden = true;
    }
  }

  adminAvatarUploadTrigger.addEventListener('click', () => adminAvatarInput.click());

  adminAvatarInput.addEventListener('change', async () => {
    const file = adminAvatarInput.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please choose an image file.', 'error');
      return;
    }
    try {
      const compressed = await resizeAndCompressImage(file);
      setAdminAvatarPreview(compressed);
    } catch (error) {
      console.error('Error processing avatar image:', error);
      showToast('Could not process that image — try a different file.', 'error');
    }
  });

  adminAvatarRemoveBtn.addEventListener('click', () => {
    adminAvatarInput.value = '';
    setAdminAvatarPreview('');
  });

  function openAdminAvatarPreviewModal() {
    if (!pendingAdminAvatarDataUrl) return;
    adminAvatarPreviewLargeImg.src = pendingAdminAvatarDataUrl;
    adminAvatarPreviewModal.classList.add('show');
  }
  function closeAdminAvatarPreviewModal() {
    adminAvatarPreviewModal.classList.remove('show');
  }
  adminAvatarPreview.addEventListener('click', openAdminAvatarPreviewModal);
  document.getElementById('closeAdminAvatarPreviewModal').addEventListener('click', closeAdminAvatarPreviewModal);
  adminAvatarPreviewModal.addEventListener('click', (e) => { if (e.target === adminAvatarPreviewModal) closeAdminAvatarPreviewModal(); });

  // Profile form
  const adminProfileForm = document.getElementById('adminProfileForm');
  const adminProfileSavedNote = document.getElementById('adminProfileSavedNote');

  function loadAdminProfileIntoForm() {
    const p = getAdminProfile() || {};
    document.getElementById('adminFullName').value = p.fullName || '';
    document.getElementById('adminDesignation').value = p.designation || '';
    document.getElementById('adminDepartment').value = p.department || '';
    setAdminAvatarPreview(p.avatar || '');
  }

  function validateAdminField(input, errorEl, message) {
    input.classList.toggle('field-invalid', Boolean(message));
    if (errorEl) errorEl.textContent = message || '';
    return !message;
  }

  adminProfileForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const fullName = document.getElementById('adminFullName');
    const designation = document.getElementById('adminDesignation');
    const department = document.getElementById('adminDepartment');

    const validName = validateAdminField(fullName, document.getElementById('adminFullNameError'), fullName.value.trim() ? '' : 'Full name is required.');
    const validDesignation = validateAdminField(designation, document.getElementById('adminDesignationError'), designation.value.trim() ? '' : 'Designation is required.');
    const validDepartment = validateAdminField(department, document.getElementById('adminDepartmentError'), department.value.trim() ? '' : 'Department is required.');

    if (!validName || !validDesignation || !validDepartment) {
      showToast('Please fix the highlighted fields.', 'error');
      return;
    }

    const submitBtn = adminProfileForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    const profileData = {
      fullName: fullName.value.trim(),
      designation: designation.value.trim(),
      department: department.value.trim(),
      avatar: pendingAdminAvatarDataUrl,
    };

    try {
      if (adminProfileCache && adminProfileCache.id) {
        // updateDoc merges these fields in — the PIN set on admin-login.html
        // is a separate field on the same document and stays untouched.
        await updateDoc(doc(db, "adminProfile", adminProfileCache.id), profileData);
      } else {
        // No profile document exists yet (shouldn't normally happen, since
        // admin-login.html creates one first) — create it rather than fail.
        await addDoc(collection(db, "adminProfile"), profileData);
      }
    } catch (error) {
      console.error("Error saving admin profile to Firestore:", error);
      showToast('Failed to save profile to Firebase.', 'error');
      if (submitBtn) submitBtn.disabled = false;
      return;
    }

    if (submitBtn) submitBtn.disabled = false;
    adminProfileSavedNote.textContent = 'Profile saved.';
    setTimeout(() => { adminProfileSavedNote.textContent = ''; }, 3000);
    showToast('Profile saved successfully.');
  });

  /* ---------------------------------------------------------------------
     6. Dashboard stats + badges + recent activity
  --------------------------------------------------------------------- */
  function updateDashboard() {
    const books = booksCache;
    const borrowRequests = borrowRequestsCache;
    const issuedBooks = issuedBooksCache;
    const extensionRequests = extensionRequestsCache;
    const fines = finesCache;

    const available = books.filter(b => b.availability === 'Available').length;
    const issued = books.filter(b => b.availability === 'Issued').length;
    const pendingBorrow = borrowRequests.filter(r => r.status === 'Pending').length;
    const approvedNotIssued = borrowRequests.filter(r => r.status === 'Approved').length;
    const pendingExtension = extensionRequests.filter(r => r.status === 'Pending').length;
    const totalFine = fines.reduce((sum, f) => sum + f.fineAmount, 0);

    document.getElementById('totalBooksCount').textContent = books.length;
    document.getElementById('availableBooksCount').textContent = available;
    document.getElementById('issuedBooksCount').textContent = issued;
    document.getElementById('pendingRequestsCount').textContent = pendingBorrow;
    document.getElementById('extensionRequestsCount').textContent = pendingExtension;
    document.getElementById('fineCollectionCount').textContent = `₹${totalFine}`;

    // Sidebar badges
    setBadge('badgeBorrowRequests', pendingBorrow);
    setBadge('badgeIssueBooks', approvedNotIssued);
    setBadge('badgeReturnBooks', issuedBooks.length);
    setBadge('badgeExtensionRequests', pendingExtension);

    // Recent borrow requests (latest 5, any status)
    const recentBody = document.getElementById('recentBorrowRequests');
    const recentEmpty = document.getElementById('recentRequestsEmpty');
    const recent = [...borrowRequests].sort((a, b) => b.requestDate.localeCompare(a.requestDate)).slice(0, 5);

    if (recent.length === 0) {
      recentBody.innerHTML = '';
      recentEmpty.hidden = false;
    } else {
      recentEmpty.hidden = true;
      recentBody.innerHTML = recent.map(r => `
        <tr>
          <td class="cell-strong">${escapeHtml(r.studentName)}</td>
          <td>${escapeHtml(r.rollNumber)}</td>
          <td>${escapeHtml(r.bookTitle)}</td>
          <td>${formatDisplay(r.requestDate)}</td>
          <td>${statusBadge(r.status)}</td>
        </tr>
      `).join('');
    }
  }

  function setBadge(id, count) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = count;
    el.hidden = count === 0;
  }

  function statusBadge(status) {
    const map = {
      Pending: 'badge-warning',
      Approved: 'badge-info',
      Rejected: 'badge-danger',
      Issued: 'badge-success',
    };
    return `<span class="badge ${map[status] || 'badge-neutral'}">${escapeHtml(status)}</span>`;
  }

  /* ---------------------------------------------------------------------
     7. Refresh views for the collections that don't drive their own
        targeted re-render inside their onSnapshot listener. Book-related
        views, and the admin profile topbar/form, refresh themselves
        directly from their own listeners (see subscribeToBooks() and
        subscribeToAdminProfile() above) — refreshAll() covers the rest.
  --------------------------------------------------------------------- */
  function refreshAll() {
    renderTopbarAdminProfile();
    updateDashboard();
    renderBorrowRequests();
    renderIssueBooks();
    renderReturnBooks();
    renderExtensionRequests();
    renderFineDetails();
  }

  /* ---------------------------------------------------------------------
     8. ADD BOOK (Firestore)
  --------------------------------------------------------------------- */
  const addBookForm = document.getElementById('addBookForm');
  const bookCoverInput = document.getElementById('bookCover');
  const uploadTrigger = document.getElementById('uploadTrigger');
  const uploadPreview = document.getElementById('uploadPreview');
  const uploadFileName = document.getElementById('uploadFileName');
  const uploadClear = document.getElementById('uploadClear');
  let pendingCoverDataUrl = '';

  uploadTrigger.addEventListener('click', () => bookCoverInput.click());

  bookCoverInput.addEventListener('change', async () => {
    const file = bookCoverInput.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please choose an image file.', 'error');
      bookCoverInput.value = '';
      return;
    }
    try {
      pendingCoverDataUrl = await resizeAndCompressImage(file);
      uploadPreview.innerHTML = `<img src="${pendingCoverDataUrl}" alt="Cover preview">`;
      uploadFileName.textContent = file.name;
      uploadClear.hidden = false;
    } catch (error) {
      console.error('Error processing cover image:', error);
      showToast('Could not process that image — try a different file.', 'error');
      bookCoverInput.value = '';
    }
  });

  uploadClear.addEventListener('click', () => {
    pendingCoverDataUrl = '';
    bookCoverInput.value = '';
    uploadPreview.innerHTML = '<span class="material-symbols-outlined">add_photo_alternate</span>';
    uploadFileName.textContent = 'No file selected';
    uploadClear.hidden = true;
  });

  function validateRequired(input, errorEl, label) {
    const message = input.value.trim() ? '' : `${label} is required.`;
    input.classList.toggle('field-invalid', Boolean(message));
    if (errorEl) errorEl.textContent = message;
    return !message;
  }

  addBookForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const title = document.getElementById('bookTitle');
    const author = document.getElementById('bookAuthor');
    const category = document.getElementById('bookCategory');
    const year = document.getElementById('bookYear');
    const availability = document.getElementById('bookAvailability');
    const description = document.getElementById('bookDescription');

    const validTitle = validateRequired(title, document.getElementById('bookTitleError'), 'Book title');
    const validAuthor = validateRequired(author, document.getElementById('bookAuthorError'), 'Author');
    const validCategory = validateRequired(category, document.getElementById('bookCategoryError'), 'Category');
    const validYear = validateRequired(year, document.getElementById('bookYearError'), 'Year');

    if (!validTitle || !validAuthor || !validCategory || !validYear) {
      showToast('Please fill in all required fields.', 'error');
      return;
    }

    const submitBtn = addBookForm.querySelector('button[type="submit"]');
    submitBtn.disabled = true;

    try {
      await addDoc(collection(db, "books"), {
        title: title.value.trim(),
        author: author.value.trim(),
        category: category.value.trim(),
        year: year.value,
        description: description.value.trim(),
        cover: pendingCoverDataUrl,
        availability: availability.value,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error("Error adding book to Firestore:", error);
      showToast('Failed to add book to Firebase.', 'error');
      submitBtn.disabled = false;
      return;
    }

    submitBtn.disabled = false;

    // Reset form (the new book itself will appear via the onSnapshot listener)
    addBookForm.reset();
    uploadClear.click();
    [title, author, category, year].forEach(el => el.classList.remove('field-invalid'));
    document.querySelectorAll('#addBookForm .field-error').forEach(el => el.textContent = '');

    showToast('Book added successfully.');
  });

  /* ---------------------------------------------------------------------
     9. EDIT BOOKS (Firestore)
  --------------------------------------------------------------------- */
  const editBooksGrid = document.getElementById('editBooksGrid');
  const editBooksEmpty = document.getElementById('editBooksEmpty');

  function bookCoverHtml(book) {
    if (book.cover) return `<img src="${book.cover}" alt="${escapeHtml(book.title)} cover">`;
    return '<span class="material-symbols-outlined">menu_book</span>';
  }

  function renderEditBooks() {
    const books = booksCache;
    if (books.length === 0) {
      editBooksGrid.innerHTML = '';
      editBooksEmpty.hidden = false;
      return;
    }
    editBooksEmpty.hidden = true;

    editBooksGrid.innerHTML = books.map(book => `
      <article class="admin-book-card">
        <div class="admin-book-cover">${bookCoverHtml(book)}</div>
        <h3>${escapeHtml(book.title)}</h3>
        <span class="book-author">${escapeHtml(book.author)}</span>
        <span class="book-category">${escapeHtml(book.category)}</span>
        ${book.description ? `<p class="book-desc">${escapeHtml(book.description)}</p>` : ''}
        <div class="admin-book-meta">
          <span class="badge ${book.availability === 'Available' ? 'badge-success' : 'badge-warning'}">${book.availability}</span>
          ${book.year ? `<span class="badge badge-neutral">${escapeHtml(book.year)}</span>` : ''}
        </div>
        <div class="admin-book-actions">
          <button class="action-btn" data-edit-id="${book.id}">
            <span class="material-symbols-outlined">edit</span> Edit
          </button>
        </div>
      </article>
    `).join('');

    editBooksGrid.querySelectorAll('[data-edit-id]').forEach(btn => {
      btn.addEventListener('click', () => openEditModal(btn.dataset.editId));
    });
  }

  // Edit modal
  const editBookModal = document.getElementById('editBookModal');
  const editBookForm = document.getElementById('editBookForm');
  const editBookCoverInput = document.getElementById('editBookCover');
  const editUploadTrigger = document.getElementById('editUploadTrigger');
  const editUploadPreview = document.getElementById('editUploadPreview');
  const editUploadFileName = document.getElementById('editUploadFileName');
  let editingCoverDataUrl = '';

  function openEditModal(bookId) {
    const book = getBookById(bookId);
    if (!book) return;

    document.getElementById('editBookId').value = book.id;
    document.getElementById('editBookTitle').value = book.title;
    document.getElementById('editBookAuthor').value = book.author;
    document.getElementById('editBookCategory').value = book.category;
    document.getElementById('editBookYear').value = book.year || '';
    document.getElementById('editBookAvailability').value = book.availability;
    document.getElementById('editBookDescription').value = book.description || '';

    editingCoverDataUrl = book.cover || '';
    editUploadPreview.innerHTML = book.cover
      ? `<img src="${book.cover}" alt="Cover preview">`
      : '<span class="material-symbols-outlined">add_photo_alternate</span>';
    editUploadFileName.textContent = book.cover ? 'Current cover image' : 'No file selected';

    ['editBookTitle', 'editBookAuthor', 'editBookCategory', 'editBookYear'].forEach(id => {
      document.getElementById(id).classList.remove('field-invalid');
    });
    document.querySelectorAll('#editBookForm .field-error').forEach(el => el.textContent = '');

    editBookModal.classList.add('show');
  }

  function closeEditModal() { editBookModal.classList.remove('show'); }

  document.getElementById('closeEditModal').addEventListener('click', closeEditModal);
  document.getElementById('cancelEditBook').addEventListener('click', closeEditModal);
  editBookModal.addEventListener('click', (e) => { if (e.target === editBookModal) closeEditModal(); });

  editUploadTrigger.addEventListener('click', () => editBookCoverInput.click());
  editBookCoverInput.addEventListener('change', async () => {
    const file = editBookCoverInput.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please choose an image file.', 'error');
      editBookCoverInput.value = '';
      return;
    }
    try {
      editingCoverDataUrl = await resizeAndCompressImage(file);
      editUploadPreview.innerHTML = `<img src="${editingCoverDataUrl}" alt="Cover preview">`;
      editUploadFileName.textContent = file.name;
    } catch (error) {
      console.error('Error processing cover image:', error);
      showToast('Could not process that image — try a different file.', 'error');
      editBookCoverInput.value = '';
    }
  });

  editBookForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const id = document.getElementById('editBookId').value;
    const title = document.getElementById('editBookTitle');
    const author = document.getElementById('editBookAuthor');
    const category = document.getElementById('editBookCategory');
    const year = document.getElementById('editBookYear');
    const availability = document.getElementById('editBookAvailability');
    const description = document.getElementById('editBookDescription');

    const validTitle = validateRequired(title, document.getElementById('editBookTitleError'), 'Book title');
    const validAuthor = validateRequired(author, document.getElementById('editBookAuthorError'), 'Author');
    const validCategory = validateRequired(category, document.getElementById('editBookCategoryError'), 'Category');
    const validYear = validateRequired(year, document.getElementById('editBookYearError'), 'Year');

    if (!validTitle || !validAuthor || !validCategory || !validYear) {
      showToast('Please fill in all required fields.', 'error');
      return;
    }

    const submitBtn = editBookForm.querySelector('button[type="submit"]');
    submitBtn.disabled = true;

    try {
      await updateDoc(doc(db, "books", id), {
        title: title.value.trim(),
        author: author.value.trim(),
        category: category.value.trim(),
        year: year.value,
        description: description.value.trim(),
        availability: availability.value,
        cover: editingCoverDataUrl,
      });
    } catch (error) {
      console.error("Error updating book in Firestore:", error);
      showToast('Failed to update book in Firebase.', 'error');
      submitBtn.disabled = false;
      return;
    }

    submitBtn.disabled = false;
    closeEditModal();
    showToast('Book updated successfully.');
  });

  /* ---------------------------------------------------------------------
     10. DELETE BOOKS (Firestore)
  --------------------------------------------------------------------- */
  const deleteBooksGrid = document.getElementById('deleteBooksGrid');
  const deleteBooksEmpty = document.getElementById('deleteBooksEmpty');

  function renderDeleteBooks() {
    const books = booksCache;
    if (books.length === 0) {
      deleteBooksGrid.innerHTML = '';
      deleteBooksEmpty.hidden = false;
      return;
    }
    deleteBooksEmpty.hidden = true;

    deleteBooksGrid.innerHTML = books.map(book => `
      <article class="admin-book-card">
        <div class="admin-book-cover">${bookCoverHtml(book)}</div>
        <h3>${escapeHtml(book.title)}</h3>
        <span class="book-author">${escapeHtml(book.author)}</span>
        <span class="book-category">${escapeHtml(book.category)}</span>
        <div class="admin-book-meta">
          <span class="badge ${book.availability === 'Available' ? 'badge-success' : 'badge-warning'}">${book.availability}</span>
          ${book.year ? `<span class="badge badge-neutral">${escapeHtml(book.year)}</span>` : ''}
        </div>
        <div class="admin-book-actions">
          <button class="danger-btn" data-delete-id="${book.id}">
            <span class="material-symbols-outlined">delete</span> Delete
          </button>
        </div>
      </article>
    `).join('');

    deleteBooksGrid.querySelectorAll('[data-delete-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const bookId = btn.dataset.deleteId;
        const book = getBookById(bookId);
        if (!book) return;

        openConfirm(
          'Delete this book?',
          `"${book.title}" will be permanently removed from the catalog. This cannot be undone.`,
          async () => {
            try {
              await deleteDoc(doc(db, "books", bookId));
              showToast('Book deleted successfully.');
            } catch (error) {
              console.error("Error deleting book from Firestore:", error);
              showToast('Failed to delete book in Firebase.', 'error');
            }
          }
        );
      });
    });
  }

  /* ---------------------------------------------------------------------
     11. BORROW REQUESTS (Firestore)
  --------------------------------------------------------------------- */
  const borrowRequestsBody = document.getElementById('borrowRequestsBody');
  const borrowRequestsEmpty = document.getElementById('borrowRequestsEmpty');

  function renderBorrowRequests() {
    const requests = borrowRequestsCache.filter(r => r.status === 'Pending');

    if (requests.length === 0) {
      borrowRequestsBody.innerHTML = '';
      borrowRequestsEmpty.hidden = false;
      return;
    }
    borrowRequestsEmpty.hidden = true;

    borrowRequestsBody.innerHTML = requests.map(r => `
      <tr>
        <td class="cell-strong">${escapeHtml(r.studentName)}</td>
        <td>${escapeHtml(r.rollNumber)}</td>
        <td>${escapeHtml(r.year)}</td>
        <td>${escapeHtml(r.phone)}</td>
        <td>${escapeHtml(r.bookTitle)}</td>
        <td>${formatDisplay(r.requestDate)}</td>
        <td>${r.requestedDays ? `${r.requestedDays} days` : '<span class="badge badge-neutral">14 days (default)</span>'}</td>
        <td>
          <div class="table-actions">
            <button class="approve-btn" data-approve="${r.id}">
              <span class="material-symbols-outlined">check</span> Approve
            </button>
            <button class="reject-btn" data-reject="${r.id}">
              <span class="material-symbols-outlined">close</span> Reject
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    borrowRequestsBody.querySelectorAll('[data-approve]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const req = borrowRequestsCache.find(r => r.id === btn.dataset.approve);
        if (!req) return;
        btn.disabled = true;
        try {
          await updateDoc(doc(db, "borrowRequests", req.id), { status: 'Approved' });
          showToast(`Request approved — "${req.bookTitle}" is ready to issue.`);
        } catch (error) {
          console.error("Error approving request in Firestore:", error);
          showToast('Failed to approve request in Firebase.', 'error');
          btn.disabled = false;
        }
      });
    });

    borrowRequestsBody.querySelectorAll('[data-reject]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const req = borrowRequestsCache.find(r => r.id === btn.dataset.reject);
        if (!req) return;
        btn.disabled = true;
        try {
          await updateDoc(doc(db, "borrowRequests", req.id), { status: 'Rejected' });
          showToast(`Request for "${req.bookTitle}" was rejected.`);
        } catch (error) {
          console.error("Error rejecting request in Firestore:", error);
          showToast('Failed to reject request in Firebase.', 'error');
          btn.disabled = false;
        }
      });
    });
  }

  /* ---------------------------------------------------------------------
     12. ISSUE BOOKS (request queue and book availability both live in
         Firestore)
  --------------------------------------------------------------------- */
  const issueBooksBody = document.getElementById('issueBooksBody');
  const issueBooksEmpty = document.getElementById('issueBooksEmpty');

  function renderIssueBooks() {
    const requests = borrowRequestsCache.filter(r => r.status === 'Approved');

    if (requests.length === 0) {
      issueBooksBody.innerHTML = '';
      issueBooksEmpty.hidden = false;
      return;
    }
    issueBooksEmpty.hidden = true;

    issueBooksBody.innerHTML = requests.map(r => `
      <tr>
        <td class="cell-strong">${escapeHtml(r.studentName)}</td>
        <td>${escapeHtml(r.rollNumber)}</td>
        <td>${escapeHtml(r.bookTitle)}</td>
        <td>${r.requestedDays || 14} days</td>
        <td>
          <button class="action-btn" data-issue="${r.id}">
            <span class="material-symbols-outlined">assignment_turned_in</span> Issue Book
          </button>
        </td>
      </tr>
    `).join('');

    issueBooksBody.querySelectorAll('[data-issue]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const req = borrowRequestsCache.find(r => r.id === btn.dataset.issue);
        if (!req) return;

        btn.disabled = true;

        const issueDate = todayISO();
        const dueDate = addDaysISO(issueDate, req.requestedDays || 14);

        try {
          // Book availability lives in Firestore now
          await updateDoc(doc(db, "books", req.bookId), { availability: 'Issued' });

          await addDoc(collection(db, "issuedBooks"), {
            requestId: req.id,
            studentName: req.studentName,
            rollNumber: req.rollNumber,
            phone: req.phone,
            year: req.year,
            bookId: req.bookId,
            bookTitle: req.bookTitle,
            issueDate,
            dueDate,
          });

          // Remove request from the issue queue
          await updateDoc(doc(db, "borrowRequests", req.id), { status: 'Issued' });
        } catch (error) {
          console.error("Error issuing book in Firestore:", error);
          showToast('Failed to issue book in Firebase.', 'error');
          btn.disabled = false;
          return;
        }

        showToast(`"${req.bookTitle}" issued to ${req.studentName}. Due ${formatDisplay(dueDate)}.`);
      });
    });
  }

  /* ---------------------------------------------------------------------
     13. RETURN BOOKS (issued-book record and book availability both live
         in Firestore)
  --------------------------------------------------------------------- */
  const returnBooksBody = document.getElementById('returnBooksBody');
  const returnBooksEmpty = document.getElementById('returnBooksEmpty');
  const FINE_PER_DAY = 5;

  function renderReturnBooks() {
    const issuedBooks = issuedBooksCache;

    if (issuedBooks.length === 0) {
      returnBooksBody.innerHTML = '';
      returnBooksEmpty.hidden = false;
      return;
    }
    returnBooksEmpty.hidden = true;

    returnBooksBody.innerHTML = issuedBooks.map(item => `
      <tr>
        <td class="cell-strong">${escapeHtml(item.studentName)}</td>
        <td>${escapeHtml(item.rollNumber)}</td>
        <td>${escapeHtml(item.bookTitle)}</td>
        <td>${formatDisplay(item.issueDate)}</td>
        <td>${formatDisplay(item.dueDate)}</td>
        <td>
          <button class="action-btn" data-return="${item.id}">
            <span class="material-symbols-outlined">assignment_return</span> Return Book
          </button>
        </td>
      </tr>
    `).join('');

    returnBooksBody.querySelectorAll('[data-return]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = issuedBooksCache.find(i => i.id === btn.dataset.return);
        if (!item) return;

        btn.disabled = true;

        const returnDate = todayISO();
        const daysLate = Math.max(0, daysBetween(item.dueDate, returnDate));
        const fineAmount = daysLate * FINE_PER_DAY;

        try {
          await updateDoc(doc(db, "books", item.bookId), { availability: 'Available' });

          // Save fine record (always logged, even if fine is ₹0, for a complete history)
          await addDoc(collection(db, "fines"), {
            studentName: item.studentName,
            rollNumber: item.rollNumber,
            bookTitle: item.bookTitle,
            dueDate: item.dueDate,
            returnDate,
            daysLate,
            fineAmount,
          });

          // Remove from issued list
          await deleteDoc(doc(db, "issuedBooks", item.id));
        } catch (error) {
          console.error("Error returning book in Firestore:", error);
          showToast('Failed to process the return in Firebase.', 'error');
          btn.disabled = false;
          return;
        }

        const fineMsg = fineAmount > 0 ? ` Fine: ₹${fineAmount} (${daysLate} day${daysLate === 1 ? '' : 's'} late).` : ' Returned on time.';
        showToast(`"${item.bookTitle}" returned.${fineMsg}`);
      });
    });
  }

  /* ---------------------------------------------------------------------
     14. DUE DATE EXTENSION REQUESTS (Firestore)
     Note: these requests are submitted from the student-facing flow in
     dashboard.js. This list starts empty and shows the empty state until
     requests exist in the "extensionRequests" collection.
  --------------------------------------------------------------------- */
  const extensionRequestsBody = document.getElementById('extensionRequestsBody');
  const extensionRequestsEmpty = document.getElementById('extensionRequestsEmpty');

  function renderExtensionRequests() {
    const requests = extensionRequestsCache.filter(r => r.status === 'Pending');

    if (requests.length === 0) {
      extensionRequestsBody.innerHTML = '';
      extensionRequestsEmpty.hidden = false;
      return;
    }
    extensionRequestsEmpty.hidden = true;

    extensionRequestsBody.innerHTML = requests.map(r => `
      <tr>
        <td class="cell-strong">${escapeHtml(r.studentName)}</td>
        <td>${escapeHtml(r.rollNumber)}</td>
        <td>${escapeHtml(r.bookTitle)}</td>
        <td>${formatDisplay(r.currentDueDate)}</td>
        <td>
          <div class="table-actions">
            <button class="approve-btn" data-ext-approve="${r.id}">
              <span class="material-symbols-outlined">check</span> Approve
            </button>
            <button class="reject-btn" data-ext-reject="${r.id}">
              <span class="material-symbols-outlined">close</span> Reject
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    extensionRequestsBody.querySelectorAll('[data-ext-approve]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const req = extensionRequestsCache.find(r => r.id === btn.dataset.extApprove);
        if (!req) return;

        btn.disabled = true;
        const newDueDate = addDaysISO(req.currentDueDate, 7);

        try {
          // Extend the matching issued book's due date
          const issuedItem = issuedBooksCache.find(i => i.id === req.issuedBookId);
          if (issuedItem) {
            await updateDoc(doc(db, "issuedBooks", issuedItem.id), { dueDate: newDueDate });
          }

          await updateDoc(doc(db, "extensionRequests", req.id), {
            status: 'Approved',
            currentDueDate: newDueDate,
          });
        } catch (error) {
          console.error("Error approving extension in Firestore:", error);
          showToast('Failed to approve extension in Firebase.', 'error');
          btn.disabled = false;
          return;
        }

        showToast(`Due date extended to ${formatDisplay(newDueDate)}.`);
      });
    });

    extensionRequestsBody.querySelectorAll('[data-ext-reject]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const req = extensionRequestsCache.find(r => r.id === btn.dataset.extReject);
        if (!req) return;
        btn.disabled = true;
        try {
          await updateDoc(doc(db, "extensionRequests", req.id), { status: 'Rejected' });
          showToast('Extension request rejected.');
        } catch (error) {
          console.error("Error rejecting extension in Firestore:", error);
          showToast('Failed to reject extension in Firebase.', 'error');
          btn.disabled = false;
        }
      });
    });
  }

  /* ---------------------------------------------------------------------
     15. FINE DETAILS (Firestore)
  --------------------------------------------------------------------- */
  const fineDetailsBody = document.getElementById('fineDetailsBody');
  const fineDetailsEmpty = document.getElementById('fineDetailsEmpty');

  function renderFineDetails() {
    const fines = [...finesCache].sort((a, b) => b.returnDate.localeCompare(a.returnDate));

    if (fines.length === 0) {
      fineDetailsBody.innerHTML = '';
      fineDetailsEmpty.hidden = false;
      return;
    }
    fineDetailsEmpty.hidden = true;

    fineDetailsBody.innerHTML = fines.map(f => `
      <tr>
        <td class="cell-strong">${escapeHtml(f.studentName)}</td>
        <td>${escapeHtml(f.rollNumber)}</td>
        <td>${escapeHtml(f.bookTitle)}</td>
        <td>${formatDisplay(f.dueDate)}</td>
        <td>${formatDisplay(f.returnDate)}</td>
        <td>${f.daysLate}</td>
        <td>${f.fineAmount > 0 ? `<span class="badge badge-danger">₹${f.fineAmount}</span>` : `<span class="badge badge-success">₹0</span>`}</td>
      </tr>
    `).join('');
  }

  /* ---------------------------------------------------------------------
     16. Init
  --------------------------------------------------------------------- */
  subscribeToBooks();
  subscribeToAdminProfile();
  subscribeToBorrowRequests();
  subscribeToIssuedBooks();
  subscribeToExtensionRequests();
  subscribeToFines();
  refreshAll();

  window.addEventListener('load', () => {
    const loader = document.getElementById('appLoader');
    setTimeout(() => loader.classList.add('hidden'), 450);
  });

})();