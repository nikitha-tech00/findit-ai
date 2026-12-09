/* =========================================================
   FindIt AI – Sample Campus Data & localStorage Persistence
   ========================================================= */

(function (global) {
  "use strict";

  const STORAGE_KEYS = {
    STATE: "findit_ai_campus_state_v1"
  };

  const DEFAULT_DEMO_USER = {
    name: "Alex Student",
    email: "alex.student@campus.edu",
    phone: "9876543210",
    password: "Campus@123"
  };

  async function apiRequest(url, options = {}) {
    const resp = await fetch(url, {
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {})
      },
      ...options
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.error || `Request failed (${resp.status})`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const FindItApi = {
    fetchState: () => apiRequest("/api/state", { method: "GET" }),
    login: (payload) => apiRequest("/api/auth/login", { method: "POST", body: JSON.stringify(payload) }),
    register: (payload) => apiRequest("/api/auth/register", { method: "POST", body: JSON.stringify(payload) }),
    logout: () => apiRequest("/api/auth/logout", { method: "POST", body: "{}" }),
    changePassword: (payload) => apiRequest("/api/auth/change-password", { method: "POST", body: JSON.stringify(payload) }),
    sendOtp: (phone) => apiRequest("/api/auth/otp/send", { method: "POST", body: JSON.stringify({ phone }) }),
    verifyOtp: (phone, code) => apiRequest("/api/auth/otp/verify", { method: "POST", body: JSON.stringify({ phone, code }) }),
    forgotPassword: (payload) => apiRequest("/api/auth/forgot-password", { method: "POST", body: JSON.stringify(payload) }),
    startGoogleOAuth: () => apiRequest("/api/auth/google/start", { method: "POST", body: "{}" }),
    disconnectGoogle: () => apiRequest("/api/auth/google/disconnect", { method: "POST", body: "{}" }),
    createItem: (payload) => apiRequest("/api/items", { method: "POST", body: JSON.stringify(payload) }),
    deleteItem: (id) => apiRequest(`/api/items/${encodeURIComponent(id)}`, { method: "DELETE" }),
    submitClaim: (payload) => apiRequest("/api/claims", { method: "POST", body: JSON.stringify(payload) }),
    decideClaim: (claimId, decision) =>
      apiRequest(`/api/claims/${encodeURIComponent(claimId)}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision })
      }),
    sendClaimMessage: (claimId, message) =>
      apiRequest(`/api/claims/${encodeURIComponent(claimId)}/messages`, {
        method: "POST",
        body: JSON.stringify({ message })
      }),
    markNotificationRead: (id) =>
      apiRequest("/api/notifications/read", { method: "POST", body: JSON.stringify({ id }) }),
    markAllNotificationsRead: () =>
      apiRequest("/api/notifications/read-all", { method: "POST", body: "{}" }),
    demoSimulate: () => apiRequest("/api/demo/simulate", { method: "POST", body: "{}" }),
    demoReset: () => apiRequest("/api/demo/reset", { method: "POST", body: "{}" })
  };

  const CATEGORIES = [
    "Electronics",
    "Bags & Bottles",
    "ID & Cards",
    "Books & Notes",
    "Keys & Wallets",
    "Accessories & Apparel",
    "Other"
  ];

  // Helper to build crisp offline SVG preview images as Data URLs
  function createSampleImage(title, bgColor, accentColor, emojiLabel) {
    const safeTitle = String(title).replace(/[<>&"']/g, "");
    const safeEmoji = String(emojiLabel).replace(/[<>&"']/g, "");
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${bgColor}" />
            <stop offset="100%" stop-color="${accentColor}" />
          </linearGradient>
        </defs>
        <rect width="480" height="320" rx="20" fill="url(#g)" />
        <circle cx="240" cy="135" r="64" fill="rgba(255,255,255,0.22)" />
        <text x="240" y="152" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="700" fill="#ffffff">${safeEmoji}</text>
        <rect x="44" y="226" width="392" height="54" rx="12" fill="rgba(255,255,255,0.9)" />
        <text x="240" y="259" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#0f172a">${safeTitle}</text>
      </svg>
    `.trim();
    return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
  }

  // Preset sample photos available inside Report forms for instant judge demos
  const SAMPLE_DEMO_PHOTOS = [
    {
      label: "Blue Hydro Flask Bottle",
      category: "Bags & Bottles",
      dataUrl: createSampleImage("Blue Water Bottle", "#1d4ed8", "#38bdf8", "BOTTLE"),
      colorName: "Blue",
      colorHex: "#2563eb"
    },
    {
      label: "Silver Laptop / Sleeve",
      category: "Electronics",
      dataUrl: createSampleImage("Silver Laptop", "#64748b", "#cbd5e1", "LAPTOP"),
      colorName: "Gray / Silver",
      colorHex: "#94a3b8"
    },
    {
      label: "Black Wireless Earbuds",
      category: "Electronics",
      dataUrl: createSampleImage("Black Earbuds Case", "#0f172a", "#334155", "AUDIO"),
      colorName: "Black / Dark",
      colorHex: "#1e293b"
    },
    {
      label: "Campus Keychain & Lanyard",
      category: "Keys & Wallets",
      dataUrl: createSampleImage("Sky Blue Keychain", "#0284c7", "#7dd3fc", "KEYS"),
      colorName: "Blue",
      colorHex: "#0284c7"
    }
  ];

  // Realistic initial campus dataset
  function createInitialState() {
    const today = new Date();
    function daysAgo(n) {
      const d = new Date(today);
      d.setDate(d.getDate() - n);
      return d.toISOString().slice(0, 10);
    }

    const lostItems = [
      {
        id: "L-101",
        type: "lost",
        name: "Blue Hydro Flask Water Bottle",
        description: "32oz matte sky blue insulated stainless bottle left near a study desk. Has a small dent near the base and black straw lid.",
        category: "Bags & Bottles",
        date: daysAgo(1),
        location: "Central Library - 2nd Floor",
        secretHint: "NASA space shuttle sticker on the side",
        image: createSampleImage("Blue Hydro Flask", "#1d4ed8", "#38bdf8", "FLASK"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#2563eb",
          resolution: "480x320",
          tags: ["Blue surface", "Cylindrical container", "Drinkware"],
          simulated: true
        },
        status: "open",
        matchedWith: null,
        createdAt: daysAgo(1)
      },
      {
        id: "L-102",
        type: "lost",
        name: "Silver MacBook Air Laptop Sleeve",
        description: "13-inch silver laptop in a light gray padded zip sleeve. Left after the afternoon algorithms lecture.",
        category: "Electronics",
        date: daysAgo(2),
        location: "Engineering Block A - Lab 204",
        secretHint: "Astronomy club sticker inside flap, wallpaper is mountain lake",
        image: createSampleImage("Silver Laptop Sleeve", "#64748b", "#cbd5e1", "TECH"),
        imageAnalysis: {
          colorName: "Gray / Silver",
          colorHex: "#94a3b8",
          resolution: "480x320",
          tags: ["Metallic gray", "Rectangular device", "Electronics"],
          simulated: true
        },
        status: "open",
        matchedWith: null,
        createdAt: daysAgo(2)
      },
      {
        id: "L-103",
        type: "lost",
        name: "Black Wireless Earbuds Charging Case",
        description: "Matte black earbuds case with USB-C port, dropped near the coffee counter during lunch rush.",
        category: "Electronics",
        date: daysAgo(1),
        location: "Student Cafeteria",
        secretHint: "Tiny red dot sticker on hinge, paired name Maya Buds",
        image: createSampleImage("Black Earbuds Case", "#0f172a", "#334155", "AUDIO"),
        imageAnalysis: {
          colorName: "Black / Dark",
          colorHex: "#1e293b",
          resolution: "480x320",
          tags: ["Dark matte finish", "Pocket audio case", "Electronics"],
          simulated: true
        },
        status: "open",
        matchedWith: null,
        createdAt: daysAgo(1)
      },
      {
        id: "L-104",
        type: "lost",
        name: "Engineering Calculus Textbook",
        description: "Hardcover blue and white Calculus 3 textbook with yellow sticky tabs inside chapter 4.",
        category: "Books & Notes",
        date: daysAgo(3),
        location: "Science Building - Lecture Hall 3",
        secretHint: "Handwritten formula sheet tucked inside page 112",
        image: createSampleImage("Calculus Textbook", "#2563eb", "#93c5fd", "BOOK"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#3b82f6",
          resolution: "480x320",
          tags: ["Blue cover", "Academic book", "Paper tabs"],
          simulated: true
        },
        status: "matched",
        matchedWith: "F-204",
        createdAt: daysAgo(3)
      }
    ];

    const foundItems = [
      {
        id: "F-201",
        type: "found",
        name: "Insulated Blue Metal Bottle",
        description: "Found a blue stainless steel insulated water bottle with a black cap under table 6 in the quiet zone.",
        category: "Bags & Bottles",
        date: daysAgo(1),
        location: "Central Library - 2nd Floor",
        privateDetail: "Has a white NASA rocket sticker and small dent at the bottom edge",
        image: createSampleImage("Found Blue Bottle", "#0284c7", "#7dd3fc", "FLASK"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#0284c7",
          resolution: "480x320",
          tags: ["Blue surface", "Insulated bottle", "Drinkware"],
          simulated: true
        },
        status: "open",
        matchedWith: null,
        createdAt: daysAgo(1)
      },
      {
        id: "F-202",
        type: "found",
        name: "Gray Padded Laptop Case with Silver Notebook",
        description: "Turned in at Engineering Block A front desk after lab session. Silver ultrabook inside gray zip sleeve.",
        category: "Electronics",
        date: daysAgo(2),
        location: "Engineering Block A - Lab 204",
        privateDetail: "Serial #C02XY918, astronomy club badge inside zip pocket",
        image: createSampleImage("Found Gray Sleeve", "#475569", "#94a3b8", "TECH"),
        imageAnalysis: {
          colorName: "Gray / Silver",
          colorHex: "#64748b",
          resolution: "480x320",
          tags: ["Gray fabric", "Laptop sleeve", "Electronics"],
          simulated: true
        },
        status: "open",
        matchedWith: null,
        createdAt: daysAgo(2)
      },
      {
        id: "F-203",
        type: "found",
        name: "Dark Black Earbud Case",
        description: "Small black wireless earbud charging case picked up beside the cafeteria seating area.",
        category: "Electronics",
        date: daysAgo(0),
        location: "Student Cafeteria",
        privateDetail: "Red dot sticker near charging hinge, serial #EB-4490",
        image: createSampleImage("Found Black Case", "#111827", "#475569", "AUDIO"),
        imageAnalysis: {
          colorName: "Black / Dark",
          colorHex: "#111827",
          resolution: "480x320",
          tags: ["Dark casing", "Compact audio", "Electronics"],
          simulated: true
        },
        status: "open",
        matchedWith: null,
        createdAt: daysAgo(0)
      },
      {
        id: "F-204",
        type: "found",
        name: "Calculus Hardcover Book with Sticky Notes",
        description: "Blue mathematics textbook left on row C of Lecture Hall 3 with yellow page markers.",
        category: "Books & Notes",
        date: daysAgo(3),
        location: "Science Building - Lecture Hall 3",
        privateDetail: "Formula sheet signed R. Patel at page 112",
        image: createSampleImage("Found Textbook", "#1d4ed8", "#60a5fa", "BOOK"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#1d4ed8",
          resolution: "480x320",
          tags: ["Blue cover", "Textbook", "Sticky tabs"],
          simulated: true
        },
        status: "matched",
        matchedWith: "L-104",
        createdAt: daysAgo(3)
      }
    ];

    const notifications = [
      {
        id: "N-301",
        kind: "match",
        title: "High-Confidence Match Found: Blue Hydro Flask",
        message: "Matching Agent found an 90%+ match between Lost #L-101 and Found #F-201 at Central Library - 2nd Floor.",
        lostId: "L-101",
        foundId: "F-201",
        read: false,
        createdAt: "10 mins ago"
      },
      {
        id: "N-302",
        kind: "match",
        title: "Possible Match: Silver MacBook Air Sleeve",
        message: "Matching Agent flagged Found #F-202 in Engineering Block A as a strong candidate for Lost #L-102.",
        lostId: "L-102",
        foundId: "F-202",
        read: false,
        createdAt: "35 mins ago"
      },
      {
        id: "N-303",
        kind: "verified",
        title: "Ownership Verified: Engineering Calculus Textbook",
        message: "Verification Agent confirmed ownership for Lost #L-104 & Found #F-204. Ready for pickup at Campus Desk.",
        lostId: "L-104",
        foundId: "F-204",
        read: true,
        createdAt: "Yesterday"
      }
    ];

    const verifiedHistory = [
      {
        id: "V-401",
        lostId: "L-104",
        foundId: "F-204",
        itemName: "Engineering Calculus Textbook",
        score: 88,
        verifiedAt: daysAgo(2)
      }
    ];

    return {
      demoMode: true,
      users: [{ ...DEFAULT_DEMO_USER }],
      currentUser: null,
      lostItems,
      foundItems,
      notifications,
      verifiedHistory,
      nextIdCounter: 500
    };
  }

  // Extra simulation items injected when clicking "+ Simulate Live Match"
  const SIMULATED_LIVE_SCENARIOS = [
    {
      lost: {
        name: "Sky Blue Dorm Keychain & Lanyard",
        description: "Light blue campus lanyard holding two silver dorm keys and a round brass locker tag.",
        category: "Keys & Wallets",
        location: "Main Auditorium",
        secretHint: "Brass tag stamped Room 314",
        image: createSampleImage("Sky Blue Keychain", "#0284c7", "#7dd3fc", "KEYS"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#0284c7",
          resolution: "480x320",
          tags: ["Blue fabric", "Metal keys", "Lanyard"],
          simulated: true
        }
      },
      found: {
        name: "Blue Campus Lanyard with Two Keys",
        description: "Found a sky blue lanyard with silver dorm keys near seat row F in the Main Auditorium.",
        category: "Keys & Wallets",
        location: "Main Auditorium",
        privateDetail: "Brass tag engraved with 314 and small star charm",
        image: createSampleImage("Found Keychain", "#0369a1", "#bae6fd", "KEYS"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#0369a1",
          resolution: "480x320",
          tags: ["Blue strap", "Silver keys", "Keychain"],
          simulated: true
        }
      }
    },
    {
      lost: {
        name: "Navy Campus Hoodie (Medium)",
        description: "Dark navy zip-up hoodie left on the bleachers after evening intramural basketball.",
        category: "Accessories & Apparel",
        location: "Sports Complex",
        secretHint: "Small silver pin on left sleeve cuff",
        image: createSampleImage("Navy Campus Hoodie", "#1e3a8a", "#3b82f6", "HOODIE"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#1e3a8a",
          resolution: "480x320",
          tags: ["Navy textile", "Apparel", "Zipper"],
          simulated: true
        }
      },
      found: {
        name: "Dark Blue Zip-Up Sweatshirt",
        description: "Found a medium dark blue zip sweatshirt on the Sports Complex bleachers.",
        category: "Accessories & Apparel",
        location: "Sports Complex",
        privateDetail: "Silver lightning bolt pin on left cuff, pocket contains bus receipt",
        image: createSampleImage("Found Blue Hoodie", "#1d4ed8", "#60a5fa", "HOODIE"),
        imageAnalysis: {
          colorName: "Blue",
          colorHex: "#1d4ed8",
          resolution: "480x320",
          tags: ["Blue garment", "Outerwear", "Sportswear"],
          simulated: true
        }
      }
    }
  ];

  function loadState() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEYS.STATE);
      if (!raw) {
        const fresh = createInitialState();
        saveState(fresh);
        return fresh;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.lostItems) || !Array.isArray(parsed.foundItems)) {
        const fresh = createInitialState();
        saveState(fresh);
        return fresh;
      }
      if (!Array.isArray(parsed.users) || parsed.users.length === 0) {
        parsed.users = [{ ...DEFAULT_DEMO_USER }];
      }
      if (typeof parsed.currentUser === "undefined") {
        parsed.currentUser = null;
      }
      return parsed;
    } catch (err) {
      return createInitialState();
    }
  }

  function saveState(state) {
    try {
      global.localStorage.setItem(STORAGE_KEYS.STATE, JSON.stringify(state));
    } catch (err) {
      // Ignore storage quota errors gracefully in private browsing
    }
  }

  function resetState(preserveAuth = true) {
    const prev = preserveAuth ? loadState() : null;
    const fresh = createInitialState();
    if (prev && Array.isArray(prev.users)) {
      fresh.users = prev.users;
      fresh.currentUser = prev.currentUser || null;
    }
    saveState(fresh);
    return fresh;
  }

  global.FindItData = {
    CATEGORIES,
    DEFAULT_DEMO_USER,
    SAMPLE_DEMO_PHOTOS,
    SIMULATED_LIVE_SCENARIOS,
    createSampleImage,
    loadState,
    saveState,
    resetState,
    api: FindItApi
  };
})(window);
