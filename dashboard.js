/* ==========================================================================
   LibraTech / DYP Library Portal — Student Dashboard Scripts
   Books, borrow requests, issued books, extension requests, and fines
   all live in Firestore now, synced live via onSnapshot — this is what
   makes the app work in real time across two different devices: a
   request made here shows up on the admin's device instantly, and
   whatever the admin approves/issues/returns shows up back here.
   Profile, saved list, and read-notification state stay in
   localStorage, since they're personal to this browser/device and
   don't need to sync anywhere. Nothing here is seeded with sample data.
   ========================================================================== */

import { db, collection, onSnapshot, addDoc } from "./firebase.js";

(() => {
  'use strict';

  /* ---------------------------------------------------------------------
     0. Storage keys — per-device only. Shared/operational data (books,
        requests, loans, fines) all lives in Firestore, see below.
  --------------------------------------------------------------------- */
  const KEYS = {
    PROFILE: 'ldms_student_profile',
    SAVED_BOOKS: 'ldms_saved_books',
    READ_NOTIFS: 'ldms_read_notifications',
  };

  function getData(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : (key === KEYS.PROFILE ? null : []);
    } catch (err) {
      console.error(`Failed to read ${key} from localStorage`, err);
      return key === KEYS.PROFILE ? null : [];
    }
  }

  function setData(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.error(`Failed to write ${key} to localStorage`, err);
      showToast('Storage error — changes could not be saved.', 'error');
      return false;
    }
  }

  [KEYS.SAVED_BOOKS, KEYS.READ_NOTIFS].forEach(key => {
    if (localStorage.getItem(key) === null) setData(key, []);
  });

  /* ---------------------------------------------------------------------
     0b. Books, borrow requests, issued books, extension requests, and
         fines — all Firestore, live-synced. Same collections the admin
         dashboard reads and writes.
  --------------------------------------------------------------------- */
  let booksCache = [];
  let borrowRequestsCache = [];
  let issuedBooksCache = [];
  let extensionRequestsCache = [];
  let finesCache = [];

  function subscribeToBooks() {
    return onSnapshot(
      collection(db, "books"),
      (snapshot) => {
        booksCache = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        refreshAll();
      },
      (error) => {
        console.error("Firestore books error:", error);
        showToast("Could not load the catalog from Firebase.", "error");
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
        refreshAll();
      },
      (error) => {
        console.error("Firestore borrow requests error:", error);
        showToast("Could not load your requests from Firebase.", "error");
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
        refreshAll();
      },
      (error) => {
        console.error("Firestore issued books error:", error);
        showToast("Could not load your loans from Firebase.", "error");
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
        refreshAll();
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
        refreshAll();
      },
      (error) => {
        console.error("Firestore fines error:", error);
        showToast("Could not load your history from Firebase.", "error");
      }
    );
  }

  /* ---------------------------------------------------------------------
     1. Small utilities
  --------------------------------------------------------------------- */
  const genId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const todayISO = () => new Date().toISOString().slice(0, 10);
  const DUE_SOON_DAYS = 2; // notify/flag a loan once this many days (or fewer) remain
  const addDaysISO = (isoDate, days) => {
    const d = new Date(isoDate);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const daysBetween = (fromISO, toISO) => Math.round((new Date(toISO) - new Date(fromISO)) / 86400000);
  const formatDisplay = (iso) => !iso ? '—' : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const escapeHtml = (str = '') => String(str).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const initials = (name = '') => name.trim().split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase() || '?';

  /* ---------------------------------------------------------------------
     2. Toast
  --------------------------------------------------------------------- */
  const toast = document.getElementById('toast');
  const toastIcon = document.getElementById('toastIcon');
  const toastMessage = document.getElementById('toastMessage');
  let toastTimer;

  function showToast(message, type = 'success') {
    toastMessage.textContent = message;
    toastIcon.textContent = type === 'error' ? 'error' : 'check_circle';
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
  }

  /* ---------------------------------------------------------------------
     3. Profile
  --------------------------------------------------------------------- */
  function getProfile() { return getData(KEYS.PROFILE); }
  function hasProfile() {
    const p = getProfile();
    return !!(p && p.fullName && p.rollNumber && p.year && p.phone);
  }

  function requireProfile(actionLabel) {
    if (hasProfile()) return true;
    showToast(`Set up your profile before you ${actionLabel}.`, 'error');
    switchView('view-settings');
    document.getElementById('profileFullName').focus();
    return false;
  }

  /* ---------------------------------------------------------------------
     4. View routing (sidebar + any [data-nav] element)
  --------------------------------------------------------------------- */
  const views = document.querySelectorAll('.view');
  const sideLinks = document.querySelectorAll('.side-link');

  function switchView(targetId) {
    views.forEach(v => v.classList.toggle('active', v.id === targetId));
    sideLinks.forEach(link => link.classList.toggle('active', link.dataset.target === targetId));
    window.scrollTo({ top: 0, behavior: 'smooth' });
    closeSidebar();
  }

  sideLinks.forEach(link => {
    link.addEventListener('click', (e) => { e.preventDefault(); switchView(link.dataset.target); });
  });
  document.querySelectorAll('[data-nav]').forEach(el => {
    el.addEventListener('click', (e) => { e.preventDefault(); switchView(el.dataset.nav); });
  });

  // Topbar profile chip -> Settings
  document.getElementById('topbarProfileBtn').addEventListener('click', () => switchView('view-settings'));
  // Notification bell -> Notifications
  document.getElementById('notifBellBtn').addEventListener('click', () => switchView('view-notifications'));

  /* ---------------------------------------------------------------------
     5. Mobile sidebar toggle
  --------------------------------------------------------------------- */
  const sidebar = document.getElementById('sidebar');
  const sidebarToggle = document.getElementById('sidebarToggle');
  const sidebarOverlay = document.getElementById('sidebarOverlay');

  function openSidebar() { sidebar.classList.add('open'); sidebarOverlay.classList.add('show'); }
  function closeSidebar() { sidebar.classList.remove('open'); sidebarOverlay.classList.remove('show'); }

  sidebarToggle.addEventListener('click', () => {
    sidebar.classList.contains('open') ? closeSidebar() : openSidebar();
  });
  sidebarOverlay.addEventListener('click', closeSidebar);

  /* ---------------------------------------------------------------------
     6. Ripple (for [data-ripple] buttons rendered dynamically too)
  --------------------------------------------------------------------- */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ripple]');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    btn.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove());
  });

  /* ---------------------------------------------------------------------
     7. Cover color helpers (cycle through the existing palette classes)
  --------------------------------------------------------------------- */
  const LOAN_COLORS = ['lc-1', 'lc-2', 'lc-3'];
  const REC_COLORS = ['rc-1', 'rc-2', 'rc-3'];
  const BOOK_COLORS = ['bc-1', 'bc-2', 'bc-3', 'bc-4', 'bc-5', 'bc-6'];
  const colorFor = (list, id) => {
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    return list[hash % list.length];
  };

  /* =======================================================================
     MASTER REFRESH — re-renders every view from current localStorage state.
     Called after every mutation so stats/badges/lists stay in sync, and
     also wired to the 'storage' event for cross-tab / cross-dashboard sync.
  ======================================================================= */
  function refreshAll() {
    renderTopbarProfile();
    renderWelcomeBanner();
    renderStats();
    renderOverviewLoans();
    renderSavedList();
    renderCatalog();
    renderLoansTable();
    renderHistoryTable();
    renderNotifications();
  }
  window.addEventListener('storage', refreshAll);

  /* ---------------------------------------------------------------------
     8. Topbar identity + welcome banner
  --------------------------------------------------------------------- */
  function renderTopbarProfile() {
    const profile = getProfile();
    const avatar = document.getElementById('topbarAvatar');
    const nameEl = document.getElementById('topbarName');
    const rollEl = document.getElementById('topbarRollNo');

    if (profile && profile.fullName) {
      avatar.innerHTML = profile.avatar
        ? `<img src="${profile.avatar}" alt="${escapeHtml(profile.fullName)}">`
        : escapeHtml(initials(profile.fullName));
      nameEl.textContent = profile.fullName;
      rollEl.textContent = profile.rollNumber || '';
    } else {
      avatar.innerHTML = '?';
      nameEl.textContent = 'Set up profile';
      rollEl.textContent = 'Tap to get started';
    }
  }

  function renderWelcomeBanner() {
    const profile = getProfile();
    const eyebrow = document.getElementById('welcomeEyebrow');
    const title = document.getElementById('welcomeTitle');
    const message = document.getElementById('welcomeMessage');
    const ctaIcon = document.getElementById('welcomeCtaIcon');
    const ctaText = document.getElementById('welcomeCtaText');
    const cta = document.getElementById('welcomeCta');

    if (hasProfile()) {
      const issuedBooks = myIssuedBooks();
      const dueSoon = issuedBooks.filter(i => daysBetween(todayISO(), i.dueDate) <= DUE_SOON_DAYS).length;
      const firstName = profile.fullName.split(' ')[0];

      eyebrow.textContent = 'Welcome back';
      title.textContent = `Hi ${firstName}, ready to pick up where you left off?`;
      message.innerHTML = issuedBooks.length
        ? `You have <strong>${issuedBooks.length} book${issuedBooks.length === 1 ? '' : 's'}</strong> checked out${dueSoon ? `, <strong>${dueSoon} due soon</strong>` : ''}.`
        : `You don't have any books checked out. Browse the catalog to request one.`;
      ctaIcon.textContent = 'manage_search';
      ctaText.textContent = 'Browse Catalog';
      cta.onclick = () => switchView('view-catalog');
    } else {
      eyebrow.textContent = 'Welcome';
      title.textContent = 'Welcome to your library dashboard';
      message.textContent = 'Set up your profile with your name and roll number to start requesting books.';
      ctaIcon.textContent = 'person_add';
      ctaText.textContent = 'Set Up Profile';
      cta.onclick = () => switchView('view-settings');
    }
  }

  /* ---------------------------------------------------------------------
     9. Data helpers scoped to "this" student (matched by roll number)
  --------------------------------------------------------------------- */
  function myIssuedBooks() {
    const profile = getProfile();
    if (!profile) return [];
    return issuedBooksCache.filter(i => i.rollNumber === profile.rollNumber);
  }
  function myBorrowRequests() {
    const profile = getProfile();
    if (!profile) return [];
    return borrowRequestsCache.filter(r => r.rollNumber === profile.rollNumber);
  }
  function myExtensionRequests() {
    const profile = getProfile();
    if (!profile) return [];
    return extensionRequestsCache.filter(r => r.rollNumber === profile.rollNumber);
  }
  function myFines() {
    const profile = getProfile();
    if (!profile) return [];
    return finesCache.filter(f => f.rollNumber === profile.rollNumber);
  }

  /* ---------------------------------------------------------------------
     10. Stats
  --------------------------------------------------------------------- */
  function renderStats() {
    const issued = myIssuedBooks();
    const dueSoon = issued.filter(i => daysBetween(todayISO(), i.dueDate) <= DUE_SOON_DAYS).length;
    const returned = myFines().length;
    const saved = getData(KEYS.SAVED_BOOKS).length;

    document.getElementById('statBorrowed').textContent = issued.length;
    document.getElementById('statDueSoon').textContent = dueSoon;
    document.getElementById('statReturned').textContent = returned;
    document.getElementById('statSaved').textContent = saved;
  }

  /* ---------------------------------------------------------------------
     11. Overview — Current Loans panel
  --------------------------------------------------------------------- */
  function renderOverviewLoans() {
    const list = document.getElementById('overviewLoanList');
    const empty = document.getElementById('overviewLoanEmpty');
    const issued = myIssuedBooks();

    if (issued.length === 0) { list.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;

    list.innerHTML = issued.slice(0, 4).map(item => {
      const daysLeft = daysBetween(todayISO(), item.dueDate);
      const tag = daysLeft < 0
        ? '<span class="tag tag-warning">Overdue</span>'
        : daysLeft <= DUE_SOON_DAYS
          ? '<span class="tag tag-warning">Due soon</span>'
          : '<span class="tag tag-ok">On track</span>';
      return `
        <li class="loan-item">
          <span class="loan-cover ${colorFor(LOAN_COLORS, item.id)}"><span class="material-symbols-rounded">book_2</span></span>
          <div class="loan-info">
            <strong>${escapeHtml(item.bookTitle)}</strong>
            <span>${daysLeft < 0 ? `${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? '' : 's'} overdue` : `Due in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}</span>
          </div>
          ${tag}
        </li>`;
    }).join('');
  }

  /* ---------------------------------------------------------------------
     12. Overview — Saved for Later panel
  --------------------------------------------------------------------- */
  function renderSavedList() {
    const list = document.getElementById('savedList');
    const empty = document.getElementById('savedEmpty');
    const savedIds = getData(KEYS.SAVED_BOOKS);
    const books = booksCache;
    const savedBooks = savedIds.map(id => books.find(b => b.id === id)).filter(Boolean);

    if (savedBooks.length === 0) { list.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;

    list.innerHTML = savedBooks.map(book => `
      <li class="rec-item">
        <span class="rec-cover ${colorFor(REC_COLORS, book.id)}"><span class="material-symbols-rounded">auto_stories</span></span>
        <div class="loan-info">
          <strong>${escapeHtml(book.title)}</strong>
          <span>${escapeHtml(book.author)}</span>
        </div>
        <button class="chip-btn" data-request-id="${book.id}">Borrow</button>
      </li>
    `).join('');

    list.querySelectorAll('[data-request-id]').forEach(btn => {
      btn.addEventListener('click', () => requestBorrow(btn.dataset.requestId));
    });
  }

  /* ---------------------------------------------------------------------
     13. Catalog
  --------------------------------------------------------------------- */
  let activeCategory = 'all';

  function renderFilterChips() {
    const studentYear = (getProfile() || {}).year;
    const books = booksCache.filter(b => !studentYear || b.year === studentYear);
    const categories = [...new Set(books.map(b => b.category).filter(Boolean))].sort();
    const chipsEl = document.getElementById('filterChips');

    const chips = ['all', ...categories];
    chipsEl.innerHTML = chips.map(cat => `
      <button class="filter-chip ${cat === activeCategory ? 'active' : ''}" data-filter="${escapeHtml(cat)}">
        ${cat === 'all' ? 'All' : escapeHtml(cat)}
      </button>
    `).join('');

    chipsEl.querySelectorAll('.filter-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        activeCategory = chip.dataset.filter;
        renderCatalog();
      });
    });
  }

  function renderCatalog() {
    renderFilterChips();

    const studentYear = (getProfile() || {}).year;
    const yearNote = document.getElementById('yearScopeNote');
    if (studentYear) {
      yearNote.hidden = false;
      yearNote.innerHTML = `<span class="material-symbols-rounded">filter_alt</span> Showing books for <strong>${escapeHtml(studentYear)}</strong>, based on your profile.`;
    } else {
      yearNote.hidden = false;
      yearNote.innerHTML = `<span class="material-symbols-rounded">info</span> Showing books for all years — set your year in <a href="#settings" data-nav="view-settings">Settings</a> to see only your year's titles.`;
      yearNote.querySelector('[data-nav]')?.addEventListener('click', (e) => { e.preventDefault(); switchView('view-settings'); });
    }

    const allBooks = booksCache;
    const books = allBooks.filter(b => !studentYear || b.year === studentYear);
    const query = (document.getElementById('catalogSearch').value || '').trim().toLowerCase();
    const pendingBookIds = new Set(myBorrowRequests().filter(r => r.status === 'Pending' || r.status === 'Approved').map(r => r.bookId));
    const savedIds = new Set(getData(KEYS.SAVED_BOOKS));

    const filtered = books.filter(book => {
      const matchesCategory = activeCategory === 'all' || book.category === activeCategory;
      const matchesQuery = !query || book.title.toLowerCase().includes(query) || book.author.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });

    const grid = document.getElementById('bookGrid');
    const empty = document.getElementById('catalogEmpty');

    if (allBooks.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = '<span class="material-symbols-rounded">menu_book</span>The catalog is empty right now — check back soon.';
      return;
    }
    if (books.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = `<span class="material-symbols-rounded">menu_book</span>No titles for ${escapeHtml(studentYear)} yet — check back soon.`;
      return;
    }
    if (filtered.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = '<span class="material-symbols-rounded">search_off</span>No titles match your search.';
      return;
    }
    empty.hidden = true;

    grid.innerHTML = filtered.map((book, i) => {
      const isIssued = book.availability === 'Issued';
      const isPending = pendingBookIds.has(book.id);
      const isSaved = savedIds.has(book.id);
      const disabled = isIssued || isPending;
      const label = isPending ? 'Requested' : isIssued ? 'Currently Issued' : 'Borrow';
      const icon = isPending ? 'schedule' : isIssued ? 'block' : 'add_task';

      const coverInner = book.cover
        ? `<img src="${book.cover}" alt="${escapeHtml(book.title)} cover">`
        : `<span class="material-symbols-rounded">menu_book</span>`;

      return `
        <article class="book-card" style="animation-delay:${Math.min(i, 8) * 0.05}s">
          <button class="bookmark-btn ${isSaved ? 'saved' : ''}" data-save-id="${book.id}" aria-label="Save for later">
            <span class="material-symbols-rounded">${isSaved ? 'bookmark' : 'bookmark_border'}</span>
          </button>
          <div class="book-cover ${book.cover ? '' : colorFor(BOOK_COLORS, book.id)}">${coverInner}</div>
          <h3>${escapeHtml(book.title)}</h3>
          <span class="book-author">${escapeHtml(book.author)}</span>
          <div class="book-meta">
            <span class="avail-tag ${isIssued ? 'out' : 'avail'}">${isIssued ? 'Issued' : 'Available'}</span>
            <span class="avail-tag" style="color:var(--ink-300); font-weight:500;">${escapeHtml(book.category)}</span>
          </div>
          <button class="btn ${disabled ? 'btn-secondary' : 'btn-primary'} book-borrow-btn" data-ripple data-borrow-id="${book.id}" ${disabled ? 'disabled' : ''}>
            <span class="material-symbols-rounded">${icon}</span>
            <span>${label}</span>
          </button>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-borrow-id]:not([disabled])').forEach(btn => {
      btn.addEventListener('click', () => requestBorrow(btn.dataset.borrowId));
    });
    grid.querySelectorAll('[data-save-id]').forEach(btn => {
      btn.addEventListener('click', () => toggleSaved(btn.dataset.saveId));
    });
  }

  document.getElementById('catalogSearch').addEventListener('input', renderCatalog);

  function toggleSaved(bookId) {
    const saved = getData(KEYS.SAVED_BOOKS);
    const idx = saved.indexOf(bookId);
    if (idx === -1) { saved.push(bookId); showToast('Saved for later.'); }
    else { saved.splice(idx, 1); showToast('Removed from saved list.'); }
    setData(KEYS.SAVED_BOOKS, saved);
    refreshAll();
  }

  /* ---------------------------------------------------------------------
     13b. Borrow duration modal
  --------------------------------------------------------------------- */
  const borrowModal = document.getElementById('borrowModal');
  const borrowModalBookTitle = document.getElementById('borrowModalBookTitle');
  const durationChips = document.getElementById('durationChips');
  const borrowDaysInput = document.getElementById('borrowDays');
  const borrowDaysError = document.getElementById('borrowDaysError');
  const borrowReturnPreview = document.getElementById('borrowReturnPreview');
  const borrowReturnDateInput = borrowModal.querySelector('input[type="date"]');
  let pendingBorrowBookId = null;

  function openBorrowModal(book) {
    pendingBorrowBookId = book.id;
    borrowModalBookTitle.textContent = book.title;
    borrowDaysInput.classList.remove('field-invalid');
    borrowDaysError.textContent = '';
    borrowReturnDateInput.min = addDaysISO(todayISO(), 1);
    borrowReturnDateInput.max = addDaysISO(todayISO(), 30);
    syncFromDays(14);
    borrowModal.classList.add('show');
  }

  function closeBorrowModal() {
    borrowModal.classList.remove('show');
    pendingBorrowBookId = null;
  }

  function setActiveChip(days) {
    durationChips.querySelectorAll('.filter-chip').forEach(c => {
      c.classList.toggle('active', c.dataset.days === String(days));
    });
  }

  function updatePreviewText(dateStr) {
    borrowReturnPreview.textContent = formatDisplay(dateStr);
  }

  // Days (chip or number input) is the source of truth -> updates the date picker
  function syncFromDays(days) {
    days = Math.min(30, Math.max(1, parseInt(days, 10) || 14));
    borrowDaysInput.value = days;
    borrowDaysInput.classList.remove('field-invalid');
    borrowDaysError.textContent = '';
    setActiveChip(days);
    const dateStr = addDaysISO(todayISO(), days);
    borrowReturnDateInput.value = dateStr;
    updatePreviewText(dateStr);
  }

  // Date picker is the source of truth -> updates the days field and chips
  function syncFromDate(dateStr) {
    if (!dateStr) return;
    let days = daysBetween(todayISO(), dateStr);
    days = Math.min(30, Math.max(1, days));
    const clampedDate = addDaysISO(todayISO(), days);
    borrowReturnDateInput.value = clampedDate;
    borrowDaysInput.value = days;
    borrowDaysInput.classList.remove('field-invalid');
    borrowDaysError.textContent = '';
    setActiveChip(days);
    updatePreviewText(clampedDate);
  }

  durationChips.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => syncFromDays(chip.dataset.days));
  });

  borrowDaysInput.addEventListener('input', () => {
    if (!borrowDaysInput.value) return;
    syncFromDays(borrowDaysInput.value);
  });

  borrowReturnDateInput.addEventListener('change', () => syncFromDate(borrowReturnDateInput.value));

  document.getElementById('closeBorrowModal').addEventListener('click', closeBorrowModal);
  document.getElementById('cancelBorrowModal').addEventListener('click', closeBorrowModal);
  borrowModal.addEventListener('click', (e) => { if (e.target === borrowModal) closeBorrowModal(); });

  document.getElementById('confirmBorrowModal').addEventListener('click', () => {
    const days = parseInt(borrowDaysInput.value, 10);
    if (!days || days < 1 || days > 30) {
      borrowDaysInput.classList.add('field-invalid');
      borrowDaysError.textContent = 'Enter a number of days between 1 and 30.';
      return;
    }
    submitBorrowRequest(pendingBorrowBookId, days);
    closeBorrowModal();
  });

  function requestBorrow(bookId) {
    if (!requireProfile('borrow a book')) return;

    const books = booksCache;
    const book = books.find(b => b.id === bookId);
    if (!book) return;

    if (book.availability === 'Issued') {
      showToast('This title is currently issued to another student.', 'error');
      return;
    }

    const existing = myBorrowRequests().find(r => r.bookId === bookId && (r.status === 'Pending' || r.status === 'Approved'));
    if (existing) {
      showToast('You already have a pending request for this title.', 'error');
      return;
    }

    openBorrowModal(book);
  }

  async function submitBorrowRequest(bookId, requestedDays) {
    const books = booksCache;
    const book = books.find(b => b.id === bookId);
    if (!book) return;

    const profile = getProfile();

    try {
      await addDoc(collection(db, "borrowRequests"), {
        studentName: profile.fullName,
        rollNumber: profile.rollNumber,
        year: profile.year,
        phone: profile.phone,
        bookId: book.id,
        bookTitle: book.title,
        requestDate: todayISO(),
        requestedDays,
        status: 'Pending',
      });
    } catch (error) {
      console.error("Error creating borrow request in Firestore:", error);
      showToast('Failed to send request to Firebase.', 'error');
      return;
    }

    showToast(`Request sent for "${book.title}" — ${requestedDays} day${requestedDays === 1 ? '' : 's'}. Waiting on admin approval.`);
  }

  /* ---------------------------------------------------------------------
     14. My Loans table
  --------------------------------------------------------------------- */
  function renderLoansTable() {
    const body = document.getElementById('loansTableBody');
    const empty = document.getElementById('loansEmpty');
    const issued = myIssuedBooks();

    setBadge('badgeLoans', issued.length);

    if (issued.length === 0) { body.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;

    const pendingExtIds = new Set(myExtensionRequests().filter(r => r.status === 'Pending').map(r => r.issuedBookId));

    body.innerHTML = issued.map(item => {
      const daysLeft = daysBetween(todayISO(), item.dueDate);
      const tag = daysLeft < 0
        ? '<span class="tag tag-warning">Overdue</span>'
        : daysLeft <= DUE_SOON_DAYS
          ? '<span class="tag tag-warning">Due soon</span>'
          : '<span class="tag tag-ok">On track</span>';
      const extRequested = pendingExtIds.has(item.id);

      return `
        <tr>
          <td class="title-cell">
            <span class="loan-cover sm ${colorFor(LOAN_COLORS, item.id)}"><span class="material-symbols-rounded">book_2</span></span>
            ${escapeHtml(item.bookTitle)}
          </td>
          <td>${formatDisplay(item.issueDate)}</td>
          <td>${formatDisplay(item.dueDate)}</td>
          <td>${tag}</td>
          <td>
            <button class="text-btn" data-renew-id="${item.id}" ${extRequested ? 'disabled' : ''}>
              ${extRequested ? 'Extension Requested' : 'Renew'}
            </button>
          </td>
        </tr>`;
    }).join('');

    body.querySelectorAll('[data-renew-id]:not([disabled])').forEach(btn => {
      btn.addEventListener('click', () => requestExtension(btn.dataset.renewId));
    });
  }

  async function requestExtension(issuedBookId) {
    if (!requireProfile('request a renewal')) return;

    const item = issuedBooksCache.find(i => i.id === issuedBookId);
    if (!item) return;

    const alreadyPending = extensionRequestsCache.some(r => r.issuedBookId === issuedBookId && r.status === 'Pending');
    if (alreadyPending) {
      showToast('An extension request is already pending for this book.', 'error');
      return;
    }

    try {
      await addDoc(collection(db, "extensionRequests"), {
        issuedBookId: item.id,
        studentName: item.studentName,
        rollNumber: item.rollNumber,
        bookTitle: item.bookTitle,
        currentDueDate: item.dueDate,
        status: 'Pending',
      });
    } catch (error) {
      console.error("Error creating extension request in Firestore:", error);
      showToast('Failed to send renewal request to Firebase.', 'error');
      return;
    }

    showToast(`Renewal requested for "${item.bookTitle}".`);
  }

  /* ---------------------------------------------------------------------
     15. History table
  --------------------------------------------------------------------- */
  function renderHistoryTable() {
    const body = document.getElementById('historyTableBody');
    const empty = document.getElementById('historyEmpty');
    const fines = [...myFines()].sort((a, b) => b.returnDate.localeCompare(a.returnDate));

    if (fines.length === 0) { body.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;

    body.innerHTML = fines.map(f => `
      <tr>
        <td class="title-cell">${escapeHtml(f.bookTitle)}</td>
        <td>${formatDisplay(f.returnDate)}</td>
        <td>${f.daysLate}</td>
        <td>${f.fineAmount > 0 ? `₹${f.fineAmount}` : '—'}</td>
        <td><span class="tag tag-neutral">Returned</span></td>
      </tr>
    `).join('');
  }

  /* ---------------------------------------------------------------------
     16. Notifications (derived from real state, nothing hardcoded)
  --------------------------------------------------------------------- */
  function buildNotifications() {
    const notifs = [];
    const issued = myIssuedBooks();

    issued.forEach(item => {
      const daysLeft = daysBetween(todayISO(), item.dueDate);
      if (daysLeft < 0) {
        notifs.push({
          id: `overdue-${item.id}`,
          type: 'warning', icon: 'error',
          title: `"${item.bookTitle}" is overdue`,
          detail: `It was due ${formatDisplay(item.dueDate)}. Return it to avoid further fines.`,
        });
      } else if (daysLeft <= DUE_SOON_DAYS) {
        notifs.push({
          id: `duesoon-${item.id}`,
          type: 'warning', icon: 'schedule',
          title: `"${item.bookTitle}" is due in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
          detail: 'Renew now if you need more time.',
        });
      }
    });

    myBorrowRequests().forEach(r => {
      if (r.status === 'Approved') {
        notifs.push({ id: `borrow-approved-${r.id}`, type: 'info', icon: 'check_circle',
          title: `Request approved: "${r.bookTitle}"`, detail: 'Waiting for the library to hand it out.' });
      } else if (r.status === 'Rejected') {
        notifs.push({ id: `borrow-rejected-${r.id}`, type: 'warning', icon: 'cancel',
          title: `Request declined: "${r.bookTitle}"`, detail: 'Contact the library desk for details.' });
      }
    });

    myExtensionRequests().forEach(r => {
      if (r.status === 'Approved') {
        notifs.push({ id: `ext-approved-${r.id}`, type: 'ok', icon: 'task_alt',
          title: `Renewal approved: "${r.bookTitle}"`, detail: `New due date: ${formatDisplay(r.currentDueDate)}.` });
      } else if (r.status === 'Rejected') {
        notifs.push({ id: `ext-rejected-${r.id}`, type: 'warning', icon: 'cancel',
          title: `Renewal declined: "${r.bookTitle}"`, detail: 'The current due date still applies.' });
      }
    });

    myFines().forEach(f => {
      notifs.push({
        id: `returned-${f.id}`, type: 'ok', icon: 'task_alt',
        title: `"${f.bookTitle}" return confirmed`,
        detail: f.fineAmount > 0 ? `A fine of ₹${f.fineAmount} was recorded for ${f.daysLate} late day${f.daysLate === 1 ? '' : 's'}.` : 'Thanks for returning it on time.',
      });
    });

    return notifs;
  }

  function renderNotifications() {
    const listEl = document.getElementById('notifList');
    const empty = document.getElementById('notifEmpty');
    const notifs = buildNotifications();
    const readIds = new Set(getData(KEYS.READ_NOTIFS));

    const unreadCount = notifs.filter(n => !readIds.has(n.id)).length;
    setBadge('badgeNotifications', unreadCount);
    document.getElementById('notifDot').hidden = unreadCount === 0;

    if (notifs.length === 0) { listEl.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;

    listEl.innerHTML = notifs.map(n => `
      <li class="notif-item ${readIds.has(n.id) ? '' : 'unread'}">
        <span class="notif-icon ${n.type}"><span class="material-symbols-rounded">${n.icon}</span></span>
        <div>
          <strong>${escapeHtml(n.title)}</strong>
          <span>${escapeHtml(n.detail)}</span>
        </div>
      </li>
    `).join('');
  }

  document.getElementById('markAllReadBtn').addEventListener('click', () => {
    const ids = buildNotifications().map(n => n.id);
    setData(KEYS.READ_NOTIFS, ids);
    renderNotifications();
    showToast('All notifications marked as read.');
  });

  function setBadge(id, count) {
    const el = document.getElementById(id);
    el.textContent = count;
    el.hidden = count === 0;
  }

  /* ---------------------------------------------------------------------
     17. Settings — profile form + preference toggles
  --------------------------------------------------------------------- */
  const profileForm = document.getElementById('profileForm');
  const savedNote = document.getElementById('profileSavedNote');
  const avatarPreview = document.getElementById('avatarPreview');
  const profileAvatarInput = document.getElementById('profileAvatarInput');
  const avatarUploadTrigger = document.getElementById('avatarUploadTrigger');
  const avatarRemoveBtn = document.getElementById('avatarRemoveBtn');
  let pendingAvatarDataUrl = '';

  function setAvatarPreview(dataUrl) {
    pendingAvatarDataUrl = dataUrl || '';
    if (pendingAvatarDataUrl) {
      avatarPreview.innerHTML = `<img src="${pendingAvatarDataUrl}" alt="Profile photo">`;
      avatarPreview.classList.add('has-photo');
      avatarUploadTrigger.hidden = true;
      avatarRemoveBtn.hidden = false;
    } else {
      avatarPreview.innerHTML = '<span class="material-symbols-rounded">person</span>';
      avatarPreview.classList.remove('has-photo');
      avatarUploadTrigger.hidden = false;
      avatarRemoveBtn.hidden = true;
    }
  }

  const avatarPreviewModal = document.getElementById('avatarPreviewModal');
  const avatarPreviewLargeImg = document.getElementById('avatarPreviewLargeImg');

  function openAvatarPreviewModal() {
    if (!pendingAvatarDataUrl) return;
    avatarPreviewLargeImg.src = pendingAvatarDataUrl;
    avatarPreviewModal.classList.add('show');
  }
  function closeAvatarPreviewModal() {
    avatarPreviewModal.classList.remove('show');
  }

  avatarPreview.addEventListener('click', openAvatarPreviewModal);
  document.getElementById('closeAvatarPreviewModal').addEventListener('click', closeAvatarPreviewModal);
  avatarPreviewModal.addEventListener('click', (e) => { if (e.target === avatarPreviewModal) closeAvatarPreviewModal(); });

  avatarUploadTrigger.addEventListener('click', () => profileAvatarInput.click());

  profileAvatarInput.addEventListener('change', () => {
    const file = profileAvatarInput.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please choose an image file.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setAvatarPreview(reader.result);
    reader.readAsDataURL(file);
  });

  avatarRemoveBtn.addEventListener('click', () => {
    profileAvatarInput.value = '';
    setAvatarPreview('');
  });

  function loadProfileIntoForm() {
    const p = getProfile() || {};
    document.getElementById('profileFullName').value = p.fullName || '';
    document.getElementById('profileRollNumber').value = p.rollNumber || '';
    document.getElementById('profileYear').value = p.year || '';
    document.getElementById('profilePhone').value = p.phone || '';
    document.getElementById('profileEmail').value = p.email || '';
    document.getElementById('prefEmailReminders').checked = !!(p.prefs && p.prefs.emailReminders);
    document.getElementById('prefNewArrivals').checked = !!(p.prefs && p.prefs.newArrivals);
    setAvatarPreview(p.avatar || '');
  }
  loadProfileIntoForm();

  function validateField(input, errorEl, message) {
    input.classList.toggle('field-invalid', Boolean(message));
    if (errorEl) errorEl.textContent = message || '';
    return !message;
  }

  profileForm.addEventListener('submit', (e) => {
    e.preventDefault();

    const fullName = document.getElementById('profileFullName');
    const rollNumber = document.getElementById('profileRollNumber');
    const year = document.getElementById('profileYear');
    const phone = document.getElementById('profilePhone');
    const email = document.getElementById('profileEmail');

    const validName = validateField(fullName, document.getElementById('profileFullNameError'), fullName.value.trim() ? '' : 'Full name is required.');
    const validRoll = validateField(rollNumber, document.getElementById('profileRollNumberError'), rollNumber.value.trim() ? '' : 'Roll number is required.');
    const validYear = validateField(year, document.getElementById('profileYearError'), year.value ? '' : 'Please select your year.');
    const validPhone = validateField(phone, document.getElementById('profilePhoneError'),
      /^\d{7,15}$/.test(phone.value.trim()) ? '' : 'Enter a valid phone number.');
    const validEmail = validateField(email, document.getElementById('profileEmailError'),
      !email.value.trim() || /^\S+@\S+\.\S+$/.test(email.value.trim()) ? '' : 'Enter a valid email address.');

    if (!validName || !validRoll || !validYear || !validPhone || !validEmail) {
      showToast('Please fix the highlighted fields.', 'error');
      return;
    }

    const previous = getProfile() || {};
    const profile = {
      fullName: fullName.value.trim(),
      rollNumber: rollNumber.value.trim(),
      year: year.value,
      phone: phone.value.trim(),
      email: email.value.trim(),
      avatar: pendingAvatarDataUrl,
      prefs: previous.prefs || { emailReminders: false, newArrivals: false },
    };
    setData(KEYS.PROFILE, profile);

    savedNote.textContent = 'Profile saved.';
    setTimeout(() => { savedNote.textContent = ''; }, 3000);
    showToast('Profile saved successfully.');
    refreshAll();
  });

  function savePrefs() {
    const profile = getProfile();
    if (!profile) {
      showToast('Save your profile first to set preferences.', 'error');
      loadProfileIntoForm();
      return;
    }
    profile.prefs = {
      emailReminders: document.getElementById('prefEmailReminders').checked,
      newArrivals: document.getElementById('prefNewArrivals').checked,
    };
    setData(KEYS.PROFILE, profile);
  }
  document.getElementById('prefEmailReminders').addEventListener('change', savePrefs);
  document.getElementById('prefNewArrivals').addEventListener('change', savePrefs);

  /* ---------------------------------------------------------------------
     18. Init
  --------------------------------------------------------------------- */
  subscribeToBooks();
  subscribeToBorrowRequests();
  subscribeToIssuedBooks();
  subscribeToExtensionRequests();
  subscribeToFines();
  refreshAll();

})();