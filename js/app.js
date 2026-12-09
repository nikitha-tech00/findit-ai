/* =========================================================
   FindIt AI – Lost & Found Detective Controller
   Connected to Python + SQLite Backend (/api/*)
   ========================================================= */

(function () {
  "use strict";

  const {
    CATEGORIES,
    DEFAULT_DEMO_USER,
    SAMPLE_DEMO_PHOTOS,
    api
  } = window.FindItData;

  const {
    ImageAnalysisAgent,
    MatchingAgent,
    VerificationAgent
  } = window.FindItAgents;

  let appState = {
    demoMode: true,
    user: null,
    twilioConfigured: false,
    googleConfigured: false,
    smtpConfigured: false,
    lostItems: [],
    foundItems: [],
    notifications: [],
    claims: [],
    verifiedHistory: []
  };

  let currentPage = "auth";
  let loginMethod = "email"; // "email" | "phone" | "otp"
  let currentNotifFilter = "all";
  let selectedVerifyTarget = null; // "pair:L-101|F-201" or "item:F-201"
  let otpCooldownTimer = null;

  const formUploads = {
    lost: { dataUrl: "", analysis: null, sampleIndex: 0 },
    found: { dataUrl: "", analysis: null, sampleIndex: 0 }
  };

  // ==================== Helpers ====================
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function nowTimeStr() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
  }

  function normalizeIndianPhone(raw) {
    let digits = String(raw || "").replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
    if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    return /^[6-9]\d{9}$/.test(digits) ? digits : null;
  }

  function evaluateStrongPassword(password) {
    const val = String(password || "");
    const rules = {
      length: val.length >= 8,
      upper: /[A-Z]/.test(val),
      lower: /[a-z]/.test(val),
      number: /[0-9]/.test(val),
      symbol: /[^A-Za-z0-9\s]/.test(val)
    };
    const score = Object.values(rules).filter(Boolean).length;
    let error = "";
    if (!rules.length) error = "Password must be at least 8 characters long.";
    else if (!rules.upper) error = "Password must include at least one uppercase letter (A-Z).";
    else if (!rules.lower) error = "Password must include at least one lowercase letter (a-z).";
    else if (!rules.number) error = "Password must include at least one number (0-9).";
    else if (!rules.symbol) error = "Password must include at least one special symbol (@, #, $, %, &, etc.).";

    return { rules, score, valid: score === 5, error };
  }

  function updateStrengthMeter(password, labelId, fillId, rulesListId) {
    const labelEl = document.getElementById(labelId);
    const fillEl = document.getElementById(fillId);
    const listEl = document.getElementById(rulesListId);
    if (!labelEl || !fillEl || !listEl) return;

    const result = evaluateStrongPassword(password);
    Object.keys(result.rules).forEach((key) => {
      const li = listEl.querySelector(`[data-rule="${key}"]`);
      if (li) li.classList.toggle("met", result.rules[key]);
    });

    if (!password) {
      labelEl.textContent = "Not Entered";
      fillEl.style.width = "0%";
      fillEl.style.backgroundColor = "#dc2626";
      return;
    }

    const pct = (result.score / 5) * 100;
    fillEl.style.width = `${pct}%`;
    if (result.score <= 2) {
      labelEl.textContent = "Weak";
      fillEl.style.backgroundColor = "#dc2626";
    } else if (result.score === 3) {
      labelEl.textContent = "Fair";
      fillEl.style.backgroundColor = "#d97706";
    } else if (result.score === 4) {
      labelEl.textContent = "Almost Strong";
      fillEl.style.backgroundColor = "#0284c7";
    } else {
      labelEl.textContent = "Strong";
      fillEl.style.backgroundColor = "#059669";
    }
  }

  function showToast(title, message) {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.innerHTML = `
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(message)}</span>
    `;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4400);
  }

  function getMatches(minScore = 45) {
    return MatchingAgent.findMatches(appState.lostItems, appState.foundItems, minScore);
  }

  async function syncState() {
    try {
      const data = await api.fetchState();
      appState.user = data.user || null;
      appState.twilioConfigured = Boolean(data.twilioConfigured);
      appState.googleConfigured = Boolean(data.googleConfigured);
      appState.smtpConfigured = Boolean(data.smtpConfigured);
      appState.lostItems = data.lostItems || [];
      appState.foundItems = data.foundItems || [];
      appState.notifications = data.notifications || [];
      appState.claims = data.claims || [];
      appState.verifiedHistory = data.verifiedHistory || [];
    } catch (err) {
      showToast("Connection Notice", "Unable to reach backend server. Ensure python server.py is running.");
    }
  }

  const PROTECTED_PAGES = new Set([
    "dashboard",
    "report-lost",
    "report-found",
    "match-finder",
    "verification",
    "notifications",
    "profile",
    "agents"
  ]);

  // ==================== Navigation ====================
  function navigateTo(pageName, updateHash = true) {
    if (PROTECTED_PAGES.has(pageName) && !appState.user) {
      const notice = document.getElementById("authProtectedNotice");
      if (notice) {
        notice.textContent = "Please log in or create an account to access the Dashboard and Lost & Found tools.";
        notice.hidden = false;
      }
      pageName = "auth";
    } else if (pageName === "auth") {
      const notice = document.getElementById("authProtectedNotice");
      if (notice) notice.hidden = true;
    }

    const targetId = `page-${pageName}`;
    const targetSection = document.getElementById(targetId);
    if (!targetSection) return;

    currentPage = pageName;
    if (updateHash && window.location.hash !== `#${pageName}`) {
      window.history.pushState(null, "", `#${pageName}`);
    }

    document.querySelectorAll(".page").forEach((sec) => {
      sec.classList.toggle("active", sec.id === targetId);
    });

    document.querySelectorAll(".nav-link").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.page === pageName);
    });

    const nav = document.getElementById("primaryNav");
    const menuBtn = document.getElementById("mobileMenuBtn");
    if (nav && nav.classList.contains("open")) {
      nav.classList.remove("open");
      if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
    }

    renderCurrentPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderCurrentPage() {
    updateNavBadges();
    renderNavAuth();
    renderDemoBanner();
    renderOtpConfigStatus();

    if (currentPage === "home") renderHome();
    if (currentPage === "dashboard") renderDashboard();
    if (currentPage === "match-finder") renderMatchFinder();
    if (currentPage === "verification") renderVerificationPage();
    if (currentPage === "notifications") renderNotificationsPage();
    if (currentPage === "profile") renderProfilePage();
  }

  function updateNavBadges() {
    const matches = getMatches(45);
    const unreadNotifs = appState.notifications.filter((n) => !n.read).length;
    const matchPill = document.getElementById("navMatchCount");
    const notifPill = document.getElementById("navNotifCount");
    if (matchPill) matchPill.textContent = String(matches.length);
    if (notifPill) {
      notifPill.textContent = String(unreadNotifs);
      notifPill.classList.toggle("has-unread", unreadNotifs > 0);
    }
  }

  function renderNavAuth() {
    const area = document.getElementById("navAuthArea");
    if (!area) return;
    if (appState.user) {
      area.innerHTML = `
        <span class="nav-user-chip" title="${escapeHtml(appState.user.email)}">
          <span class="nav-user-dot" aria-hidden="true"></span>
          <span>${escapeHtml(appState.user.name)}</span>
          <button type="button" id="navLogoutBtn" class="btn btn-xs btn-ghost">Logout</button>
        </span>
      `;
    } else {
      const activeCls = currentPage === "auth" ? "active" : "";
      area.innerHTML = `
        <button type="button" id="navAuthBtn" class="nav-link nav-auth-btn ${activeCls}" data-page="auth">
          Login / Sign Up
        </button>
      `;
    }
  }

  // ==================== Demo Mode Controls ====================
  function renderDemoBanner() {
    const banner = document.getElementById("demoBanner");
    const toggleBtn = document.getElementById("demoToggleBtn");
    const badge = banner ? banner.querySelector(".badge-demo") : null;
    const text = banner ? banner.querySelector(".demo-text") : null;
    if (!banner || !toggleBtn) return;

    if (appState.demoMode) {
      banner.classList.remove("demo-off");
      if (badge) badge.textContent = "DEMO MODE ACTIVE";
      if (text) text.textContent = "Python + SQLite backend active with PBKDF2 security & deterministic AI matching.";
      toggleBtn.textContent = "Turn Demo Mode Off";
      toggleBtn.setAttribute("aria-pressed", "true");
    } else {
      banner.classList.add("demo-off");
      if (badge) badge.textContent = "DEMO MODE PAUSED";
      if (text) text.textContent = "Standard SQLite mode active.";
      toggleBtn.textContent = "Turn Demo Mode On";
      toggleBtn.setAttribute("aria-pressed", "false");
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch (err) {
      // Ignore network hiccup on logout
    }
    await syncState();
    setAuthTab("login");
    showToast("Signed Out", "You have been logged out securely.");
    navigateTo("auth");
  }

  // ==================== Authentication & Registration ====================
  function renderOtpConfigStatus() {
    const otpText = document.getElementById("otpStatusText");
    const forgotText = document.getElementById("forgotNoticeText");
    const msg = appState.twilioConfigured
      ? "Twilio Verify is configured. Real +91 SMS OTP delivery is ready."
      : "External SMS provider (Twilio Verify) keys are not configured in .env yet, so real SMS OTP is disabled (no fake OTPs). Use Email or +91 Phone + Password login, or add Twilio keys to .env.";
    if (otpText) otpText.textContent = msg;
    if (forgotText) forgotText.textContent = msg;
  }

  function setAuthTab(mode) {
    const loginForm = document.getElementById("authLoginForm");
    const signupForm = document.getElementById("authSignupForm");
    const forgotForm = document.getElementById("forgotPasswordForm");
    const tabLogin = document.getElementById("authTabLogin");
    const tabSignup = document.getElementById("authTabSignup");

    ["loginErrorBox", "loginSuccessBox", "signupErrorBox", "resetErrorBox"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });

    loginForm.hidden = mode !== "login";
    signupForm.hidden = mode !== "signup";
    forgotForm.hidden = mode !== "forgot";

    tabLogin.classList.toggle("active", mode === "login");
    tabLogin.setAttribute("aria-selected", String(mode === "login"));
    tabSignup.classList.toggle("active", mode === "signup");
    tabSignup.setAttribute("aria-selected", String(mode === "signup"));
  }

  function setLoginMethod(method) {
    loginMethod = method;
    document.getElementById("loginMethodEmailBtn").classList.toggle("active", method === "email");
    document.getElementById("loginMethodPhoneBtn").classList.toggle("active", method === "phone");
    document.getElementById("loginMethodOtpBtn").classList.toggle("active", method === "otp");

    document.getElementById("loginEmailGroup").hidden = method !== "email";
    document.getElementById("loginPhoneGroup").hidden = method === "email";
    document.getElementById("loginPasswordGroup").hidden = method === "otp";
    document.getElementById("loginOtpGroup").hidden = method !== "otp";
    document.getElementById("loginSubmitBtn").textContent =
      method === "otp" ? "Verify OTP & Login" : "Login";

    document.getElementById("loginErrorBox").hidden = true;
    document.getElementById("loginSuccessBox").hidden = true;
  }

  function setupAuthPage() {
    document.getElementById("authTabLogin").addEventListener("click", () => setAuthTab("login"));
    document.getElementById("authTabSignup").addEventListener("click", () => setAuthTab("signup"));
    document.getElementById("goToSignupBtn").addEventListener("click", () => setAuthTab("signup"));
    document.getElementById("goToLoginBtn").addEventListener("click", () => setAuthTab("login"));
    document.getElementById("forgotPasswordBtn").addEventListener("click", () => setAuthTab("forgot"));
    document.getElementById("backToLoginBtn").addEventListener("click", () => setAuthTab("login"));

    document.getElementById("loginMethodEmailBtn").addEventListener("click", () => setLoginMethod("email"));
    document.getElementById("loginMethodPhoneBtn").addEventListener("click", () => setLoginMethod("phone"));
    document.getElementById("loginMethodOtpBtn").addEventListener("click", () => setLoginMethod("otp"));

    const bindPasswordToggle = (btnId, inputId) => {
      const btn = document.getElementById(btnId);
      const input = document.getElementById(inputId);
      btn.addEventListener("click", () => {
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "Show" : "Hide";
        btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      });
    };
    bindPasswordToggle("toggleLoginPasswordBtn", "loginPasswordInput");
    bindPasswordToggle("toggleSignupPasswordBtn", "signupPasswordInput");
    bindPasswordToggle("toggleSignupConfirmBtn", "signupConfirmInput");

    const signupPassInput = document.getElementById("signupPasswordInput");
    signupPassInput.addEventListener("input", () => {
      updateStrengthMeter(
        signupPassInput.value,
        "signupStrengthLabel",
        "signupStrengthFill",
        "signupStrengthRules"
      );
    });

    document.getElementById("googleSignInBtn").addEventListener("click", async () => {
      const errBox = document.getElementById("loginErrorBox");
      errBox.hidden = true;
      try {
        const res = await api.startGoogleOAuth();
        if (res.authUrl) window.location.href = res.authUrl;
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    // Fill & sign in with seeded SQLite demo account via real PBKDF2 login API
    document.getElementById("quickDemoLoginBtn").addEventListener("click", async () => {
      setAuthTab("login");
      setLoginMethod("email");
      document.getElementById("loginEmailInput").value = DEFAULT_DEMO_USER.email;
      document.getElementById("loginPasswordInput").value = DEFAULT_DEMO_USER.password;
      const errBox = document.getElementById("loginErrorBox");
      errBox.hidden = true;
      try {
        await api.login({
          mode: "email",
          email: DEFAULT_DEMO_USER.email,
          password: DEFAULT_DEMO_USER.password
        });
        await syncState();
        showToast("Demo Login Successful", `Welcome back, ${appState.user.name}!`);
        navigateTo("dashboard");
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    const startOtpCooldown = () => {
      const resendBtn = document.getElementById("resendLoginOtpBtn");
      if (!resendBtn) return;
      if (otpCooldownTimer) clearInterval(otpCooldownTimer);
      let remaining = 30;
      resendBtn.disabled = true;
      resendBtn.textContent = `Resend (${remaining}s)`;
      otpCooldownTimer = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(otpCooldownTimer);
          resendBtn.disabled = false;
          resendBtn.textContent = "Resend OTP";
        } else {
          resendBtn.textContent = `Resend (${remaining}s)`;
        }
      }, 1000);
    };

    const requestLoginOtp = async () => {
      const errBox = document.getElementById("loginErrorBox");
      const okBox = document.getElementById("loginSuccessBox");
      errBox.hidden = true;
      okBox.hidden = true;
      const digits = normalizeIndianPhone(document.getElementById("loginPhoneInput").value);
      if (!digits) {
        errBox.textContent = "Please enter a valid 10-digit Indian mobile number (+91).";
        errBox.hidden = false;
        return;
      }
      try {
        await api.sendOtp(`+91${digits}`);
        okBox.textContent = `SMS OTP sent to +91 ${digits}.`;
        okBox.hidden = false;
        startOtpCooldown();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    };

    // Send & Resend Login OTP
    document.getElementById("sendLoginOtpBtn").addEventListener("click", requestLoginOtp);
    document.getElementById("resendLoginOtpBtn").addEventListener("click", requestLoginOtp);

    // Login Form Submit
    document.getElementById("authLoginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("loginErrorBox");
      const okBox = document.getElementById("loginSuccessBox");
      errBox.hidden = true;
      okBox.hidden = true;

      try {
        if (loginMethod === "email") {
          const email = document.getElementById("loginEmailInput").value.trim();
          const password = document.getElementById("loginPasswordInput").value;
          if (!isValidEmail(email)) {
            throw new Error("Please enter a valid email address.");
          }
          if (!password) {
            throw new Error("Please enter your password.");
          }
          await api.login({ mode: "email", email, password });
        } else if (loginMethod === "phone") {
          const digits = normalizeIndianPhone(document.getElementById("loginPhoneInput").value);
          const password = document.getElementById("loginPasswordInput").value;
          if (!digits) {
            throw new Error("Please enter a valid 10-digit Indian mobile number (+91, starting 6–9).");
          }
          if (!password) {
            throw new Error("Please enter your password.");
          }
          await api.login({ mode: "phone", phone: `+91${digits}`, password });
        } else {
          const digits = normalizeIndianPhone(document.getElementById("loginPhoneInput").value);
          const code = document.getElementById("loginOtpCodeInput").value.trim();
          if (!digits) throw new Error("Enter a valid 10-digit +91 mobile number.");
          if (!/^\d{4,8}$/.test(code)) throw new Error("Enter the numeric OTP code sent to your phone.");
          await api.verifyOtp(`+91${digits}`, code);
        }

        document.getElementById("authLoginForm").reset();
        await syncState();
        showToast("Login Successful", `Welcome, ${appState.user.name}! Redirecting to Dashboard.`);
        navigateTo("dashboard");
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    // Sign Up / Create Account Submit
    document.getElementById("authSignupForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("signupErrorBox");
      errBox.hidden = true;

      const name = document.getElementById("signupNameInput").value.trim();
      const email = document.getElementById("signupEmailInput").value.trim();
      const digits = normalizeIndianPhone(document.getElementById("signupPhoneInput").value);
      const password = document.getElementById("signupPasswordInput").value;
      const confirmPassword = document.getElementById("signupConfirmInput").value;

      if (name.length < 2) {
        errBox.textContent = "Please enter your full name (at least 2 characters).";
        errBox.hidden = false;
        return;
      }
      if (!isValidEmail(email)) {
        errBox.textContent = "Please enter a valid email address.";
        errBox.hidden = false;
        return;
      }
      if (!digits) {
        errBox.textContent = "Please enter a valid 10-digit Indian mobile number (+91, starting with 6–9).";
        errBox.hidden = false;
        return;
      }
      const pwCheck = evaluateStrongPassword(password);
      if (!pwCheck.valid) {
        errBox.textContent = pwCheck.error;
        errBox.hidden = false;
        return;
      }
      if (password !== confirmPassword) {
        errBox.textContent = "Password and Confirm Password do not match.";
        errBox.hidden = false;
        return;
      }

      try {
        await api.register({
          name,
          email,
          phone: `+91${digits}`,
          password,
          confirmPassword
        });
        document.getElementById("authSignupForm").reset();
        updateStrengthMeter("", "signupStrengthLabel", "signupStrengthFill", "signupStrengthRules");
        await syncState();
        showToast("Registration Successful!", `Welcome, ${appState.user.name}! Your account is ready.`);
        navigateTo("dashboard");
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    // Forgot Password OTP Send & Reset
    document.getElementById("sendResetOtpBtn").addEventListener("click", async () => {
      const errBox = document.getElementById("resetErrorBox");
      errBox.hidden = true;
      const digits = normalizeIndianPhone(document.getElementById("resetPhoneInput").value);
      if (!digits) {
        errBox.textContent = "Please enter your registered 10-digit Indian mobile number (+91).";
        errBox.hidden = false;
        return;
      }
      try {
        await api.sendOtp(`+91${digits}`);
        showToast("Reset OTP Sent", `Check SMS on +91 ${digits}.`);
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    document.getElementById("forgotPasswordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("resetErrorBox");
      errBox.hidden = true;
      const digits = normalizeIndianPhone(document.getElementById("resetPhoneInput").value);
      const code = document.getElementById("resetOtpCodeInput").value.trim();
      const newPassword = document.getElementById("resetNewPasswordInput").value;
      try {
        if (!digits) throw new Error("Enter a valid 10-digit +91 mobile number.");
        await api.forgotPassword({ phone: `+91${digits}`, code, newPassword });
        document.getElementById("forgotPasswordForm").reset();
        setAuthTab("login");
        const okBox = document.getElementById("loginSuccessBox");
        okBox.textContent = "Password reset verified! Please log in with your new password.";
        okBox.hidden = false;
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    setAuthTab("login");
    setLoginMethod("email");
  }

  // ==================== Home Page ====================
  function renderHome() {
    const openLost = appState.lostItems.filter((i) => i.status !== "matched").length;
    const openFound = appState.foundItems.filter((i) => i.status !== "matched").length;

    document.getElementById("homeStatLost").textContent = String(appState.lostItems.length);
    document.getElementById("homeStatFound").textContent = String(appState.foundItems.length);
    document.getElementById("homeStatMatched").textContent = String(appState.verifiedHistory.length);

    const topMatchEl = document.getElementById("homeTopMatch");
    const matches = getMatches(45);
    if (matches.length > 0) {
      const top = matches[0];
      topMatchEl.innerHTML = `
        <strong>${top.percentage}% Match</strong>: ${escapeHtml(top.lostItem.name)} &harr; ${escapeHtml(top.foundItem.name)}
        <div class="pair-meta">${escapeHtml(top.foundItem.location)} (${openLost} open lost, ${openFound} open found)</div>
      `;
    } else {
      topMatchEl.textContent = "All current open items have been resolved or no candidate pairs exceed 45%.";
    }
  }

  // ==================== Dashboard Page ====================
  function renderDashboard() {
    const welcomeEl = document.getElementById("dashUserName");
    if (welcomeEl) {
      welcomeEl.textContent = appState.user ? appState.user.name : "Campus Detective";
    }
    const dashMeta = document.getElementById("dashUserMeta");
    if (dashMeta && appState.user) {
      const phoneStatus = appState.user.phoneVerified ? "OTP Verified" : "Password Active";
      const googleStatus = appState.user.googleConnected
        ? `Google Connected (${escapeHtml(appState.user.googleEmail)})`
        : "Google: Not Connected";
      dashMeta.innerHTML = `
        <span class="meta-pill">Email: ${escapeHtml(appState.user.email)}</span>
        <span class="meta-pill">Phone: ${escapeHtml(appState.user.phone)} (${phoneStatus})</span>
        <span class="meta-pill">${googleStatus}</span>
      `;
    } else if (dashMeta) {
      dashMeta.innerHTML = "";
    }
    const dashLogoutBtn = document.getElementById("dashLogoutBtn");
    if (dashLogoutBtn) {
      dashLogoutBtn.hidden = !appState.user;
    }

    const totalLost = appState.lostItems.length;
    const totalFound = appState.foundItems.length;
    const openLost = appState.lostItems.filter((i) => i.status !== "matched").length;
    const openFound = appState.foundItems.filter((i) => i.status !== "matched").length;
    const verifiedCount = appState.verifiedHistory.length;
    const potentialMatches = getMatches(45).length;
    const unreadCount = appState.notifications.filter((n) => !n.read).length;

    document.getElementById("dashTotalLost").textContent = String(totalLost);
    document.getElementById("dashOpenLost").textContent = `${openLost} currently open`;
    document.getElementById("dashTotalFound").textContent = String(totalFound);
    document.getElementById("dashOpenFound").textContent = `${openFound} awaiting claim`;
    document.getElementById("dashTotalMatched").textContent = String(verifiedCount);
    document.getElementById("dashPotentialMatches").textContent = `${potentialMatches} AI matches ready for check`;
    const dashNotifSub = document.getElementById("dashNotifSub");
    if (dashNotifSub) {
      dashNotifSub.textContent = `${unreadCount} unread alert(s)`;
    }

    renderCategoryChart();
    renderDashboardItems();
  }

  function renderCategoryChart() {
    const chart = document.getElementById("categoryChart");
    const allItems = [...appState.lostItems, ...appState.foundItems];
    const counts = {};
    CATEGORIES.forEach((cat) => {
      counts[cat] = 0;
    });
    allItems.forEach((item) => {
      counts[item.category] = (counts[item.category] || 0) + 1;
    });

    const maxCount = Math.max(1, ...Object.values(counts));
    chart.innerHTML = CATEGORIES.map((cat) => {
      const count = counts[cat] || 0;
      const pct = Math.round((count / maxCount) * 100);
      return `
        <div class="chart-row">
          <span>${escapeHtml(cat)}</span>
          <div class="chart-bar-track">
            <div class="chart-bar-fill" style="width: ${pct}%"></div>
          </div>
          <strong>${count}</strong>
        </div>
      `;
    }).join("");
  }

  function renderDashboardItems() {
    const grid = document.getElementById("dashboardItemsGrid");
    const query = (document.getElementById("dashSearchInput").value || "").trim().toLowerCase();
    const catFilter = document.getElementById("dashCategoryFilter").value;
    const locFilter = (document.getElementById("dashLocationFilter").value || "").trim().toLowerCase();
    const dateFilter = document.getElementById("dashDateFilter").value;
    const typeFilter = document.getElementById("dashTypeFilter").value;

    let combined = [...appState.lostItems, ...appState.foundItems];
    if (typeFilter === "lost") combined = combined.filter((i) => i.type === "lost");
    if (typeFilter === "found") combined = combined.filter((i) => i.type === "found");
    if (typeFilter === "matched") combined = combined.filter((i) => i.status === "matched");
    if (typeFilter === "mine") combined = combined.filter((i) => i.isOwner);

    if (catFilter && catFilter !== "all") {
      combined = combined.filter((i) => i.category === catFilter);
    }
    if (locFilter) {
      combined = combined.filter((i) => i.location.toLowerCase().includes(locFilter));
    }
    if (dateFilter) {
      combined = combined.filter((i) => i.date === dateFilter);
    }
    if (query) {
      combined = combined.filter(
        (i) =>
          i.name.toLowerCase().includes(query) ||
          i.description.toLowerCase().includes(query) ||
          i.location.toLowerCase().includes(query) ||
          i.category.toLowerCase().includes(query)
      );
    }

    if (combined.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;">No items match your current search/filter criteria. Try clearing filters or reporting a new item.</div>`;
      return;
    }

    grid.innerHTML = combined
      .map((item) => {
        const typeBadge =
          item.type === "lost"
            ? `<span class="badge badge-lost">LOST • ${escapeHtml(item.id)}</span>`
            : `<span class="badge badge-found">FOUND • ${escapeHtml(item.id)}</span>`;
        const statusBadge =
          item.status === "matched"
            ? `<span class="badge badge-matched">Matched &amp; Claimed</span>`
            : `<span class="badge badge-info">${escapeHtml(item.category)}</span>`;

        const thumbHtml = item.image
          ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" />`
          : `<span class="muted-note">No photo uploaded</span>`;

        const primaryBtn =
          item.status === "matched"
            ? `<button type="button" class="btn btn-sm btn-secondary" data-go="verification">View Verified Log</button>`
            : item.type === "lost"
            ? `<button type="button" class="btn btn-sm btn-primary" data-inspect-lost="${escapeHtml(item.id)}">Find Matches</button>`
            : `<button type="button" class="btn btn-sm btn-primary" data-claim-target="item:${escapeHtml(item.id)}">Claim Item</button>`;

        const deleteBtn = item.isOwner
          ? `<button type="button" class="btn btn-sm btn-ghost" data-delete-item="${escapeHtml(item.id)}">Remove</button>`
          : "";

        return `
          <article class="item-card">
            <div class="item-thumb">${thumbHtml}</div>
            <div class="item-body">
              <div class="item-top-badges">
                ${typeBadge}
                ${statusBadge}
              </div>
              <h3>${escapeHtml(item.name)}</h3>
              <p class="item-desc">${escapeHtml(item.description)}</p>
              <div class="item-meta">
                <span><strong>Location:</strong> ${escapeHtml(item.location)}</span>
                <span><strong>Date:</strong> ${escapeHtml(item.date)}${item.time ? ` at ${escapeHtml(item.time)}` : ""}</span>
                <span><strong>Reporter:</strong> ${escapeHtml(item.reporterName || "Campus Member")}${item.isOwner ? " (You)" : ""}</span>
              </div>
              <div class="item-card-actions">
                ${primaryBtn}
                ${deleteBtn}
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ==================== Report Forms & Image Upload ====================
  function populateCategorySelects() {
    ["lostCategory", "foundCategory", "dashCategoryFilter"].forEach((id) => {
      const sel = document.getElementById(id);
      if (!sel) return;
      CATEGORIES.forEach((cat) => {
        const opt = document.createElement("option");
        opt.value = cat;
        opt.textContent = cat;
        sel.appendChild(opt);
      });
    });

    const lostDate = document.getElementById("lostDate");
    const foundDate = document.getElementById("foundDate");
    const foundTime = document.getElementById("foundTime");
    if (lostDate) lostDate.value = todayIso();
    if (foundDate) foundDate.value = todayIso();
    if (foundTime) foundTime.value = nowTimeStr();
  }

  async function handleImageSelected(target, dataUrl) {
    const previewBox = document.getElementById(`${target}ImagePreviewBox`);
    const analysisBox = document.getElementById(`${target}ImageAnalysisOutput`);
    const categoryVal = document.getElementById(`${target}Category`).value || "Other";
    const nameVal = document.getElementById(`${target}Name`).value || "Campus Item";

    if (!dataUrl) {
      formUploads[target].dataUrl = "";
      formUploads[target].analysis = null;
      previewBox.innerHTML = `
        <div class="preview-placeholder">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
            <rect x="3" y="3" width="18" height="18" rx="2"></rect>
            <circle cx="8.5" cy="8.5" r="1.5"></circle>
            <path d="m21 15-5-5L5 21"></path>
          </svg>
          <p>No photo uploaded yet</p>
          <span>Upload an image or click "Use Sample Demo Photo" to preview and analyze.</span>
        </div>`;
      analysisBox.innerHTML = `<p class="muted-note">Waiting for an image upload. Color detection &amp; 4&times;4 pixel signature run locally via HTML5 Canvas.</p>`;
      return;
    }

    previewBox.innerHTML = `<img src="${dataUrl}" alt="Uploaded item preview" />`;
    analysisBox.innerHTML = `<p class="muted-note">Image Analysis Agent extracting 4&times;4 RGB signature locally...</p>`;

    const analysis = await ImageAnalysisAgent.analyzeImage(dataUrl, categoryVal, nameVal);
    formUploads[target].dataUrl = dataUrl;
    formUploads[target].analysis = analysis;

    if (analysis) {
      analysisBox.innerHTML = `
        <div class="analysis-metrics">
          <div><strong>Status:</strong> Feature Vector Extracted <span class="badge badge-sim">4x4 Canvas Signature</span></div>
          <div class="color-swatch-row">
            <strong>Detected Color:</strong>
            <span class="color-swatch" style="background:${escapeHtml(analysis.colorHex)}"></span>
            <span>${escapeHtml(analysis.colorName)}</span>
          </div>
          <div><strong>Image Size:</strong> ${escapeHtml(analysis.resolution)}</div>
          <div>
            <strong>Simulated Visual Tags:</strong>
            <div class="tag-list">
              ${analysis.tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}
            </div>
          </div>
        </div>
      `;
    }
  }

  function setupReportForms() {
    ["lost", "found"].forEach((target) => {
      const fileInput = document.getElementById(`${target}ImageInput`);
      if (fileInput) {
        fileInput.addEventListener("change", (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (evt) => handleImageSelected(target, evt.target.result);
          reader.readAsDataURL(file);
        });
      }
    });

    document.querySelectorAll(".sample-photo-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.target;
        const idx = formUploads[target].sampleIndex % SAMPLE_DEMO_PHOTOS.length;
        formUploads[target].sampleIndex += 1;
        const sample = SAMPLE_DEMO_PHOTOS[idx];
        const catInput = document.getElementById(`${target}Category`);
        if (catInput && !catInput.value) catInput.value = sample.category;
        handleImageSelected(target, sample.dataUrl);
      });
    });

    document.querySelectorAll(".clear-photo-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.target;
        const input = document.getElementById(`${target}ImageInput`);
        if (input) input.value = "";
        handleImageSelected(target, "");
      });
    });

    document.getElementById("lostItemForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await submitItemReport("lost");
    });

    document.getElementById("foundItemForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await submitItemReport("found");
    });
  }

  async function submitItemReport(type) {
    const errorBox = document.getElementById(`${type}FormError`);
    errorBox.hidden = true;

    if (!appState.user) {
      errorBox.textContent = "Please log in or create an account first to submit a report.";
      errorBox.hidden = false;
      showToast("Login Required", "Sign in to submit and track your campus reports.");
      navigateTo("auth");
      return;
    }

    const name = document.getElementById(`${type}Name`).value.trim();
    const category = document.getElementById(`${type}Category`).value.trim();
    const date = document.getElementById(`${type}Date`).value.trim();
    const time = type === "found" ? document.getElementById("foundTime").value.trim() : "";
    const location = document.getElementById(`${type}Location`).value.trim();
    const description = document.getElementById(`${type}Description`).value.trim();
    const privateDetail =
      type === "lost"
        ? document.getElementById("lostSecretHint").value.trim()
        : document.getElementById("foundPrivateDetail").value.trim();

    if (!name || !category || !date || (type === "found" && !time) || !location || !description) {
      errorBox.textContent = "Please complete all required fields (*) before submitting.";
      errorBox.hidden = false;
      return;
    }

    let analysis = formUploads[type].analysis;
    if (formUploads[type].dataUrl && !analysis) {
      analysis = await ImageAnalysisAgent.analyzeImage(formUploads[type].dataUrl, category, name);
    }

    try {
      const resp = await api.createItem({
        type,
        name,
        category,
        date,
        time,
        location,
        description,
        privateDetail,
        image: formUploads[type].dataUrl || "",
        imageAnalysis: analysis || null
      });

      document.getElementById(`${type}ItemForm`).reset();
      document.getElementById(`${type}Date`).value = todayIso();
      if (type === "found") document.getElementById("foundTime").value = nowTimeStr();
      handleImageSelected(type, "");

      await syncState();
      showToast(
        `${type === "lost" ? "Lost" : "Found"} Report Saved (#${resp.item.id})`,
        "Saved to SQLite database! Running AI Image & Text Match Finder..."
      );

      if (type === "lost") {
        document.getElementById("matchFocusLost").value = resp.item.id;
      }
      navigateTo("match-finder");
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    }
  }

  // ==================== AI Image & Text Match Finder ====================
  function renderMatchFinder() {
    const focusSelect = document.getElementById("matchFocusLost");
    const minScoreSelect = document.getElementById("matchMinScore");
    const previousFocus = focusSelect.value || "all";

    const openLost = appState.lostItems.filter((i) => i.status !== "matched");
    focusSelect.innerHTML = `<option value="all">All Open Lost Items (${openLost.length})</option>`;
    openLost.forEach((item) => {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = `${item.id} – ${item.name}`;
      focusSelect.appendChild(opt);
    });
    if (Array.from(focusSelect.options).some((o) => o.value === previousFocus)) {
      focusSelect.value = previousFocus;
    }

    const minScore = Number(minScoreSelect.value || 50);
    let matches = getMatches(minScore);
    if (focusSelect.value !== "all") {
      matches = matches.filter((m) => m.lostId === focusSelect.value);
    }

    document.getElementById("matchPipelineStatus").textContent =
      `Analyzed ${openLost.length} open lost item(s) • Found ${matches.length} deterministic match(es).`;

    const list = document.getElementById("matchesList");
    if (matches.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <h3>No Candidate Matches Above ${minScore}%</h3>
          <p>Try lowering the minimum match percentage filter, reporting a matching item, or clicking <strong>+ Simulate Live Match</strong>.</p>
        </div>
      `;
      return;
    }

    list.innerHTML = matches
      .map((m) => {
        const highClass = m.percentage >= 75 ? "score-high" : "";
        const lostImg = m.lostItem.image
          ? `<img class="pair-thumb" src="${escapeHtml(m.lostItem.image)}" alt="${escapeHtml(m.lostItem.name)}" />`
          : `<div class="pair-thumb" style="display:grid;place-items:center;font-size:0.7rem;color:#64748b;">No Photo</div>`;
        const foundImg = m.foundItem.image
          ? `<img class="pair-thumb" src="${escapeHtml(m.foundItem.image)}" alt="${escapeHtml(m.foundItem.name)}" />`
          : `<div class="pair-thumb" style="display:grid;place-items:center;font-size:0.7rem;color:#64748b;">No Photo</div>`;

        const breakdownLine =
          m.breakdown.visualPct !== null
            ? `Image Sim ${m.breakdown.visualPct}% (${m.breakdown.visual}/${m.breakdown.visualMax}) • Text Sim ${m.breakdown.textPct}% (${m.breakdown.description}/30) • Cat ${m.breakdown.category}/15 • Loc ${m.breakdown.location}/12`
            : `Text Sim ${m.breakdown.textPct}% (${m.breakdown.description}/45) • Cat ${m.breakdown.category}/25 • Loc ${m.breakdown.location}/20 • Date ${m.breakdown.date}/10`;

        return `
          <article class="match-card">
            <div class="match-card-header">
              <div class="match-score-pill">
                <span class="score-circle ${highClass}">${m.percentage}% Match</span>
                <div>
                  <strong>${escapeHtml(m.lostItem.category)}</strong>
                  <div class="pair-meta">${breakdownLine}</div>
                </div>
              </div>
              <button type="button" class="btn btn-primary" data-claim-target="pair:${escapeHtml(m.lostId)}|${escapeHtml(m.foundId)}">
                Claim Item &amp; Verify &rarr;
              </button>
            </div>

            <div class="match-pair-grid">
              <div class="pair-side">
                ${lostImg}
                <div>
                  <span class="badge badge-lost">LOST • ${escapeHtml(m.lostId)}</span>
                  <h3>${escapeHtml(m.lostItem.name)}</h3>
                  <p>${escapeHtml(m.lostItem.description)}</p>
                  <div class="pair-meta">${escapeHtml(m.lostItem.location)} • ${escapeHtml(m.lostItem.date)}</div>
                </div>
              </div>

              <div class="pair-side pair-side-found">
                ${foundImg}
                <div>
                  <span class="badge badge-found">FOUND • ${escapeHtml(m.foundId)}</span>
                  <h3>${escapeHtml(m.foundItem.name)}</h3>
                  <p>${escapeHtml(m.foundItem.description)}</p>
                  <div class="pair-meta">${escapeHtml(m.foundItem.location)} • ${escapeHtml(m.foundItem.date)}${m.foundItem.time ? ` ${escapeHtml(m.foundItem.time)}` : ""}</div>
                </div>
              </div>
            </div>

            <div class="match-reasons">
              <div class="reason-chips">
                ${m.reasons.map((r) => `<span class="reason-chip">${escapeHtml(r)}</span>`).join("")}
              </div>
              <span class="pair-meta">Private contact info &amp; hidden identifying details remain protected.</span>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ==================== Claim Item & Ownership Verification ====================
  function buildVerifyCandidates() {
    const candidates = [];
    const matches = getMatches(40);
    matches.forEach((m) => {
      candidates.push({
        key: `pair:${m.lostId}|${m.foundId}`,
        label: `${m.percentage}% AI Match: ${m.lostItem.name} (${m.lostId} ↔ ${m.foundId})`,
        lostItem: m.lostItem,
        foundItem: m.foundItem,
        targetItem: m.foundItem,
        percentage: m.percentage
      });
    });

    appState.foundItems
      .filter((f) => f.status !== "matched")
      .forEach((f) => {
        candidates.push({
          key: `item:${f.id}`,
          label: `Found Item #${f.id}: ${f.name} (${f.location})`,
          lostItem: null,
          foundItem: f,
          targetItem: f,
          percentage: null
        });
      });

    return candidates;
  }

  function renderVerificationPage() {
    const select = document.getElementById("verifyMatchSelect");
    const summary = document.getElementById("verifyMatchSummary");
    const questionsContainer = document.getElementById("verifyQuestionsContainer");
    const formActions = document.getElementById("verifyFormActions");
    const resultBox = document.getElementById("verifyResultBox");
    resultBox.hidden = true;

    const candidates = buildVerifyCandidates();
    if (candidates.length === 0) {
      select.innerHTML = `<option value="">No open items available to claim</option>`;
      summary.innerHTML = `<span class="muted-note">All current items have been matched or claimed.</span>`;
      questionsContainer.innerHTML = "";
      formActions.hidden = true;
    } else {
      formActions.hidden = false;
      select.innerHTML = candidates
        .map((c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(c.label)}</option>`)
        .join("");

      if (selectedVerifyTarget && candidates.some((c) => c.key === selectedVerifyTarget)) {
        select.value = selectedVerifyTarget;
      } else {
        selectedVerifyTarget = select.value;
      }

      const active = candidates.find((c) => c.key === select.value) || candidates[0];
      summary.innerHTML = active.lostItem
        ? `<strong>Claiming Matched Pair:</strong> Lost #${escapeHtml(active.lostItem.id)} &harr; Found #${escapeHtml(active.foundItem.id)} (<em>${escapeHtml(active.foundItem.name)}</em>, ${active.percentage}% match).`
        : `<strong>Claiming Found Item:</strong> #${escapeHtml(active.targetItem.id)} – <em>${escapeHtml(active.targetItem.name)}</em> (${escapeHtml(active.targetItem.location)}).`;

      const questions = VerificationAgent.generateQuestions(active.lostItem, active.targetItem);
      questionsContainer.innerHTML = questions
        .map((q) => {
          if (q.type === "choice") {
            return `
              <div class="verify-question-card">
                <label>${escapeHtml(q.prompt)}</label>
                <div class="verify-options">
                  ${q.options
                    .map(
                      (opt) => `
                    <label class="radio-option">
                      <input type="radio" name="${escapeHtml(q.id)}" value="${escapeHtml(opt)}" required />
                      <span>${escapeHtml(opt)}</span>
                    </label>
                  `
                    )
                    .join("")}
                </div>
              </div>
            `;
          }
          return `
            <div class="verify-question-card">
              <label for="${escapeHtml(q.id)}">${escapeHtml(q.prompt)}</label>
              <input type="text" id="${escapeHtml(q.id)}" name="${escapeHtml(q.id)}" class="input" placeholder="${escapeHtml(q.placeholder || "")}" required />
            </div>
          `;
        })
        .join("");
    }

    renderClaimsList("claimsReviewList");
    renderVerifiedHistory();
  }

  function renderClaimsList(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!appState.user) {
      container.innerHTML = `<p class="muted-note">Log in to view your submitted claims, review incoming claims on your reports, and send safe messages.</p>`;
      return;
    }

    if (appState.claims.length === 0) {
      container.innerHTML = `<p class="muted-note">No claim requests yet. Submit a claim on any matched or found item!</p>`;
      return;
    }

    container.innerHTML = appState.claims
      .map((c) => {
        const statusCls =
          c.status === "approved"
            ? "badge-matched"
            : c.status === "rejected"
            ? "badge-lost"
            : "badge-info";

        const reviewActions =
          c.isReporter && c.status === "pending"
            ? `
              <div class="header-actions">
                <button type="button" class="btn btn-sm btn-success" data-decide-claim="${escapeHtml(c.id)}" data-decision="approved">Approve Claim</button>
                <button type="button" class="btn btn-sm btn-outline" data-decide-claim="${escapeHtml(c.id)}" data-decision="rejected">Reject</button>
              </div>
            `
            : "";

        const msgsHtml = (c.messages || [])
          .map(
            (m) => `
            <div class="claim-msg ${m.isSelf ? "self" : ""}">
              <strong>${escapeHtml(m.senderName)}:</strong> ${escapeHtml(m.message)}
              <span class="pair-meta">(${escapeHtml(m.createdAt)})</span>
            </div>
          `
          )
          .join("");

        return `
          <div class="claim-card">
            <div class="claim-card-head">
              <div>
                <strong>${escapeHtml(c.targetItemName)}</strong> <span class="pair-meta">(#${escapeHtml(c.targetItemId)})</span>
                <div class="pair-meta">
                  Claimant: ${escapeHtml(c.claimantName)} • Ownership Score: <strong>${c.verificationScore}%</strong> • ${escapeHtml(c.createdAt)}
                </div>
              </div>
              <span class="badge ${statusCls}">${escapeHtml(c.status.toUpperCase())}</span>
            </div>
            <div><strong>Claimant Proof:</strong> ${escapeHtml(c.proofNote)}</div>
            ${reviewActions}
            <div class="claim-chat-box">${msgsHtml || '<span class="muted-note">No safe messages yet.</span>'}</div>
            <form class="claim-msg-form" data-claim-msg-form="${escapeHtml(c.id)}">
              <input type="text" class="input input-sm" placeholder="Send a safe message (no phone/email shared)..." required />
              <button type="submit" class="btn btn-sm btn-secondary">Send</button>
            </form>
          </div>
        `;
      })
      .join("");
  }

  function renderVerifiedHistory() {
    const historyList = document.getElementById("verifiedHistoryList");
    if (!historyList) return;
    if (appState.verifiedHistory.length === 0) {
      historyList.innerHTML = `<p class="muted-note">No ownership verifications completed yet.</p>`;
      return;
    }
    historyList.innerHTML = appState.verifiedHistory
      .map(
        (v) => `
        <div class="verified-history-item">
          <strong>${escapeHtml(v.itemName)}</strong>
          <div>${v.lostId === v.foundId ? `Item: ${escapeHtml(v.foundId)}` : `Pair: ${escapeHtml(v.lostId)} &harr; ${escapeHtml(v.foundId)}`} • Score: ${v.score}%</div>
          <div class="pair-meta">Verified on ${escapeHtml(v.verifiedAt)}</div>
        </div>
      `
      )
      .join("");
  }

  function setupVerificationForm() {
    document.getElementById("verifyMatchSelect").addEventListener("change", (e) => {
      selectedVerifyTarget = e.target.value;
      renderVerificationPage();
    });

    document.getElementById("verificationForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const resultBox = document.getElementById("verifyResultBox");

      if (!appState.user) {
        showToast("Login Required", "Please log in to submit a claim request.");
        navigateTo("auth");
        return;
      }

      const candidates = buildVerifyCandidates();
      const active = candidates.find((c) => c.key === selectedVerifyTarget) || candidates[0];
      if (!active) return;

      const formData = new FormData(e.target);
      const proofNote = document.getElementById("claimProofNoteInput").value.trim();
      if (!proofNote) return;

      const answers = {
        q_zone: formData.get("q_zone") || "",
        q_color: formData.get("q_color") || "",
        q_detail: formData.get("q_detail") || ""
      };

      try {
        const resp = await api.submitClaim({
          lostId: active.lostItem ? active.lostItem.id : "",
          foundId: active.foundItem ? active.foundItem.id : "",
          targetItemId: active.targetItem.id,
          answers,
          proofNote
        });

        document.getElementById("verificationForm").reset();
        await syncState();
        updateNavBadges();
        renderClaimsList("claimsReviewList");

        resultBox.hidden = false;
        resultBox.className = "verify-result passed";
        resultBox.innerHTML = `
          <strong>Claim Request Submitted! (#${escapeHtml(resp.claimId)} • Verification Score: ${resp.verificationScore}%)</strong>
          <p>The original reporter has been notified safely without exposing your phone number or email. You can message them below or track status in <strong>My Profile</strong>.</p>
        `;
        showToast("Claim Request Sent!", `Ownership score: ${resp.verificationScore}%. Reporter notified.`);
      } catch (err) {
        resultBox.hidden = false;
        resultBox.className = "verify-result failed";
        resultBox.textContent = err.message;
      }
    });
  }

  // ==================== Notifications Page ====================
  function renderNotificationsPage() {
    const list = document.getElementById("notificationsList");
    let items = appState.notifications;

    if (currentNotifFilter === "unread") items = items.filter((n) => !n.read);
    if (currentNotifFilter === "match") items = items.filter((n) => n.kind === "match");
    if (currentNotifFilter === "claim") items = items.filter((n) => n.kind === "claim");
    if (currentNotifFilter === "verified") items = items.filter((n) => n.kind === "verified");

    if (items.length === 0) {
      list.innerHTML = `<div class="empty-state">No notifications in this filter view.</div>`;
      return;
    }

    list.innerHTML = items
      .map((n) => {
        let actionBtn = `<button type="button" class="btn btn-sm btn-secondary" data-go="dashboard">View Dashboard</button>`;
        if (n.kind === "match" && n.lostId && n.foundId) {
          actionBtn = `<button type="button" class="btn btn-sm btn-primary" data-claim-target="pair:${escapeHtml(n.lostId)}|${escapeHtml(n.foundId)}">Claim / Verify</button>`;
        } else if (n.kind === "claim") {
          actionBtn = `<button type="button" class="btn btn-sm btn-primary" data-go="profile">Review Claim</button>`;
        }

        return `
          <div class="notif-item ${n.read ? "" : "unread"}">
            <div class="notif-body">
              <h3>${escapeHtml(n.title)}</h3>
              <p>${escapeHtml(n.message)}</p>
              <span class="notif-time">${escapeHtml(n.createdAt)} • ${n.read ? "Read" : "Unread"}</span>
            </div>
            <div class="notif-actions">
              ${actionBtn}
              ${
                !n.read
                  ? `<button type="button" class="btn btn-sm btn-outline" data-mark-read="${escapeHtml(n.id)}">Mark Read</button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");
  }

  // ==================== My Profile Page ====================
  function renderProfilePage() {
    const infoBox = document.getElementById("profileInfoBox");
    const lostBox = document.getElementById("profileLostList");
    const foundBox = document.getElementById("profileFoundList");
    const profileLogoutBtn = document.getElementById("profileLogoutBtn");

    if (!appState.user) {
      infoBox.innerHTML = `
        <p class="muted-note">You are not signed in yet. Log in or register to view your reports and claim requests.</p>
        <button type="button" class="btn btn-primary" data-go="auth">Go to Login / Sign Up</button>
      `;
      if (profileLogoutBtn) profileLogoutBtn.hidden = true;
      lostBox.innerHTML = `<p class="muted-note">Sign in to see your lost reports.</p>`;
      foundBox.innerHTML = `<p class="muted-note">Sign in to see your found reports.</p>`;
      renderClaimsList("profileClaimsList");
      return;
    }

    if (profileLogoutBtn) profileLogoutBtn.hidden = false;
    infoBox.innerHTML = `
      <div class="profile-row"><span>Full Name</span><strong>${escapeHtml(appState.user.name)}</strong></div>
      <div class="profile-row"><span>Registered Email</span><strong>${escapeHtml(appState.user.email)}</strong></div>
      <div class="profile-row"><span>Indian Mobile (+91)</span><strong>${escapeHtml(appState.user.phone)}</strong></div>
      <div class="profile-row"><span>Phone Verification</span><strong>${appState.user.phoneVerified ? "Verified via OTP" : "Registered (Password Active)"}</strong></div>
    `;

    const googleBox = document.getElementById("googleSettingsBox");
    if (googleBox) {
      if (appState.user.googleConnected) {
        googleBox.innerHTML = `
          <div>
            <strong>Google Account Connected</strong>
            <div class="pair-meta">Connected as ${escapeHtml(appState.user.googleEmail)}</div>
          </div>
          <button type="button" id="disconnectGoogleBtn" class="btn btn-sm btn-outline">Disconnect Google Account</button>
        `;
      } else {
        googleBox.innerHTML = `
          <div>
            <strong>Google Account: Not Connected</strong>
            <div class="pair-meta">${
              appState.googleConfigured
                ? "Click Connect to authorize via official Google OAuth."
                : "Requires GOOGLE_CLIENT_ID &amp; GOOGLE_CLIENT_SECRET in .env."
            }</div>
          </div>
          <button type="button" id="connectGoogleSettingsBtn" class="btn btn-sm btn-secondary">Connect Google Account</button>
        `;
      }
    }

    const myLost = appState.lostItems.filter((i) => i.isOwner);
    const myFound = appState.foundItems.filter((i) => i.isOwner);

    lostBox.innerHTML = myLost.length
      ? myLost
          .map(
            (i) => `
          <div class="profile-list-item">
            <div>
              <strong>${escapeHtml(i.name)}</strong> <span class="badge badge-${i.status === "matched" ? "matched" : "lost"}">${escapeHtml(i.status)}</span>
              <div class="pair-meta">${escapeHtml(i.location)} • ${escapeHtml(i.date)}</div>
            </div>
            <button type="button" class="btn btn-xs btn-ghost" data-delete-item="${escapeHtml(i.id)}">Remove</button>
          </div>
        `
          )
          .join("")
      : `<p class="muted-note">You haven't reported any lost items yet.</p>`;

    foundBox.innerHTML = myFound.length
      ? myFound
          .map(
            (i) => `
          <div class="profile-list-item">
            <div>
              <strong>${escapeHtml(i.name)}</strong> <span class="badge badge-${i.status === "matched" ? "matched" : "found"}">${escapeHtml(i.status)}</span>
              <div class="pair-meta">${escapeHtml(i.location)} • ${escapeHtml(i.date)}${i.time ? ` ${escapeHtml(i.time)}` : ""}</div>
            </div>
            <button type="button" class="btn btn-xs btn-ghost" data-delete-item="${escapeHtml(i.id)}">Remove</button>
          </div>
        `
          )
          .join("")
      : `<p class="muted-note">You haven't reported any found items yet.</p>`;

    renderClaimsList("profileClaimsList");
  }

  function setupProfileForms() {
    const togglePass = (btnId, inputId) => {
      const btn = document.getElementById(btnId);
      const input = document.getElementById(inputId);
      if (!btn || !input) return;
      btn.addEventListener("click", () => {
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "Show" : "Hide";
      });
    };
    togglePass("toggleCurrentPassBtn", "currentPassInput");
    togglePass("toggleNewPassBtn", "newPassInput");

    const newPassInput = document.getElementById("newPassInput");
    newPassInput.addEventListener("input", () => {
      updateStrengthMeter(
        newPassInput.value,
        "changeStrengthLabel",
        "changeStrengthFill",
        "changeStrengthRules"
      );
    });

    document.getElementById("changePasswordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("changePassError");
      const okBox = document.getElementById("changePassSuccess");
      errBox.hidden = true;
      okBox.hidden = true;

      if (!appState.user) {
        errBox.textContent = "Please log in first to change your password.";
        errBox.hidden = false;
        return;
      }

      const currentPassword = document.getElementById("currentPassInput").value;
      const newPassword = newPassInput.value;
      const pwCheck = evaluateStrongPassword(newPassword);
      if (!pwCheck.valid) {
        errBox.textContent = pwCheck.error;
        errBox.hidden = false;
        return;
      }
      try {
        await api.changePassword({ currentPassword, newPassword });
        document.getElementById("changePasswordForm").reset();
        updateStrengthMeter("", "changeStrengthLabel", "changeStrengthFill", "changeStrengthRules");
        okBox.textContent = "Password updated and hashed securely in SQLite!";
        okBox.hidden = false;
        showToast("Password Updated", "Your account password has been changed.");
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });
  }

  // ==================== Interactive AI Agents Workflow Demo ====================
  function runInteractiveAgentWorkflow() {
    const log = document.getElementById("workflowLogOutput");
    const badge = document.getElementById("workflowRunBadge");
    [1, 2, 3, 4].forEach((n) => {
      const el = document.querySelector(`[data-agent-step="${n}"]`);
      const st = document.getElementById(`wfStep${n}Status`);
      if (el) el.classList.remove("active", "done");
      if (st) st.textContent = "Queued";
    });
    badge.textContent = "Running Pipeline...";

    const sampleLost = appState.lostItems[0];
    const sampleFound = appState.foundItems[0];
    const matchPreview =
      sampleLost && sampleFound
        ? MatchingAgent.scorePair(sampleLost, sampleFound)
        : { percentage: 85, reasons: ["Image & text alignment"] };

    const setStep = (stepNum, state, statusText, messageHtml) => {
      const el = document.querySelector(`[data-agent-step="${stepNum}"]`);
      const st = document.getElementById(`wfStep${stepNum}Status`);
      if (el) {
        el.classList.toggle("active", state === "active");
        el.classList.toggle("done", state === "done");
      }
      if (st) st.textContent = statusText;
      if (messageHtml) log.innerHTML = messageHtml;
    };

    setStep(
      1,
      "active",
      "Analyzing...",
      `<strong>Step 1 – Image Analysis Agent:</strong> Extracting 4&times;4 RGB color grid &amp; dominant color <code>${escapeHtml(
        (sampleLost && sampleLost.imageAnalysis && sampleLost.imageAnalysis.colorName) || "Blue"
      )}</code>.`
    );

    setTimeout(() => {
      setStep(1, "done", "Complete");
      setStep(
        2,
        "active",
        "Matching...",
        `<strong>Step 2 – Matching Agent:</strong> Computing deterministic visual cosine similarity + NLP text score... Scored <strong>${matchPreview.percentage}%</strong>.`
      );
    }, 650);

    setTimeout(() => {
      setStep(2, "done", "Complete");
      setStep(
        3,
        "active",
        "Securing...",
        `<strong>Step 3 – Verification Agent:</strong> Masking private details and preparing safe claim verification questions.`
      );
    }, 1300);

    setTimeout(() => {
      setStep(3, "done", "Complete");
      setStep(
        4,
        "active",
        "Notifying...",
        `<strong>Step 4 – Notification Agent:</strong> Dispatching real-time match &amp; claim notifications in SQLite!`
      );
    }, 1950);

    setTimeout(() => {
      setStep(4, "done", "Complete");
      badge.textContent = "Pipeline Completed";
      log.innerHTML = `<strong>All 4 AI Agents Completed!</strong> Sample pair scored <strong>${matchPreview.percentage}%</strong> (${escapeHtml(
        (matchPreview.reasons || []).join(", ")
      )}) with private details safely protected.`;
      showToast("AI Workflow Complete", "All 4 specialized agents executed cleanly.");
    }, 2500);
  }

  // ==================== Global Events & Boot ====================
  function bindGlobalEvents() {
    document.querySelectorAll(".nav-link").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo(btn.dataset.page));
    });

    document.querySelector(".brand").addEventListener("click", (e) => {
      e.preventDefault();
      navigateTo(appState.user ? "dashboard" : "home");
    });

    const mobileBtn = document.getElementById("mobileMenuBtn");
    const primaryNav = document.getElementById("primaryNav");
    mobileBtn.addEventListener("click", () => {
      const open = primaryNav.classList.toggle("open");
      mobileBtn.setAttribute("aria-expanded", String(open));
    });

    document.addEventListener("click", async (e) => {
      if (e.target.closest("#navAuthBtn")) {
        setAuthTab("login");
        navigateTo("auth");
        return;
      }

      if (e.target.closest("#navLogoutBtn") || e.target.closest("#dashLogoutBtn") || e.target.closest("#profileLogoutBtn")) {
        await handleLogout();
        return;
      }

      if (e.target.closest("#connectGoogleSettingsBtn")) {
        try {
          const res = await api.startGoogleOAuth();
          if (res.authUrl) window.location.href = res.authUrl;
        } catch (err) {
          showToast("Google OAuth Setup Needed", err.message);
        }
        return;
      }

      if (e.target.closest("#disconnectGoogleBtn")) {
        try {
          await api.disconnectGoogle();
          await syncState();
          renderCurrentPage();
          showToast("Google Disconnected", "Google identity unlinked from your account.");
        } catch (err) {
          showToast("Error", err.message);
        }
        return;
      }

      const goBtn = e.target.closest("[data-go]");
      if (goBtn) {
        navigateTo(goBtn.dataset.go);
        return;
      }

      const dashFilterBtn = e.target.closest("[data-dash-filter]");
      if (dashFilterBtn) {
        document.getElementById("dashTypeFilter").value = dashFilterBtn.dataset.dashFilter;
        renderDashboardItems();
        document.getElementById("dashRegistryCard").scrollIntoView({ behavior: "smooth" });
        return;
      }

      const inspectLostBtn = e.target.closest("[data-inspect-lost]");
      if (inspectLostBtn) {
        document.getElementById("matchFocusLost").value = inspectLostBtn.dataset.inspectLost;
        navigateTo("match-finder");
        return;
      }

      const claimBtn = e.target.closest("[data-claim-target]");
      if (claimBtn) {
        selectedVerifyTarget = claimBtn.dataset.claimTarget;
        navigateTo("verification");
        return;
      }

      const decideBtn = e.target.closest("[data-decide-claim]");
      if (decideBtn) {
        try {
          const claimId = decideBtn.dataset.decideClaim;
          const decision = decideBtn.dataset.decision;
          await api.decideClaim(claimId, decision);
          await syncState();
          renderCurrentPage();
          showToast(`Claim ${decision.toUpperCase()}`, `Claim #${claimId} marked as ${decision}.`);
        } catch (err) {
          showToast("Action Error", err.message);
        }
        return;
      }

      const markReadBtn = e.target.closest("[data-mark-read]");
      if (markReadBtn) {
        await api.markNotificationRead(markReadBtn.dataset.markRead);
        await syncState();
        updateNavBadges();
        renderNotificationsPage();
        return;
      }

      const deleteBtn = e.target.closest("[data-delete-item]");
      if (deleteBtn) {
        try {
          const id = deleteBtn.dataset.deleteItem;
          await api.deleteItem(id);
          await syncState();
          renderCurrentPage();
          showToast("Item Removed", `Deleted report #${id} from SQLite.`);
        } catch (err) {
          showToast("Permission Notice", err.message);
        }
      }
    });

    // Safe claim message form submit (delegated)
    document.addEventListener("submit", async (e) => {
      const msgForm = e.target.closest("[data-claim-msg-form]");
      if (!msgForm) return;
      e.preventDefault();
      const input = msgForm.querySelector("input");
      const text = (input.value || "").trim();
      if (!text) return;
      try {
        await api.sendClaimMessage(msgForm.dataset.claimMsgForm, text);
        input.value = "";
        await syncState();
        renderCurrentPage();
      } catch (err) {
        showToast("Message Error", err.message);
      }
    });

    // Smart Search & Filter listeners
    ["dashSearchInput", "dashLocationFilter"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderDashboardItems);
    });
    ["dashCategoryFilter", "dashDateFilter", "dashTypeFilter"].forEach((id) => {
      document.getElementById(id).addEventListener("change", renderDashboardItems);
    });
    document.getElementById("clearDashFiltersBtn").addEventListener("click", () => {
      document.getElementById("dashSearchInput").value = "";
      document.getElementById("dashCategoryFilter").value = "all";
      document.getElementById("dashLocationFilter").value = "";
      document.getElementById("dashDateFilter").value = "";
      document.getElementById("dashTypeFilter").value = "all";
      renderDashboardItems();
    });

    // Match Finder controls
    document.getElementById("matchFocusLost").addEventListener("change", renderMatchFinder);
    document.getElementById("matchMinScore").addEventListener("change", renderMatchFinder);
    document.getElementById("runMatchScanBtn").addEventListener("click", () => {
      renderMatchFinder();
      const count = getMatches(Number(document.getElementById("matchMinScore").value || 50)).length;
      showToast("AI Image & Text Scan Complete", `Found ${count} candidate match(es) using pixel & NLP similarity.`);
    });

    // Notifications
    document.querySelectorAll("[data-notif-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-notif-filter]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentNotifFilter = btn.dataset.notifFilter;
        renderNotificationsPage();
      });
    });

    document.getElementById("markAllReadBtn").addEventListener("click", async () => {
      await api.markAllNotificationsRead();
      await syncState();
      updateNavBadges();
      renderNotificationsPage();
    });

    // AI Agents workflow
    document.getElementById("runAgentWorkflowDemoBtn").addEventListener("click", runInteractiveAgentWorkflow);

    // Demo Mode bar
    document.getElementById("demoToggleBtn").addEventListener("click", () => {
      appState.demoMode = !appState.demoMode;
      renderDemoBanner();
    });

    document.getElementById("demoSimulateBtn").addEventListener("click", async () => {
      if (!appState.user) {
        showToast("Login Required", "Sign in first (or click Fill & Sign In Demo) to simulate a live campus report.");
        navigateTo("auth");
        return;
      }
      try {
        const res = await api.demoSimulate();
        await syncState();
        showToast("Live Match Simulated!", `Saved #${res.lostId} & #${res.foundId} to SQLite.`);
        navigateTo("match-finder");
      } catch (err) {
        showToast("Simulation Error", err.message);
      }
    });

    document.getElementById("demoResetBtn").addEventListener("click", async () => {
      try {
        await api.demoReset();
        selectedVerifyTarget = null;
        document.getElementById("matchFocusLost").value = "all";
        await syncState();
        renderCurrentPage();
        showToast("Sample Data Reset", "Restored default campus demo dataset in SQLite.");
      } catch (err) {
        showToast("Reset Error", err.message);
      }
    });

    // Demo Modal
    const demoModal = document.getElementById("demoModal");
    const closeModal = () => {
      demoModal.hidden = true;
    };
    document.getElementById("demoGuideBtn").addEventListener("click", () => {
      demoModal.hidden = false;
    });
    document.getElementById("closeDemoModalBtn").addEventListener("click", closeModal);
    document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
    document.getElementById("modalGoMatchesBtn").addEventListener("click", () => {
      closeModal();
      navigateTo("match-finder");
    });
    demoModal.addEventListener("click", (e) => {
      if (e.target === demoModal) closeModal();
    });
  }

  // Boot app
  document.addEventListener("DOMContentLoaded", async () => {
    populateCategorySelects();
    setupAuthPage();
    setupReportForms();
    setupVerificationForm();
    setupProfileForms();
    bindGlobalEvents();

    await syncState();

    const initialHash = window.location.hash.replace(/^#/, "");
    if (initialHash && document.getElementById(`page-${initialHash}`)) {
      navigateTo(initialHash, false);
    } else if (!appState.user) {
      navigateTo("auth", false);
    } else {
      navigateTo("dashboard", false);
    }

    window.addEventListener("hashchange", () => {
      const hashPage = window.location.hash.replace(/^#/, "") || (appState.user ? "dashboard" : "auth");
      if (document.getElementById(`page-${hashPage}`)) {
        navigateTo(hashPage, false);
      }
    });
  });
})();
