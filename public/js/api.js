// Adolat SDP Frontend API, Auth, PWA Mobile App & Shared UI Client
const API_BASE = '/api';

const auth = {
  getToken() {
    return localStorage.getItem('adolat_token');
  },
  getUser() {
    const raw = localStorage.getItem('adolat_user');
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  setSession(token, user) {
    localStorage.setItem('adolat_token', token);
    localStorage.setItem('adolat_user', JSON.stringify(user));
  },
  clearSession() {
    localStorage.removeItem('adolat_token');
    localStorage.removeItem('adolat_user');
    sessionStorage.removeItem('adolat_admin_unlocked');
  },
  isLoggedIn() {
    return !!this.getToken();
  },
  isAdmin() {
    const user = this.getUser();
    return Boolean(user && user.role === 'admin');
  }
};

async function apiRequest(endpoint, method = 'GET', body = null) {
  const headers = {
    'Content-Type': 'application/json'
  };

  const token = auth.getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const options = { method, headers };
  if (body !== null && method !== 'GET' && method !== 'HEAD') {
    options.body = JSON.stringify(body);
  }

  try {
    const res = await fetch(`${API_BASE}${endpoint}`, options);
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { success: false, message: `Server kutilmagan javob qaytardi (${res.status}).` };
    }
    if (res.status === 401 || (res.status === 403 && data.message && data.message.includes('token'))) {
      data.authError = true;
    }
    return data;
  } catch (err) {
    console.error(`API Error (${endpoint}):`, err);
    return { success: false, message: 'Tarmoqqa ulanishda xatolik yuz berdi.' };
  }
}

function initSSE(onEvent) {
  try {
    const eventSource = new EventSource('/api/events');
    eventSource.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (onEvent) onEvent(data);
      } catch (err) {
        // ignore parse error
      }
    };
    eventSource.onerror = () => {
      // handled automatically
    };
  } catch (err) {
    // SSE unsupported
  }
}

function showToast(message, type = 'success') {
  let toastContainer = document.getElementById('toast-container');
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.id = 'toast-container';
    toastContainer.className = 'fixed bottom-20 md:bottom-5 right-4 left-4 md:left-auto z-[70] flex flex-col space-y-2 pointer-events-none';
    document.body.appendChild(toastContainer);
  }

  const toast = document.createElement('div');
  const bgClass = type === 'success' ? 'bg-emerald-600' : (type === 'error' ? 'bg-red-600' : 'bg-blue-600');
  const icon = type === 'success' ? 'fa-check-circle' : (type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle');

  toast.className = `${bgClass} text-white px-4 py-3 rounded-xl shadow-xl flex items-center space-x-3 transition-all duration-300 transform translate-y-2 opacity-0 pointer-events-auto max-w-md ml-auto`;
  toast.innerHTML = `
    <i class="fas ${icon} text-lg shrink-0"></i>
    <span class="text-xs sm:text-sm font-medium">${message}</span>
  `;

  toastContainer.appendChild(toast);

  setTimeout(() => toast.classList.remove('translate-y-2', 'opacity-0'), 10);
  setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 300);
  }, 4200);
}

// Inject unified Auth Modal on citizen pages if not already in DOM
function ensureAuthModal() {
  if (window.location.pathname.includes('admin.html')) return;
  if (document.getElementById('auth-modal')) return;

  const modalHtml = `
    <div id="auth-modal" class="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 hidden">
      <div class="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden border border-slate-100 max-h-[92vh] overflow-y-auto">
        <div class="bg-red-700 p-5 text-white relative">
          <button type="button" onclick="closeAuthModal()" class="absolute top-4 right-4 text-white/80 hover:text-white text-2xl leading-none">&times;</button>
          <div class="text-xs uppercase tracking-wider text-red-200 font-bold mb-1">Xovos tumani "Adolat" SDP Raqamli Tizimi</div>
          <h3 class="text-xl font-black">Xush kelibsiz!</h3>
        </div>
        <div class="flex border-b border-slate-200 text-sm font-bold">
          <button type="button" id="tab-login" onclick="switchAuthTab('login')" class="flex-1 py-3 text-center border-b-2 border-red-600 text-red-600 transition">Kirish</button>
          <button type="button" id="tab-register" onclick="switchAuthTab('register')" class="flex-1 py-3 text-center border-b-2 border-transparent text-slate-500 hover:text-slate-800 transition">Ro‘yxatdan o‘tish</button>
        </div>
        <div class="p-5 sm:p-6">
          <form id="login-form" onsubmit="handleLoginSubmit(event)" class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Login:</label>
              <input type="text" id="login-username" required autocomplete="username" class="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-red-600 focus:outline-none" placeholder="Loginingizni kiriting">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Parol:</label>
              <input type="password" id="login-password" required autocomplete="current-password" class="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-red-600 focus:outline-none" placeholder="••••••••">
            </div>
            <button type="submit" class="w-full bg-red-700 hover:bg-red-800 text-white font-bold py-3 rounded-xl shadow transition text-sm">
              Tizimga kirish
            </button>
          </form>

          <form id="register-form" onsubmit="handleRegisterSubmit(event)" class="space-y-3.5 hidden">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Rolni tanlang:</label>
              <select id="reg-role" onchange="toggleRoleFields()" class="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-semibold bg-white">
                <option value="citizen">👤 Oddiy Fuqaro</option>
                <option value="admin">🛡 Partiya Rasmiy Ma’muri (Admin)</option>
              </select>
            </div>
            <div id="admin-code-container" class="hidden bg-amber-50 p-3 rounded-xl border border-amber-200">
              <label class="block text-xs font-bold text-amber-900 mb-1">Rasmiy Adminlik Kodi:</label>
              <input type="password" id="reg-admin-code" autocomplete="off" class="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm" placeholder="Maxfiy adminlik kodini kiriting">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">To‘liq Ism, Familiyangiz:</label>
              <input type="text" id="reg-fullname" required class="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm" placeholder="Masalan: Karimov Aziz">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Telefon raqamingiz:</label>
              <input type="tel" id="reg-phone" class="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm" placeholder="+998 90 123 45 67">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Login:</label>
              <input type="text" id="reg-username" required autocomplete="username" class="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm" placeholder="Login o‘ylab toping">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Parol:</label>
              <input type="password" id="reg-password" required autocomplete="new-password" class="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm" placeholder="••••••••">
            </div>
            <button type="submit" class="w-full bg-red-700 hover:bg-red-800 text-white font-bold py-3 rounded-xl shadow transition text-sm">
              Ro‘yxatdan o‘tish
            </button>
          </form>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHtml);
}

// Unified Login & Register handlers available everywhere
window.handleLoginSubmit = async function (e) {
  e.preventDefault();
  const usernameEl = document.getElementById('login-username');
  const passwordEl = document.getElementById('login-password');
  const username = usernameEl ? usernameEl.value.trim() : '';
  const password = passwordEl ? passwordEl.value : '';

  const res = await apiRequest('/auth/login', 'POST', { username, password });
  if (res.success) {
    auth.setSession(res.token, res.user);
    showToast(res.message || 'Xush kelibsiz!', 'success');
    closeAuthModal();
    updateNavBar();
    if (typeof window.onAuthStateChanged === 'function') {
      window.onAuthStateChanged(res.user);
    } else if (res.user.role === 'admin') {
      setTimeout(() => { window.location.href = '/admin.html'; }, 500);
    }
  } else {
    showToast(res.message || 'Kirishda xatolik yuz berdi.', 'error');
  }
};

window.handleRegisterSubmit = async function (e) {
  e.preventDefault();
  const role = document.getElementById('reg-role').value;
  const fullName = document.getElementById('reg-fullname').value.trim();
  const phone = document.getElementById('reg-phone').value.trim();
  const username = document.getElementById('reg-username').value.trim();
  const password = document.getElementById('reg-password').value;
  const codeInput = document.getElementById('reg-admin-code');
  const adminSecretCode = role === 'admin' && codeInput ? codeInput.value.trim() : '';

  const payload = { role, fullName, phone, username, password };
  if (role === 'admin') payload.adminSecretCode = adminSecretCode;

  const res = await apiRequest('/auth/register', 'POST', payload);
  if (res.success) {
    auth.setSession(res.token, res.user);
    showToast(res.message || 'Muvaffaqiyatli ro‘yxatdan o‘tdingiz!', 'success');
    closeAuthModal();
    updateNavBar();
    if (typeof window.onAuthStateChanged === 'function') {
      window.onAuthStateChanged(res.user);
    } else if (res.user.role === 'admin') {
      setTimeout(() => { window.location.href = '/admin.html'; }, 500);
    }
  } else {
    showToast(res.message || 'Ro‘yxatdan o‘tishda xatolik.', 'error');
  }
};

function updateNavBar() {
  const authNav = document.getElementById('nav-auth-section');
  if (!authNav) return;

  const user = auth.getUser();
  if (user) {
    const roleBadge = user.role === 'admin'
      ? '<span class="hidden sm:inline bg-red-100 text-red-700 text-[10px] px-2 py-0.5 rounded-full font-bold">Admin</span>'
      : '<span class="hidden sm:inline bg-blue-100 text-blue-700 text-[10px] px-2 py-0.5 rounded-full font-bold">Fuqaro</span>';

    authNav.innerHTML = `
      <div class="flex items-center space-x-1.5 sm:space-x-3">
        <a href="/cabinet.html" class="flex items-center space-x-1.5 sm:space-x-2 text-slate-700 hover:text-red-600 font-medium text-xs sm:text-sm transition">
          <div class="w-8 h-8 rounded-full bg-red-600 text-white flex items-center justify-center font-bold text-xs shadow-sm shrink-0">
            ${user.fullName ? user.fullName[0].toUpperCase() : 'U'}
          </div>
          <span class="hidden sm:inline max-w-[110px] truncate">${user.fullName || user.username}</span>
          ${roleBadge}
        </a>
        ${user.role === 'admin' ? `
          <a href="/admin.html" class="bg-red-700 hover:bg-red-800 text-white px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold shadow-sm transition flex items-center space-x-1">
            <i class="fas fa-shield-halved"></i>
            <span>Admin</span>
          </a>
        ` : ''}
        <button type="button" onclick="logoutUser()" class="text-slate-400 hover:text-red-600 text-sm p-1.5" title="Chiqish">
          <i class="fas fa-sign-out-alt"></i>
        </button>
      </div>
    `;
  } else {
    authNav.innerHTML = `
      <div class="flex items-center space-x-1.5 sm:space-x-2">
        <button type="button" onclick="openAuthModal('login')" class="text-slate-700 hover:text-red-700 font-semibold text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg transition whitespace-nowrap border border-slate-200 sm:border-transparent">
          <i class="fas fa-sign-in-alt mr-1"></i> Kirish
        </button>
        <button type="button" onclick="openAuthModal('register')" class="bg-red-700 hover:bg-red-800 text-white font-semibold text-xs sm:text-sm px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg shadow-sm transition whitespace-nowrap">
          <i class="fas fa-user-plus mr-1"></i> Ro‘yxatdan o‘tish
        </button>
      </div>
    `;
  }
}

function logoutUser() {
  auth.clearSession();
  showToast('Tizimdan muvaffaqiyatli chiqdingiz', 'info');
  setTimeout(() => {
    window.location.reload();
  }, 400);
}

function openAuthModal(mode = 'login') {
  ensureAuthModal();
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  switchAuthTab(mode);
}

function closeAuthModal() {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  modal.classList.add('hidden');
}

function switchAuthTab(tab) {
  const loginForm = document.getElementById('login-form');
  const regForm = document.getElementById('register-form');
  const tabLogin = document.getElementById('tab-login');
  const tabReg = document.getElementById('tab-register');
  if (!loginForm || !regForm || !tabLogin || !tabReg) return;

  if (tab === 'login') {
    loginForm.classList.remove('hidden');
    regForm.classList.add('hidden');
    tabLogin.classList.add('border-red-600', 'text-red-600');
    tabLogin.classList.remove('border-transparent', 'text-slate-500');
    tabReg.classList.remove('border-red-600', 'text-red-600');
    tabReg.classList.add('border-transparent', 'text-slate-500');
  } else {
    loginForm.classList.add('hidden');
    regForm.classList.remove('hidden');
    tabReg.classList.add('border-red-600', 'text-red-600');
    tabReg.classList.remove('border-transparent', 'text-slate-500');
    tabLogin.classList.remove('border-red-600', 'text-red-600');
    tabLogin.classList.add('border-transparent', 'text-slate-500');
  }
}

function toggleRoleFields() {
  const roleSelect = document.getElementById('reg-role');
  const adminCodeField = document.getElementById('admin-code-container');
  if (!roleSelect || !adminCodeField) return;
  if (roleSelect.value === 'admin') {
    adminCodeField.classList.remove('hidden');
  } else {
    adminCodeField.classList.add('hidden');
  }
}

// ----------------- FABERLIC-STYLE MOBILE APP UX & PWA INSTALL ----------------- //
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const installBtn = document.getElementById('pwa-install-btn');
  if (installBtn) {
    installBtn.classList.remove('hidden');
    installBtn.classList.add('flex');
  }
});

window.triggerAppInstall = async function () {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      showToast('Xovos tumani Adolat SDP mobil ilovasi telefoningizga o‘rnatilmoqda!', 'success');
    }
    deferredInstallPrompt = null;
    return;
  }

  let guide = document.getElementById('pwa-install-guide-modal');
  if (!guide) {
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const stepsHtml = isIOS
      ? `<p><b>1-qadam:</b> Safari pastki panelidagi <b>Ulashish (Share <i class="fas fa-arrow-up-from-bracket text-blue-600"></i>)</b> tugmasini bosing.</p>
         <p><b>2-qadam:</b> Ro‘yxatdan <b>"Bosh ekranga qo‘shish" (Add to Home Screen)</b> ni tanlang.</p>`
      : `<p><b>1-qadam:</b> Brauzerning o‘ng yuqori burchagidagi <b>⋮ (Menyu)</b> tugmasini bosing.</p>
         <p><b>2-qadam:</b> <b>"Ilovani o‘rnatish" (Install App / Add to Home screen)</b> tugmasini tanlang.</p>`;

    document.body.insertAdjacentHTML('beforeend', `
      <div id="pwa-install-guide-modal" class="fixed inset-0 z-[75] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-sm w-full overflow-hidden shadow-2xl border border-slate-200">
          <div class="bg-red-700 text-white p-5 flex items-center justify-between">
            <div class="flex items-center space-x-3">
              <img src="/images/icon-192.png" alt="Adolat SDP" class="w-10 h-10 rounded-xl shadow bg-white p-0.5">
              <div>
                <h4 class="font-black text-base leading-tight">Xovos Adolat SDP Ilovasi</h4>
                <span class="text-[11px] text-red-100">Telefonga ilova sifatida o‘rnatish</span>
              </div>
            </div>
            <button type="button" onclick="document.getElementById('pwa-install-guide-modal').classList.add('hidden')" class="text-white/80 hover:text-white text-2xl">&times;</button>
          </div>
          <div class="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
            ${stepsHtml}
            <div class="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3 rounded-xl text-[11px]">
              <i class="fas fa-mobile-screen-button mr-1 text-emerald-600"></i>
              O‘rnatilgandan so‘ng ilova xuddi Faberlic kabi alohida ikonka bilan ochiladi va oflayn rejimda ham ishlaydi.
            </div>
            <button type="button" onclick="document.getElementById('pwa-install-guide-modal').classList.add('hidden')" class="w-full bg-red-700 hover:bg-red-800 text-white font-bold py-2.5 rounded-xl text-xs transition">
              Tushunarli
            </button>
          </div>
        </div>
      </div>
    `);
    guide = document.getElementById('pwa-install-guide-modal');
  }
  guide.classList.remove('hidden');
};

function injectMobileBottomNav() {
  if (window.location.pathname.includes('admin.html')) return;
  if (document.getElementById('mobile-bottom-nav')) return;

  const p = window.location.pathname;
  const active = (match) => (p === match || (match === '/' && (p === '/' || p === '/index.html')))
    ? 'text-red-700 font-bold'
    : 'text-slate-500';

  document.body.classList.add('pb-20', 'md:pb-0');
  document.body.insertAdjacentHTML('beforeend', `
    <nav id="mobile-bottom-nav" class="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur border-t border-slate-200 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
      <div class="grid grid-cols-5 h-16 text-[10px]">
        <a href="/" class="flex flex-col items-center justify-center space-y-1 ${active('/')}">
          <i class="fas fa-house text-base"></i>
          <span>Asosiy</span>
        </a>
        <a href="/murojaat.html" class="flex flex-col items-center justify-center space-y-1 ${active('/murojaat.html')}">
          <i class="fas fa-paper-plane text-base"></i>
          <span>Murojaat</span>
        </a>
        <a href="/savol-javob.html" class="flex flex-col items-center justify-center space-y-1 ${active('/savol-javob.html')}">
          <i class="fas fa-scale-balanced text-base"></i>
          <span>Q&A</span>
        </a>
        <a href="/#ai-section" class="flex flex-col items-center justify-center space-y-1 text-slate-500 hover:text-red-700">
          <i class="fas fa-robot text-base text-red-600"></i>
          <span>AI Yurist</span>
        </a>
        <a href="/cabinet.html" class="flex flex-col items-center justify-center space-y-1 ${active('/cabinet.html')}">
          <i class="fas fa-user-circle text-base"></i>
          <span>Kabinet</span>
        </a>
      </div>
    </nav>
  `);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

// Creator subtle watermark above footer & full-screen red showcase
window.openCreatorScreen = function () {
  let screen = document.getElementById('creator-red-screen');
  if (!screen) {
    document.body.insertAdjacentHTML('beforeend', `
      <div id="creator-red-screen" class="fixed inset-0 z-[90] hidden items-center justify-center p-4 sm:p-6 overflow-y-auto"
           style="background: radial-gradient(circle at top right, #ef4444 0%, #b91c1c 42%, #7f1d1d 80%, #450a0a 100%);">
        <!-- Decorative ambient glows -->
        <div class="pointer-events-none fixed inset-0 overflow-hidden">
          <div class="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-rose-400/20 blur-3xl"></div>
          <div class="absolute -bottom-28 -right-20 w-[28rem] h-[28rem] rounded-full bg-amber-300/15 blur-3xl"></div>
          <div class="absolute inset-0 opacity-10" style="background-image: radial-gradient(#ffffff 1px, transparent 1px); background-size: 24px 24px;"></div>
        </div>

        <!-- Close button -->
        <button type="button" onclick="window.closeCreatorScreen()" aria-label="Yopish"
                class="fixed top-4 right-4 sm:top-6 sm:right-6 z-20 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 border border-white/30 text-white flex items-center justify-center text-xl backdrop-blur-md transition shadow-lg">
          <i class="fas fa-xmark"></i>
        </button>

        <!-- Main Showcase Card -->
        <div id="creator-card-inner" class="relative z-10 max-w-xl w-full bg-white/10 backdrop-blur-xl border border-white/25 rounded-3xl p-6 sm:p-10 text-center text-white shadow-[0_25px_70px_rgba(0,0,0,0.45)] transform transition-all duration-300 scale-95 opacity-0 my-auto">
          <div class="mx-auto w-24 h-16 sm:w-28 sm:h-20 flex items-center justify-center mb-4">
            <img src="/images/creator-mark.jpg" alt="Creator Emblem"
                 class="w-full h-full object-contain select-none"
                 style="filter: grayscale(100%) invert(1) contrast(200%); mix-blend-mode: screen;">
          </div>

          <div class="inline-flex items-center px-3.5 py-1 rounded-full bg-white/15 border border-amber-200/40 text-amber-100 text-[11px] font-bold tracking-widest uppercase mb-4">
            <i class="fas fa-sparkles mr-1.5 text-amber-300"></i> Biz bilan ishlaganingizdan hursandmiz!
          </div>

          <p class="text-xs uppercase tracking-[0.22em] text-red-100/80 font-semibold mb-1.5">
            Sayt yaratuvchisi
          </p>
          <h2 class="text-2xl sm:text-3xl font-black tracking-wide text-white leading-snug drop-shadow-sm mb-6">
            NURULLAYEVA NURANGIZ<br class="hidden sm:inline"> NURBEK qizi
          </h2>

          <div class="h-px w-24 bg-gradient-to-r from-transparent via-amber-200/60 to-transparent mx-auto mb-6"></div>

          <p class="text-xs font-bold uppercase tracking-widest text-red-100/90 mb-4">
            Murojaat uchun
          </p>

          <div class="space-y-3 text-left max-w-sm mx-auto">
            <a href="tel:+998955682010"
               class="flex items-center justify-between bg-white/15 hover:bg-white/25 border border-white/20 rounded-2xl px-4 py-3 transition group">
              <div class="flex items-center space-x-3">
                <div class="w-10 h-10 rounded-xl bg-white text-red-700 flex items-center justify-center text-base shadow shrink-0">
                  <i class="fas fa-phone"></i>
                </div>
                <div>
                  <div class="text-[10px] uppercase tracking-wider text-red-100/80 font-semibold">Telefon raqam</div>
                  <div class="text-sm sm:text-base font-extrabold text-white tracking-wide">955682010</div>
                </div>
              </div>
              <i class="fas fa-arrow-right text-xs text-white/60 group-hover:translate-x-1 transition"></i>
            </a>

            <a href="https://t.me/nur080910" target="_blank" rel="noopener noreferrer"
               class="flex items-center justify-between bg-white/15 hover:bg-white/25 border border-white/20 rounded-2xl px-4 py-3 transition group">
              <div class="flex items-center space-x-3">
                <div class="w-10 h-10 rounded-xl bg-white text-sky-600 flex items-center justify-center text-lg shadow shrink-0">
                  <i class="fab fa-telegram-plane"></i>
                </div>
                <div>
                  <div class="text-[10px] uppercase tracking-wider text-red-100/80 font-semibold">Telegram</div>
                  <div class="text-sm sm:text-base font-extrabold text-white">@nur080910</div>
                </div>
              </div>
              <i class="fas fa-arrow-right text-xs text-white/60 group-hover:translate-x-1 transition"></i>
            </a>

            <a href="https://instagram.com/nurullayeva_nurangiz" target="_blank" rel="noopener noreferrer"
               class="flex items-center justify-between bg-white/15 hover:bg-white/25 border border-white/20 rounded-2xl px-4 py-3 transition group">
              <div class="flex items-center space-x-3">
                <div class="w-10 h-10 rounded-xl bg-white text-rose-600 flex items-center justify-center text-lg shadow shrink-0">
                  <i class="fab fa-instagram"></i>
                </div>
                <div>
                  <div class="text-[10px] uppercase tracking-wider text-red-100/80 font-semibold">Instagram</div>
                  <div class="text-sm sm:text-base font-extrabold text-white">@nurullayeva_nurangiz</div>
                </div>
              </div>
              <i class="fas fa-arrow-right text-xs text-white/60 group-hover:translate-x-1 transition"></i>
            </a>
          </div>

          <div class="mt-7">
            <button type="button" onclick="window.closeCreatorScreen()"
                    class="px-7 py-2.5 rounded-full bg-white text-red-800 hover:bg-red-50 font-bold text-xs shadow-lg transition">
              Saytga qaytish
            </button>
          </div>
        </div>
      </div>
    `);
    screen = document.getElementById('creator-red-screen');
    screen.addEventListener('click', (ev) => {
      if (ev.target === screen) window.closeCreatorScreen();
    });
  }

  screen.classList.remove('hidden');
  screen.classList.add('flex');
  requestAnimationFrame(() => {
    const inner = document.getElementById('creator-card-inner');
    if (inner) {
      inner.classList.remove('scale-95', 'opacity-0');
      inner.classList.add('scale-100', 'opacity-100');
    }
  });
};

window.closeCreatorScreen = function () {
  const screen = document.getElementById('creator-red-screen');
  const inner = document.getElementById('creator-card-inner');
  if (!screen) return;
  if (inner) {
    inner.classList.add('scale-95', 'opacity-0');
    inner.classList.remove('scale-100', 'opacity-100');
  }
  setTimeout(() => {
    screen.classList.add('hidden');
    screen.classList.remove('flex');
  }, 200);
};

function injectCreatorMark() {
  if (window.location.pathname.includes('admin.html')) return;
  if (document.getElementById('creator-watermark-wrap')) return;

  const footer = document.querySelector('footer');
  if (!footer) return;

  const wrapHtml = `
    <div id="creator-watermark-wrap" class="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex justify-end pb-2 pt-1 pointer-events-none">
      <button type="button" onclick="window.openCreatorScreen()" aria-label="Sayt yaratuvchisi"
              class="pointer-events-auto group p-1.5 rounded-xl opacity-[0.18] hover:opacity-70 focus:opacity-70 transition-all duration-300 cursor-pointer"
              title="Muallif">
        <img src="/images/creator-mark.jpg" alt="NN"
             class="w-12 h-9 sm:w-14 sm:h-10 object-contain select-none mix-blend-multiply group-hover:scale-105 transition-transform duration-300">
      </button>
    </div>
  `;
  footer.insertAdjacentHTML('beforebegin', wrapHtml);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const screen = document.getElementById('creator-red-screen');
    if (screen && !screen.classList.contains('hidden')) {
      window.closeCreatorScreen();
    }
  }
});

document.addEventListener('DOMContentLoaded', () => {
  ensureAuthModal();
  updateNavBar();
  injectMobileBottomNav();
  injectCreatorMark();
  registerServiceWorker();

  // Show PWA install button if not already running in standalone app mode
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const installBtn = document.getElementById('pwa-install-btn');
  if (installBtn && !isStandalone) {
    installBtn.classList.remove('hidden');
    installBtn.classList.add('flex');
    installBtn.onclick = window.triggerAppInstall;
  }

  initSSE((event) => {
    if (event.type === 'NEW_APPEAL' && auth.isAdmin()) {
      showToast(`Yangi fuqaro murojaati kelib tushdi (#${event.appeal.id})`, 'info');
    }
  });
});
