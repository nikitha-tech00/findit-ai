"""
FindIt AI – Lost & Found Detective
Python 3 Standard-Library Backend Server + SQLite Database

Features:
- Serves static frontend files (index.html, styles.css, js/*, uploads/*)
- Secure SQLite persistence (data/findit.db)
- PBKDF2-HMAC-SHA256 salted password hashing (zero plain-text passwords)
- HttpOnly session cookies for authentication
- Optional Twilio Verify REST API integration for real +91 SMS OTP (no fake OTPs)
- Lost/Found reports, uploaded image files, Claims, Safe Messages, and Notifications
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
UPLOADS_DIR = BASE_DIR / "uploads"
DB_PATH = DATA_DIR / "findit.db"
ENV_PATH = BASE_DIR / ".env"

DB_LOCK = threading.Lock()
PBKDF2_ITERATIONS = 200_000
SESSION_DAYS = 7

STOP_WORDS = {
    "the", "a", "an", "and", "or", "in", "on", "at", "near", "with", "of",
    "to", "for", "my", "is", "was", "left", "found", "lost", "item", "it",
    "this", "that", "from", "by", "has", "have", "during", "after", "before"
}

SYNONYMS = {
    "bottle": "bottle", "flask": "bottle", "hydro": "bottle", "tumbler": "bottle",
    "laptop": "laptop", "macbook": "laptop", "ultrabook": "laptop", "notebook": "laptop",
    "earbuds": "earbuds", "earbud": "earbuds", "airpods": "earbuds", "headphones": "earbuds",
    "textbook": "book", "book": "book", "hardcover": "book", "calculus": "math",
    "hoodie": "hoodie", "sweatshirt": "hoodie", "jacket": "hoodie",
    "keychain": "keys", "lanyard": "keys", "keys": "keys", "key": "keys",
    "black": "dark", "dark": "dark", "navy": "blue", "sky": "blue", "blue": "blue",
    "silver": "gray", "gray": "gray", "grey": "gray", "sleeve": "case", "case": "case"
}


def load_env_file() -> Dict[str, str]:
    env_vars: Dict[str, str] = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, val = stripped.split("=", 1)
            env_vars[key.strip()] = val.strip().strip('"').strip("'")
    return env_vars


FILE_ENV = load_env_file()


def get_config(name: str, default: str = "") -> str:
    return os.environ.get(name) or FILE_ENV.get(name) or default


def twilio_is_configured() -> bool:
    return bool(
        get_config("TWILIO_ACCOUNT_SID")
        and get_config("TWILIO_AUTH_TOKEN")
        and get_config("TWILIO_VERIFY_SERVICE_SID")
    )


def google_oauth_is_configured() -> bool:
    return bool(get_config("GOOGLE_CLIENT_ID") and get_config("GOOGLE_CLIENT_SECRET"))


def smtp_is_configured() -> bool:
    return bool(get_config("SMTP_HOST") and get_config("SMTP_USER") and get_config("SMTP_PASS"))


def validate_strong_password(password: str) -> Optional[str]:
    if len(password or "") < 8:
        return "Password must be at least 8 characters long."
    if not re.search(r"[A-Z]", password):
        return "Password must include at least one uppercase letter (A-Z)."
    if not re.search(r"[a-z]", password):
        return "Password must include at least one lowercase letter (a-z)."
    if not re.search(r"[0-9]", password):
        return "Password must include at least one number (0-9)."
    if not re.search(r"[^A-Za-z0-9\s]", password):
        return "Password must include at least one special symbol (@, #, $, %, &, etc.)."
    return None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def today_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_str, salt, expected_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            iterations,
        )
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def normalize_indian_phone(raw_phone: str) -> Optional[str]:
    digits = re.sub(r"\D", "", raw_phone or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits[0] in "6789":
        return f"+91{digits}"
    return None


def valid_email(email: str) -> bool:
    return bool(re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", (email or "").strip()))


def tokenize(text: str) -> List[str]:
    words = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower()).split()
    return [SYNONYMS.get(w, w) for w in words if len(w) > 1 and w not in STOP_WORDS]


def create_sample_svg_file(filename: str, title: str, bg: str, accent: str, label: str) -> str:
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    target = UPLOADS_DIR / filename
    safe_title = re.sub(r"[<>&\"']", "", title)
    safe_label = re.sub(r"[<>&\"']", "", label)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{bg}" />
      <stop offset="100%" stop-color="{accent}" />
    </linearGradient>
  </defs>
  <rect width="480" height="320" rx="20" fill="url(#g)" />
  <circle cx="240" cy="135" r="64" fill="rgba(255,255,255,0.22)" />
  <text x="240" y="152" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="700" fill="#ffffff">{safe_label}</text>
  <rect x="44" y="226" width="392" height="54" rx="12" fill="rgba(255,255,255,0.92)" />
  <text x="240" y="259" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#0f172a">{safe_title}</text>
</svg>"""
    target.write_text(svg, encoding="utf-8")
    return f"/uploads/{filename}"


def make_grid_signature(r: int, g: int, b: int) -> List[int]:
    # Deterministic 4x4 RGB vector (48 values) matching visual palette of sample images
    vec: List[int] = []
    for row in range(4):
        for col in range(4):
            shift = (row + col) * 6 - 15
            vec.extend([
                max(0, min(255, r + shift)),
                max(0, min(255, g + shift)),
                max(0, min(255, b + shift)),
            ])
    return vec


def get_db() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    with DB_LOCK:
        with get_db() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    phone TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    phone_verified INTEGER NOT NULL DEFAULT 0,
                    email_verified INTEGER NOT NULL DEFAULT 0,
                    google_email TEXT DEFAULT '',
                    google_sub TEXT DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS items (
                    id TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    reporter_name TEXT NOT NULL,
                    type TEXT NOT NULL CHECK(type IN ('lost', 'found')),
                    name TEXT NOT NULL,
                    category TEXT NOT NULL,
                    date TEXT NOT NULL,
                    time TEXT DEFAULT '',
                    location TEXT NOT NULL,
                    description TEXT NOT NULL,
                    private_detail TEXT DEFAULT '',
                    image_url TEXT DEFAULT '',
                    image_analysis_json TEXT DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'matched')),
                    matched_with TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS claims (
                    id TEXT PRIMARY KEY,
                    lost_id TEXT DEFAULT '',
                    found_id TEXT DEFAULT '',
                    target_item_id TEXT NOT NULL,
                    claimant_id INTEGER NOT NULL,
                    reporter_id INTEGER NOT NULL,
                    claimant_name TEXT NOT NULL,
                    verification_score INTEGER NOT NULL DEFAULT 0,
                    answers_json TEXT DEFAULT '{}',
                    proof_note TEXT DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
                    created_at TEXT NOT NULL,
                    reviewed_at TEXT DEFAULT '',
                    FOREIGN KEY(claimant_id) REFERENCES users(id) ON DELETE CASCADE,
                    FOREIGN KEY(reporter_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS claim_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    claim_id TEXT NOT NULL,
                    sender_id INTEGER NOT NULL,
                    sender_name TEXT NOT NULL,
                    message TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(claim_id) REFERENCES claims(id) ON DELETE CASCADE,
                    FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS notifications (
                    id TEXT PRIMARY KEY,
                    user_id INTEGER,
                    kind TEXT NOT NULL,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    lost_id TEXT DEFAULT '',
                    found_id TEXT DEFAULT '',
                    claim_id TEXT DEFAULT '',
                    is_read INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS verified_history (
                    id TEXT PRIMARY KEY,
                    lost_id TEXT NOT NULL,
                    found_id TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    score INTEGER NOT NULL,
                    verified_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                """
            )
            existing_cols = {
                r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()
            }
            if "email_verified" not in existing_cols:
                conn.execute("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0")
            if "google_email" not in existing_cols:
                conn.execute("ALTER TABLE users ADD COLUMN google_email TEXT DEFAULT ''")
            if "google_sub" not in existing_cols:
                conn.execute("ALTER TABLE users ADD COLUMN google_sub TEXT DEFAULT ''")

            user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            if user_count == 0:
                seed_demo_data(conn)


def next_counter(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT value FROM meta WHERE key='counter'").fetchone()
    val = int(row["value"]) if row else 500
    val += 1
    conn.execute(
        "INSERT INTO meta(key, value) VALUES('counter', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (str(val),),
    )
    return val


def seed_demo_data(conn: sqlite3.Connection, preserve_users: bool = False) -> None:
    now = utc_now_iso()
    if not preserve_users:
        conn.execute("DELETE FROM sessions")
        conn.execute("DELETE FROM users")
        conn.execute(
            """
            INSERT INTO users (name, email, phone, password_hash, phone_verified, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            ("Alex Student", "alex.student@campus.edu", "+919876543210", hash_password("Campus@123"), 0, now),
        )
        conn.execute(
            """
            INSERT INTO users (name, email, phone, password_hash, phone_verified, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            ("Priya Sharma", "priya.finder@campus.edu", "+919811223344", hash_password("Campus@123"), 0, now),
        )

    alex_row = conn.execute("SELECT id, name FROM users ORDER BY id ASC LIMIT 1").fetchone()
    priya_row = conn.execute("SELECT id, name FROM users ORDER BY id DESC LIMIT 1").fetchone()
    alex_id = alex_row["id"]
    priya_id = priya_row["id"] if priya_row else alex_id
    alex_name = alex_row["name"]
    priya_name = priya_row["name"] if priya_row else alex_name

    conn.execute("DELETE FROM claim_messages")
    conn.execute("DELETE FROM claims")
    conn.execute("DELETE FROM notifications")
    conn.execute("DELETE FROM verified_history")
    conn.execute("DELETE FROM items")
    conn.execute(
        "INSERT INTO meta(key, value) VALUES('counter', '500') ON CONFLICT(key) DO UPDATE SET value='500'"
    )

    def days_ago(n: int) -> str:
        return (datetime.now() - timedelta(days=n)).strftime("%Y-%m-%d")

    img_l101 = create_sample_svg_file("sample_l101.svg", "Blue Hydro Flask", "#1d4ed8", "#38bdf8", "FLASK")
    img_l102 = create_sample_svg_file("sample_l102.svg", "Silver Laptop Sleeve", "#64748b", "#cbd5e1", "TECH")
    img_l103 = create_sample_svg_file("sample_l103.svg", "Black Earbuds Case", "#0f172a", "#334155", "AUDIO")
    img_l104 = create_sample_svg_file("sample_l104.svg", "Calculus Textbook", "#2563eb", "#93c5fd", "BOOK")

    img_f201 = create_sample_svg_file("sample_f201.svg", "Found Blue Bottle", "#0284c7", "#7dd3fc", "FLASK")
    img_f202 = create_sample_svg_file("sample_f202.svg", "Found Gray Sleeve", "#475569", "#94a3b8", "TECH")
    img_f203 = create_sample_svg_file("sample_f203.svg", "Found Black Case", "#111827", "#475569", "AUDIO")
    img_f204 = create_sample_svg_file("sample_f204.svg", "Found Textbook", "#1d4ed8", "#60a5fa", "BOOK")

    sample_items = [
        (
            "L-101", alex_id, alex_name, "lost",
            "Blue Hydro Flask Water Bottle", "Bags & Bottles", days_ago(1), "14:30",
            "Central Library - 2nd Floor",
            "32oz matte sky blue insulated stainless bottle left near a study desk. Small dent near base and black straw lid.",
            "NASA space shuttle sticker on the side",
            img_l101,
            json.dumps({
                "colorName": "Blue", "colorHex": "#2563eb", "resolution": "480x320",
                "tags": ["Blue surface", "Cylindrical container", "Drinkware"],
                "gridSignature": make_grid_signature(35, 118, 226), "simulated": True
            }),
            "open", "", days_ago(1)
        ),
        (
            "L-102", alex_id, alex_name, "lost",
            "Silver MacBook Air Laptop Sleeve", "Electronics", days_ago(2), "16:15",
            "Engineering Block A - Lab 204",
            "13-inch silver laptop in a light gray padded zip sleeve. Left after the afternoon algorithms lecture.",
            "Astronomy club sticker inside flap, mountain lake wallpaper",
            img_l102,
            json.dumps({
                "colorName": "Gray / Silver", "colorHex": "#94a3b8", "resolution": "480x320",
                "tags": ["Metallic gray", "Rectangular device", "Electronics"],
                "gridSignature": make_grid_signature(150, 163, 184), "simulated": True
            }),
            "open", "", days_ago(2)
        ),
        (
            "L-103", priya_id, priya_name, "lost",
            "Black Wireless Earbuds Charging Case", "Electronics", days_ago(1), "13:05",
            "Student Cafeteria",
            "Matte black earbuds case with USB-C port, dropped near the coffee counter during lunch rush.",
            "Tiny red dot sticker on hinge",
            img_l103,
            json.dumps({
                "colorName": "Black / Dark", "colorHex": "#1e293b", "resolution": "480x320",
                "tags": ["Dark matte finish", "Pocket audio case", "Electronics"],
                "gridSignature": make_grid_signature(30, 41, 59), "simulated": True
            }),
            "open", "", days_ago(1)
        ),
        (
            "L-104", alex_id, alex_name, "lost",
            "Engineering Calculus Textbook", "Books & Notes", days_ago(3), "11:00",
            "Science Building - Lecture Hall 3",
            "Hardcover blue and white Calculus 3 textbook with yellow sticky tabs inside chapter 4.",
            "Handwritten formula sheet tucked inside page 112",
            img_l104,
            json.dumps({
                "colorName": "Blue", "colorHex": "#3b82f6", "resolution": "480x320",
                "tags": ["Blue cover", "Academic book", "Paper tabs"],
                "gridSignature": make_grid_signature(59, 130, 246), "simulated": True
            }),
            "matched", "F-204", days_ago(3)
        ),
        (
            "F-201", priya_id, priya_name, "found",
            "Insulated Blue Metal Bottle", "Bags & Bottles", days_ago(1), "15:40",
            "Central Library - 2nd Floor",
            "Found a blue stainless steel insulated water bottle with a black cap under table 6 in the quiet zone.",
            "Has a white NASA rocket sticker and small dent at the bottom edge",
            img_f201,
            json.dumps({
                "colorName": "Blue", "colorHex": "#0284c7", "resolution": "480x320",
                "tags": ["Blue surface", "Insulated bottle", "Drinkware"],
                "gridSignature": make_grid_signature(32, 132, 199), "simulated": True
            }),
            "open", "", days_ago(1)
        ),
        (
            "F-202", priya_id, priya_name, "found",
            "Gray Padded Laptop Case with Silver Notebook", "Electronics", days_ago(2), "17:20",
            "Engineering Block A - Lab 204",
            "Turned in at Engineering Block A front desk after lab session. Silver ultrabook inside gray zip sleeve.",
            "Serial #C02XY918, astronomy club badge inside zip pocket",
            img_f202,
            json.dumps({
                "colorName": "Gray / Silver", "colorHex": "#64748b", "resolution": "480x320",
                "tags": ["Gray fabric", "Laptop sleeve", "Electronics"],
                "gridSignature": make_grid_signature(110, 125, 145), "simulated": True
            }),
            "open", "", days_ago(2)
        ),
        (
            "F-203", alex_id, alex_name, "found",
            "Dark Black Earbud Case", "Electronics", days_ago(0), "13:45",
            "Student Cafeteria",
            "Small black wireless earbud charging case picked up beside the cafeteria seating area.",
            "Red dot sticker near charging hinge, serial #EB-4490",
            img_f203,
            json.dumps({
                "colorName": "Black / Dark", "colorHex": "#111827", "resolution": "480x320",
                "tags": ["Dark casing", "Compact audio", "Electronics"],
                "gridSignature": make_grid_signature(25, 34, 48), "simulated": True
            }),
            "open", "", days_ago(0)
        ),
        (
            "F-204", priya_id, priya_name, "found",
            "Calculus Hardcover Book with Sticky Notes", "Books & Notes", days_ago(3), "12:10",
            "Science Building - Lecture Hall 3",
            "Blue mathematics textbook left on row C of Lecture Hall 3 with yellow page markers.",
            "Formula sheet signed R. Patel at page 112",
            img_f204,
            json.dumps({
                "colorName": "Blue", "colorHex": "#1d4ed8", "resolution": "480x320",
                "tags": ["Blue cover", "Textbook", "Sticky tabs"],
                "gridSignature": make_grid_signature(45, 105, 225), "simulated": True
            }),
            "matched", "L-104", days_ago(3)
        ),
    ]

    conn.executemany(
        """
        INSERT INTO items (
            id, user_id, reporter_name, type, name, category, date, time,
            location, description, private_detail, image_url, image_analysis_json,
            status, matched_with, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        sample_items,
    )

    conn.execute(
        """
        INSERT INTO verified_history (id, lost_id, found_id, item_name, score, verified_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        ("V-401", "L-104", "F-204", "Engineering Calculus Textbook", 88, days_ago(2)),
    )

    sample_notifs = [
        (
            "N-301", None, "match",
            "High-Confidence AI Match: Blue Hydro Flask",
            "AI Image & Text Matcher detected a strong match between Lost #L-101 and Found #F-201 at Central Library - 2nd Floor.",
            "L-101", "F-201", "", 0, "10 mins ago"
        ),
        (
            "N-302", None, "match",
            "Possible Match: Silver MacBook Air Sleeve",
            "AI Matcher flagged Found #F-202 in Engineering Block A as a strong candidate for Lost #L-102.",
            "L-102", "F-202", "", 0, "35 mins ago"
        ),
        (
            "N-303", None, "verified",
            "Claim Approved: Engineering Calculus Textbook",
            "Ownership verified for Lost #L-104 & Found #F-204. Ready for pickup at Campus Security Desk.",
            "L-104", "F-204", "", 1, "Yesterday"
        ),
    ]
    conn.executemany(
        """
        INSERT INTO notifications (id, user_id, kind, title, message, lost_id, found_id, claim_id, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        sample_notifs,
    )


def save_uploaded_image(data_url: str, item_id: str) -> str:
    if not data_url:
        return ""
    if data_url.startswith("/uploads/"):
        return data_url

    match = re.match(r"^data:image/(png|jpeg|jpg|webp|svg\+xml);base64,(.+)$", data_url, re.DOTALL)
    if not match:
        # Handle UTF-8 encoded SVG data URLs
        svg_match = re.match(r"^data:image/svg\+xml;charset=UTF-8,(.+)$", data_url, re.DOTALL)
        if svg_match:
            UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
            filename = f"{item_id}_{secrets.token_hex(4)}.svg"
            (UPLOADS_DIR / filename).write_text(urllib.parse.unquote(svg_match.group(1)), encoding="utf-8")
            return f"/uploads/{filename}"
        return ""

    ext = match.group(1).replace("jpeg", "jpg").replace("svg+xml", "svg")
    raw_b64 = match.group(2)
    try:
        binary = base64.b64decode(raw_b64, validate=True)
    except Exception:
        return ""

    if len(binary) > 5 * 1024 * 1024:
        raise ValueError("Uploaded image exceeds 5 MB limit.")

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{item_id}_{secrets.token_hex(4)}.{ext}"
    (UPLOADS_DIR / filename).write_bytes(binary)
    return f"/uploads/{filename}"


def serialize_item(row: sqlite3.Row, current_user_id: Optional[int]) -> Dict[str, Any]:
    is_owner = current_user_id is not None and row["user_id"] == current_user_id
    analysis = None
    if row["image_analysis_json"]:
        try:
            analysis = json.loads(row["image_analysis_json"])
        except Exception:
            analysis = None

    return {
        "id": row["id"],
        "userId": row["user_id"],
        "reporterName": row["reporter_name"],
        "isOwner": is_owner,
        "type": row["type"],
        "name": row["name"],
        "category": row["category"],
        "date": row["date"],
        "time": row["time"] or "",
        "location": row["location"],
        "description": row["description"],
        "hasPrivateDetail": bool(row["private_detail"]),
        "privateDetail": row["private_detail"] if is_owner else "",
        "image": row["image_url"] or "",
        "imageAnalysis": analysis,
        "status": row["status"],
        "matchedWith": row["matched_with"] or None,
        "createdAt": row["created_at"],
    }


def evaluate_claim_score(
    lost_row: Optional[sqlite3.Row],
    found_row: Optional[sqlite3.Row],
    target_row: sqlite3.Row,
    answers: Dict[str, str],
    proof_note: str,
) -> int:
    score = 0
    expected_zone = (target_row["location"] or "").split("-")[0].strip().lower()
    if answers.get("q_zone", "").strip().lower() == expected_zone and expected_zone:
        score += 35

    expected_color = "blue"
    if target_row["image_analysis_json"]:
        try:
            expected_color = (json.loads(target_row["image_analysis_json"]).get("colorName") or "").lower()
        except Exception:
            pass
    if answers.get("q_color", "").strip().lower() == expected_color and expected_color:
        score += 25

    pool_parts = [target_row["private_detail"] or "", target_row["description"] or ""]
    if lost_row:
        pool_parts.extend([lost_row["private_detail"] or "", lost_row["description"] or ""])
    if found_row:
        pool_parts.extend([found_row["private_detail"] or "", found_row["description"] or ""])

    ref_tokens = set(tokenize(" ".join(pool_parts)))
    claim_tokens = tokenize(f"{answers.get('q_detail', '')} {proof_note}")
    matches = sum(1 for t in set(claim_tokens) if t in ref_tokens)
    if matches >= 2:
        score += 40
    elif matches == 1:
        score += 25

    return min(100, score)


def send_twilio_verify_request(endpoint: str, payload: Dict[str, str]) -> Tuple[int, Dict[str, Any]]:
    sid = get_config("TWILIO_ACCOUNT_SID")
    token = get_config("TWILIO_AUTH_TOKEN")
    service_sid = get_config("TWILIO_VERIFY_SERVICE_SID")
    url = f"https://verify.twilio.com/v2/Services/{service_sid}/{endpoint}"

    data = urllib.parse.urlencode(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    auth_str = base64.b64encode(f"{sid}:{token}".encode("utf-8")).decode("ascii")
    req.add_header("Authorization", f"Basic {auth_str}")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")

    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return resp.status, body
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="ignore")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"message": raw or str(err)}
        return err.code, parsed
    except Exception as exc:
        return 502, {"message": f"Twilio request failed: {exc}"}


class FindItHandler(BaseHTTPRequestHandler):
    server_version = "FindItAI/2.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep terminal clean and avoid logging sensitive tokens
        pass

    def read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        if length > 8 * 1024 * 1024:
            raise ValueError("Request payload too large.")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def send_json(
        self,
        status: int,
        payload: Dict[str, Any],
        extra_headers: Optional[List[Tuple[str, str]]] = None,
    ) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def get_session_user(self, conn: sqlite3.Connection) -> Optional[sqlite3.Row]:
        cookie_header = self.headers.get("Cookie", "")
        if not cookie_header:
            return None
        c = cookies.SimpleCookie()
        c.load(cookie_header)
        morsel = c.get("findit_session")
        if not morsel or not morsel.value:
            return None

        row = conn.execute(
            """
            SELECT u.id, u.name, u.email, u.phone, u.phone_verified, u.email_verified, u.google_email, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (morsel.value,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] < utc_now_iso():
            conn.execute("DELETE FROM sessions WHERE token = ?", (morsel.value,))
            return None
        return row

    def create_session_cookie(self, conn: sqlite3.Connection, user_id: int) -> Tuple[str, str]:
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat()
        conn.execute(
            "INSERT INTO sessions(token, user_id, expires_at, created_at) VALUES(?, ?, ?, ?)",
            (token, user_id, expires, utc_now_iso()),
        )
        return (
            "Set-Cookie",
            f"findit_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_DAYS * 86400}",
        )

    def clear_session_cookie(self, conn: sqlite3.Connection) -> Tuple[str, str]:
        cookie_header = self.headers.get("Cookie", "")
        if cookie_header:
            c = cookies.SimpleCookie()
            c.load(cookie_header)
            morsel = c.get("findit_session")
            if morsel and morsel.value:
                conn.execute("DELETE FROM sessions WHERE token = ?", (morsel.value,))
        return ("Set-Cookie", "findit_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")

    def user_payload(self, row: sqlite3.Row) -> Dict[str, Any]:
        google_email = row["google_email"] if "google_email" in row.keys() else ""
        email_verified = bool(row["email_verified"]) if "email_verified" in row.keys() else False
        return {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
            "phone": row["phone"],
            "phoneVerified": bool(row["phone_verified"]),
            "emailVerified": email_verified,
            "googleEmail": google_email or "",
            "googleConnected": bool(google_email),
        }

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path.startswith("/api/"):
            self.handle_api_get(path)
            return

        self.serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self.send_json(404, {"error": "Endpoint not found"})
            return
        self.handle_api_post(parsed.path)

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/items/"):
            item_id = parsed.path.split("/api/items/", 1)[1].strip()
            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    if not user:
                        self.send_json(401, {"error": "Please log in first."})
                        return
                    row = conn.execute("SELECT id, user_id FROM items WHERE id = ?", (item_id,)).fetchone()
                    if not row:
                        self.send_json(404, {"error": "Item not found."})
                        return
                    if row["user_id"] != user["id"]:
                        self.send_json(403, {"error": "Only the original reporter can remove this report."})
                        return
                    conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
            self.send_json(200, {"ok": True, "deletedId": item_id})
            return
        self.send_json(404, {"error": "Endpoint not found"})

    def handle_api_get(self, path: str) -> None:
        with get_db() as conn:
            user = self.get_session_user(conn)

            if path == "/api/health":
                self.send_json(200, {
                    "ok": True,
                    "twilioConfigured": twilio_is_configured(),
                    "googleConfigured": google_oauth_is_configured(),
                    "smtpConfigured": smtp_is_configured(),
                })
                return

            if path == "/api/auth/me":
                self.send_json(200, {
                    "user": self.user_payload(user) if user else None,
                    "twilioConfigured": twilio_is_configured(),
                    "googleConfigured": google_oauth_is_configured(),
                    "smtpConfigured": smtp_is_configured(),
                })
                return

            if path == "/api/state":
                if not user:
                    self.send_json(200, {
                        "user": None,
                        "twilioConfigured": twilio_is_configured(),
                        "googleConfigured": google_oauth_is_configured(),
                        "smtpConfigured": smtp_is_configured(),
                        "lostItems": [],
                        "foundItems": [],
                        "notifications": [],
                        "claims": [],
                        "verifiedHistory": [],
                    })
                    return

                items_rows = conn.execute("SELECT * FROM items ORDER BY rowid DESC").fetchall()
                uid = user["id"]
                items = [serialize_item(r, uid) for r in items_rows]
                lost_items = [i for i in items if i["type"] == "lost"]
                found_items = [i for i in items if i["type"] == "found"]

                notifs_rows = conn.execute(
                    """
                    SELECT * FROM notifications
                    WHERE user_id IS NULL OR user_id = ?
                    ORDER BY rowid DESC
                    """,
                    (uid or -1,),
                ).fetchall()
                notifications = [
                    {
                        "id": r["id"],
                        "kind": r["kind"],
                        "title": r["title"],
                        "message": r["message"],
                        "lostId": r["lost_id"] or "",
                        "foundId": r["found_id"] or "",
                        "claimId": r["claim_id"] or "",
                        "read": bool(r["is_read"]),
                        "createdAt": r["created_at"],
                    }
                    for r in notifs_rows
                ]

                claims: List[Dict[str, Any]] = []
                if user:
                    claim_rows = conn.execute(
                        """
                        SELECT c.*, i.name AS target_name, i.type AS target_type, i.location AS target_location
                        FROM claims c
                        JOIN items i ON i.id = c.target_item_id
                        WHERE c.claimant_id = ? OR c.reporter_id = ?
                        ORDER BY c.rowid DESC
                        """,
                        (user["id"], user["id"]),
                    ).fetchall()
                    for c in claim_rows:
                        msg_rows = conn.execute(
                            "SELECT * FROM claim_messages WHERE claim_id = ? ORDER BY id ASC",
                            (c["id"],),
                        ).fetchall()
                        claims.append({
                            "id": c["id"],
                            "lostId": c["lost_id"] or "",
                            "foundId": c["found_id"] or "",
                            "targetItemId": c["target_item_id"],
                            "targetItemName": c["target_name"],
                            "targetItemType": c["target_type"],
                            "targetLocation": c["target_location"],
                            "claimantId": c["claimant_id"],
                            "reporterId": c["reporter_id"],
                            "claimantName": c["claimant_name"],
                            "isClaimant": c["claimant_id"] == user["id"],
                            "isReporter": c["reporter_id"] == user["id"],
                            "verificationScore": c["verification_score"],
                            "proofNote": c["proof_note"],
                            "status": c["status"],
                            "createdAt": c["created_at"],
                            "reviewedAt": c["reviewed_at"] or "",
                            "messages": [
                                {
                                    "id": m["id"],
                                    "senderName": m["sender_name"],
                                    "isSelf": m["sender_id"] == user["id"],
                                    "message": m["message"],
                                    "createdAt": m["created_at"],
                                }
                                for m in msg_rows
                            ],
                        })

                hist_rows = conn.execute("SELECT * FROM verified_history ORDER BY rowid DESC").fetchall()
                verified_history = [
                    {
                        "id": h["id"],
                        "lostId": h["lost_id"],
                        "foundId": h["found_id"],
                        "itemName": h["item_name"],
                        "score": h["score"],
                        "verifiedAt": h["verified_at"],
                    }
                    for h in hist_rows
                ]

                self.send_json(200, {
                    "user": self.user_payload(user) if user else None,
                    "twilioConfigured": twilio_is_configured(),
                    "googleConfigured": google_oauth_is_configured(),
                    "smtpConfigured": smtp_is_configured(),
                    "lostItems": lost_items,
                    "foundItems": found_items,
                    "notifications": notifications,
                    "claims": claims,
                    "verifiedHistory": verified_history,
                })
                return

        self.send_json(404, {"error": "Endpoint not found"})

    def handle_api_post(self, path: str) -> None:
        try:
            body = self.read_json_body()
        except Exception as exc:
            self.send_json(400, {"error": f"Invalid JSON payload: {exc}"})
            return

        # -------- Register --------
        if path == "/api/auth/register":
            name = (body.get("name") or "").strip()
            email = (body.get("email") or "").strip().lower()
            phone = normalize_indian_phone(body.get("phone") or "")
            password = body.get("password") or ""
            confirm = body.get("confirmPassword") or ""

            if len(name) < 2:
                self.send_json(400, {"error": "Please enter your full name (at least 2 characters)."})
                return
            if not valid_email(email):
                self.send_json(400, {"error": "Please enter a valid email address."})
                return
            if not phone:
                self.send_json(400, {"error": "Please enter a valid 10-digit Indian mobile number (+91, starting with 6–9)."})
                return
            pw_err = validate_strong_password(password)
            if pw_err:
                self.send_json(400, {"error": pw_err})
                return
            if password != confirm:
                self.send_json(400, {"error": "Password and Confirm Password do not match."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    existing = conn.execute(
                        "SELECT id FROM users WHERE email = ? OR phone = ?",
                        (email, phone),
                    ).fetchone()
                    if existing:
                        self.send_json(409, {"error": "An account with this email or mobile number already exists."})
                        return

                    cur = conn.execute(
                        """
                        INSERT INTO users (name, email, phone, password_hash, phone_verified, created_at)
                        VALUES (?, ?, ?, ?, 0, ?)
                        """,
                        (name, email, phone, hash_password(password), utc_now_iso()),
                    )
                    user_id = cur.lastrowid
                    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
                    cookie_hdr = self.create_session_cookie(conn, user_id)

            self.send_json(
                201,
                {"ok": True, "user": self.user_payload(user_row)},
                extra_headers=[cookie_hdr],
            )
            return

        # -------- Login (Email or +91 Phone + Password) --------
        if path == "/api/auth/login":
            mode = (body.get("mode") or "email").strip().lower()
            password = body.get("password") or ""
            if not password:
                self.send_json(400, {"error": "Please enter your password."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    if mode == "phone":
                        phone = normalize_indian_phone(body.get("phone") or "")
                        if not phone:
                            self.send_json(400, {"error": "Please enter a valid 10-digit Indian mobile number (+91)."})
                            return
                        user_row = conn.execute("SELECT * FROM users WHERE phone = ?", (phone,)).fetchone()
                    else:
                        email = (body.get("email") or "").strip().lower()
                        if not valid_email(email):
                            self.send_json(400, {"error": "Please enter a valid email address."})
                            return
                        user_row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()

                    if not user_row or not verify_password(password, user_row["password_hash"]):
                        self.send_json(401, {"error": "Invalid credentials. Please check your email/phone and password."})
                        return

                    cookie_hdr = self.create_session_cookie(conn, user_row["id"])

            self.send_json(
                200,
                {"ok": True, "user": self.user_payload(user_row)},
                extra_headers=[cookie_hdr],
            )
            return

        # -------- Logout --------
        if path == "/api/auth/logout":
            with DB_LOCK:
                with get_db() as conn:
                    cookie_hdr = self.clear_session_cookie(conn)
            self.send_json(200, {"ok": True}, extra_headers=[cookie_hdr])
            return

        # -------- Change Password (Authenticated) --------
        if path == "/api/auth/change-password":
            current_pw = body.get("currentPassword") or ""
            new_pw = body.get("newPassword") or ""
            pw_err = validate_strong_password(new_pw)
            if pw_err:
                self.send_json(400, {"error": pw_err})
                return

            with DB_LOCK:
                with get_db() as conn:
                    session_user = self.get_session_user(conn)
                    if not session_user:
                        self.send_json(401, {"error": "Please log in first."})
                        return
                    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (session_user["id"],)).fetchone()
                    if not user_row or not verify_password(current_pw, user_row["password_hash"]):
                        self.send_json(401, {"error": "Current password is incorrect."})
                        return
                    conn.execute(
                        "UPDATE users SET password_hash = ? WHERE id = ?",
                        (hash_password(new_pw), user_row["id"]),
                    )
            self.send_json(200, {"ok": True, "message": "Password updated securely."})
            return

        # -------- Google OAuth Status / Disconnect --------
        if path == "/api/auth/google/start":
            if not google_oauth_is_configured():
                self.send_json(501, {
                    "error": "Continue with Google requires official Google OAuth credentials (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET) in .env. Google passwords are never collected by this app.",
                    "requiresExternalConfig": True,
                })
                return
            client_id = get_config("GOOGLE_CLIENT_ID")
            port = get_config("PORT", "8765")
            redirect_uri = f"http://localhost:{port}/api/auth/google/callback"
            auth_url = (
                "https://accounts.google.com/o/oauth2/v2/auth?"
                + urllib.parse.urlencode({
                    "client_id": client_id,
                    "redirect_uri": redirect_uri,
                    "response_type": "code",
                    "scope": "openid email profile",
                    "prompt": "select_account",
                })
            )
            self.send_json(200, {"ok": True, "authUrl": auth_url})
            return

        if path == "/api/auth/google/disconnect":
            with DB_LOCK:
                with get_db() as conn:
                    session_user = self.get_session_user(conn)
                    if not session_user:
                        self.send_json(401, {"error": "Please log in first."})
                        return
                    conn.execute(
                        "UPDATE users SET google_email = '', google_sub = '' WHERE id = ?",
                        (session_user["id"],),
                    )
            self.send_json(200, {"ok": True})
            return

        # -------- Real Twilio Verify OTP Send / Check --------
        if path == "/api/auth/otp/send":
            phone = normalize_indian_phone(body.get("phone") or "")
            if not phone:
                self.send_json(400, {"error": "Please enter a valid 10-digit Indian mobile number (+91)."})
                return
            if not twilio_is_configured():
                self.send_json(501, {
                    "error": "Phone SMS OTP is disabled until Twilio Verify API keys (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID) are configured in .env. Please use Email or +91 Phone + Password login.",
                    "requiresExternalConfig": True,
                })
                return
            status_code, resp_body = send_twilio_verify_request(
                "Verifications", {"To": phone, "Channel": "sms"}
            )
            if 200 <= status_code < 300:
                self.send_json(200, {"ok": True, "status": resp_body.get("status", "pending")})
            else:
                self.send_json(status_code, {"error": resp_body.get("message", "Unable to send OTP.")})
            return

        if path == "/api/auth/otp/verify":
            phone = normalize_indian_phone(body.get("phone") or "")
            code = (body.get("code") or "").strip()
            if not phone or not re.match(r"^\d{4,8}$", code):
                self.send_json(400, {"error": "Enter a valid +91 phone number and numeric OTP code."})
                return
            if not twilio_is_configured():
                self.send_json(501, {
                    "error": "Phone SMS OTP verification requires Twilio Verify API credentials in .env.",
                    "requiresExternalConfig": True,
                })
                return
            status_code, resp_body = send_twilio_verify_request(
                "VerificationCheck", {"To": phone, "Code": code}
            )
            if not (200 <= status_code < 300) or resp_body.get("status") != "approved":
                self.send_json(401, {"error": "Invalid or expired OTP code."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    user_row = conn.execute("SELECT * FROM users WHERE phone = ?", (phone,)).fetchone()
                    if not user_row:
                        self.send_json(404, {"error": "No registered account found for this phone number. Please Sign Up first."})
                        return
                    conn.execute("UPDATE users SET phone_verified = 1 WHERE id = ?", (user_row["id"],))
                    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_row["id"],)).fetchone()
                    cookie_hdr = self.create_session_cookie(conn, user_row["id"])
            self.send_json(200, {"ok": True, "user": self.user_payload(user_row)}, extra_headers=[cookie_hdr])
            return

        if path == "/api/auth/forgot-password":
            phone = normalize_indian_phone(body.get("phone") or "")
            code = (body.get("code") or "").strip()
            new_pw = body.get("newPassword") or ""
            if not twilio_is_configured() and not smtp_is_configured():
                self.send_json(501, {
                    "error": "Password reset verification requires external SMTP or Twilio Verify credentials in .env (fake password resets are disabled). If you are signed in, update your password in My Profile -> Account & Privacy Settings.",
                    "requiresExternalConfig": True,
                })
                return
            pw_err = validate_strong_password(new_pw)
            if not phone or not re.match(r"^\d{4,8}$", code):
                self.send_json(400, {"error": "Provide a valid +91 phone and OTP code."})
                return
            if pw_err:
                self.send_json(400, {"error": pw_err})
                return
            status_code, resp_body = send_twilio_verify_request(
                "VerificationCheck", {"To": phone, "Code": code}
            )
            if not (200 <= status_code < 300) or resp_body.get("status") != "approved":
                self.send_json(401, {"error": "Invalid or expired OTP code."})
                return
            with DB_LOCK:
                with get_db() as conn:
                    user_row = conn.execute("SELECT id FROM users WHERE phone = ?", (phone,)).fetchone()
                    if not user_row:
                        self.send_json(404, {"error": "No account found for this phone number."})
                        return
                    conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(new_pw), user_row["id"]))
            self.send_json(200, {"ok": True, "message": "Password reset verified and updated."})
            return

        # -------- Create Lost / Found Item --------
        if path == "/api/items":
            item_type = (body.get("type") or "").strip().lower()
            name = (body.get("name") or "").strip()
            category = (body.get("category") or "").strip()
            date = (body.get("date") or "").strip()
            time_val = (body.get("time") or "").strip()
            location = (body.get("location") or "").strip()
            description = (body.get("description") or "").strip()
            private_detail = (body.get("privateDetail") or "").strip()
            image_data = body.get("image") or ""
            image_analysis = body.get("imageAnalysis")

            if item_type not in ("lost", "found"):
                self.send_json(400, {"error": "Invalid report type."})
                return
            if not name or not category or not date or not location or not description:
                self.send_json(400, {"error": "Please fill in all required item details."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    if not user:
                        self.send_json(401, {"error": "Please log in to submit a report."})
                        return

                    num = next_counter(conn)
                    item_id = f"{'L' if item_type == 'lost' else 'F'}-{num}"
                    try:
                        image_url = save_uploaded_image(image_data, item_id)
                    except ValueError as err:
                        self.send_json(400, {"error": str(err)})
                        return

                    analysis_json = json.dumps(image_analysis) if image_analysis else ""
                    conn.execute(
                        """
                        INSERT INTO items (
                            id, user_id, reporter_name, type, name, category, date, time,
                            location, description, private_detail, image_url, image_analysis_json,
                            status, matched_with, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?)
                        """,
                        (
                            item_id, user["id"], user["name"], item_type, name, category,
                            date, time_val, location, description, private_detail,
                            image_url, analysis_json, today_iso(),
                        ),
                    )

                    # Check opposite open items for potential matches to generate server notifications
                    opposite_type = "found" if item_type == "lost" else "lost"
                    candidates = conn.execute(
                        "SELECT * FROM items WHERE type = ? AND status = 'open'",
                        (opposite_type,),
                    ).fetchall()
                    new_tokens = set(tokenize(f"{name} {description}"))
                    for cand in candidates:
                        cand_tokens = set(tokenize(f"{cand['name']} {cand['description']}"))
                        shared = len(new_tokens & cand_tokens)
                        if cand["category"] == category and (shared >= 2 or cand["location"].split("-")[0].strip().lower() == location.split("-")[0].strip().lower()):
                            notif_id = f"N-{next_counter(conn)}"
                            lost_id = item_id if item_type == "lost" else cand["id"]
                            found_id = cand["id"] if item_type == "lost" else item_id
                            conn.execute(
                                """
                                INSERT INTO notifications (id, user_id, kind, title, message, lost_id, found_id, claim_id, is_read, created_at)
                                VALUES (?, ?, 'match', ?, ?, ?, ?, '', 0, 'Just now')
                                """,
                                (
                                    notif_id,
                                    None,
                                    f"Potential Match Alert: {name}",
                                    f"Newly reported {item_type} item #{item_id} may match #{cand['id']} ({cand['name']}) near {location}.",
                                    lost_id,
                                    found_id,
                                ),
                            )

                    saved_row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()

            self.send_json(201, {"ok": True, "item": serialize_item(saved_row, user["id"])})
            return

        # -------- Submit Claim Request --------
        if path == "/api/claims":
            lost_id = (body.get("lostId") or "").strip()
            found_id = (body.get("foundId") or "").strip()
            target_item_id = (body.get("targetItemId") or found_id or lost_id).strip()
            answers = body.get("answers") or {}
            proof_note = (body.get("proofNote") or "").strip()

            if not target_item_id or not proof_note:
                self.send_json(400, {"error": "Please select an item and enter ownership proof details."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    if not user:
                        self.send_json(401, {"error": "Please log in to submit a claim request."})
                        return

                    target_row = conn.execute("SELECT * FROM items WHERE id = ?", (target_item_id,)).fetchone()
                    if not target_row:
                        self.send_json(404, {"error": "Target item not found."})
                        return
                    if target_row["status"] == "matched":
                        self.send_json(409, {"error": "This item has already been matched and claimed."})
                        return

                    existing_claim = conn.execute(
                        "SELECT id FROM claims WHERE target_item_id = ? AND claimant_id = ? AND status = 'pending'",
                        (target_item_id, user["id"]),
                    ).fetchone()
                    if existing_claim:
                        self.send_json(409, {"error": "You already have a pending claim request for this item."})
                        return

                    lost_row = conn.execute("SELECT * FROM items WHERE id = ?", (lost_id,)).fetchone() if lost_id else None
                    found_row = conn.execute("SELECT * FROM items WHERE id = ?", (found_id,)).fetchone() if found_id else None

                    score = evaluate_claim_score(lost_row, found_row, target_row, answers, proof_note)
                    claim_id = f"C-{next_counter(conn)}"
                    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")

                    conn.execute(
                        """
                        INSERT INTO claims (
                            id, lost_id, found_id, target_item_id, claimant_id, reporter_id,
                            claimant_name, verification_score, answers_json, proof_note, status, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
                        """,
                        (
                            claim_id, lost_id, found_id, target_item_id, user["id"], target_row["user_id"],
                            user["name"], score, json.dumps(answers), proof_note, now_str,
                        ),
                    )
                    conn.execute(
                        """
                        INSERT INTO claim_messages (claim_id, sender_id, sender_name, message, created_at)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (claim_id, user["id"], user["name"], f"Ownership claim submitted: {proof_note}", now_str),
                    )

                    # Notify the original reporter
                    notif_id = f"N-{next_counter(conn)}"
                    conn.execute(
                        """
                        INSERT INTO notifications (id, user_id, kind, title, message, lost_id, found_id, claim_id, is_read, created_at)
                        VALUES (?, ?, 'claim', ?, ?, ?, ?, ?, 0, 'Just now')
                        """,
                        (
                            notif_id, target_row["user_id"],
                            f"New Claim Request on #{target_item_id}",
                            f"{user['name']} submitted a claim for {target_row['name']} (Verification Score: {score}%). Review it safely in My Profile.",
                            lost_id, found_id, claim_id,
                        ),
                    )

            self.send_json(201, {
                "ok": True,
                "claimId": claim_id,
                "verificationScore": score,
            })
            return

        # -------- Approve / Reject Claim Request --------
        if path.startswith("/api/claims/") and path.endswith("/decision"):
            claim_id = path.split("/api/claims/", 1)[1].rsplit("/decision", 1)[0].strip()
            decision = (body.get("decision") or "").strip().lower()
            if decision not in ("approved", "rejected"):
                self.send_json(400, {"error": "Decision must be 'approved' or 'rejected'."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    if not user:
                        self.send_json(401, {"error": "Please log in first."})
                        return

                    claim = conn.execute("SELECT * FROM claims WHERE id = ?", (claim_id,)).fetchone()
                    if not claim:
                        self.send_json(404, {"error": "Claim request not found."})
                        return
                    if claim["reporter_id"] != user["id"]:
                        self.send_json(403, {"error": "Only the original item reporter can approve or reject this claim."})
                        return

                    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
                    conn.execute(
                        "UPDATE claims SET status = ?, reviewed_at = ? WHERE id = ?",
                        (decision, now_str, claim_id),
                    )

                    target_row = conn.execute("SELECT * FROM items WHERE id = ?", (claim["target_item_id"],)).fetchone()
                    item_name = target_row["name"] if target_row else claim["target_item_id"]

                    if decision == "approved":
                        if claim["lost_id"] and claim["found_id"]:
                            conn.execute(
                                "UPDATE items SET status = 'matched', matched_with = ? WHERE id = ?",
                                (claim["found_id"], claim["lost_id"]),
                            )
                            conn.execute(
                                "UPDATE items SET status = 'matched', matched_with = ? WHERE id = ?",
                                (claim["lost_id"], claim["found_id"]),
                            )
                        else:
                            conn.execute(
                                "UPDATE items SET status = 'matched' WHERE id = ?",
                                (claim["target_item_id"],),
                            )

                        hist_id = f"V-{next_counter(conn)}"
                        conn.execute(
                            """
                            INSERT INTO verified_history (id, lost_id, found_id, item_name, score, verified_at)
                            VALUES (?, ?, ?, ?, ?, ?)
                            """,
                            (
                                hist_id,
                                claim["lost_id"] or claim["target_item_id"],
                                claim["found_id"] or claim["target_item_id"],
                                item_name,
                                claim["verification_score"],
                                today_iso(),
                            ),
                        )

                    # Notify claimant + item status change
                    notif_id = f"N-{next_counter(conn)}"
                    conn.execute(
                        """
                        INSERT INTO notifications (id, user_id, kind, title, message, lost_id, found_id, claim_id, is_read, created_at)
                        VALUES (?, ?, 'verified', ?, ?, ?, ?, ?, 0, 'Just now')
                        """,
                        (
                            notif_id,
                            claim["claimant_id"],
                            f"Claim {decision.title()}: {item_name}",
                            (
                                f"Your claim on #{claim['target_item_id']} was approved! Use safe messages to coordinate Campus Security Desk pickup."
                                if decision == "approved"
                                else f"Your claim request on #{claim['target_item_id']} was declined by the reporter."
                            ),
                            claim["lost_id"], claim["found_id"], claim_id,
                        ),
                    )

            self.send_json(200, {"ok": True, "status": decision})
            return

        # -------- Safe Claim Messages --------
        if path.startswith("/api/claims/") and path.endswith("/messages"):
            claim_id = path.split("/api/claims/", 1)[1].rsplit("/messages", 1)[0].strip()
            msg_text = (body.get("message") or "").strip()
            if not msg_text:
                self.send_json(400, {"error": "Message cannot be empty."})
                return

            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    if not user:
                        self.send_json(401, {"error": "Please log in first."})
                        return
                    claim = conn.execute("SELECT * FROM claims WHERE id = ?", (claim_id,)).fetchone()
                    if not claim or user["id"] not in (claim["claimant_id"], claim["reporter_id"]):
                        self.send_json(403, {"error": "You are not part of this claim conversation."})
                        return

                    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
                    conn.execute(
                        "INSERT INTO claim_messages (claim_id, sender_id, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?)",
                        (claim_id, user["id"], user["name"], msg_text, now_str),
                    )
                    other_id = claim["reporter_id"] if user["id"] == claim["claimant_id"] else claim["claimant_id"]
                    notif_id = f"N-{next_counter(conn)}"
                    conn.execute(
                        """
                        INSERT INTO notifications (id, user_id, kind, title, message, lost_id, found_id, claim_id, is_read, created_at)
                        VALUES (?, ?, 'claim', ?, ?, ?, ?, ?, 0, 'Just now')
                        """,
                        (
                            notif_id, other_id,
                            f"New Safe Message on Claim #{claim_id}",
                            f"{user['name']}: {msg_text[:90]}",
                            claim["lost_id"], claim["found_id"], claim_id,
                        ),
                    )

            self.send_json(201, {"ok": True})
            return

        # -------- Notifications Read --------
        if path == "/api/notifications/read":
            notif_id = (body.get("id") or "").strip()
            with DB_LOCK:
                with get_db() as conn:
                    conn.execute("UPDATE notifications SET is_read = 1 WHERE id = ?", (notif_id,))
            self.send_json(200, {"ok": True})
            return

        if path == "/api/notifications/read-all":
            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    uid = user["id"] if user else -1
                    conn.execute("UPDATE notifications SET is_read = 1 WHERE user_id IS NULL OR user_id = ?", (uid,))
            self.send_json(200, {"ok": True})
            return

        # -------- Demo Mode Helpers (Backed by SQLite) --------
        if path == "/api/demo/simulate":
            with DB_LOCK:
                with get_db() as conn:
                    user = self.get_session_user(conn)
                    if not user:
                        self.send_json(401, {"error": "Please log in first to run live simulation."})
                        return

                    n1 = next_counter(conn)
                    n2 = next_counter(conn)
                    lost_id = f"L-{n1}"
                    found_id = f"F-{n2}"
                    date_str = today_iso()
                    time_str = datetime.now().strftime("%H:%M")

                    img_lost = create_sample_svg_file(f"sim_{lost_id}.svg", "Sky Blue Keychain", "#0284c7", "#7dd3fc", "KEYS")
                    img_found = create_sample_svg_file(f"sim_{found_id}.svg", "Found Blue Lanyard", "#0369a1", "#bae6fd", "KEYS")

                    # Assign found item to second demo account if available so user can test claiming someone else's found item!
                    other_row = conn.execute("SELECT id, name FROM users WHERE id != ? LIMIT 1", (user["id"],)).fetchone()
                    finder_id = other_row["id"] if other_row else user["id"]
                    finder_name = other_row["name"] if other_row else user["name"]

                    conn.execute(
                        """
                        INSERT INTO items (
                            id, user_id, reporter_name, type, name, category, date, time,
                            location, description, private_detail, image_url, image_analysis_json,
                            status, matched_with, created_at
                        ) VALUES (?, ?, ?, 'lost', ?, 'Keys & Wallets', ?, ?, 'Main Auditorium', ?, ?, ?, ?, 'open', '', ?)
                        """,
                        (
                            lost_id, user["id"], user["name"],
                            "Sky Blue Dorm Keychain & Lanyard", date_str, time_str,
                            "Light blue campus lanyard holding two silver dorm keys and a round brass locker tag.",
                            "Brass tag stamped Room 314",
                            img_lost,
                            json.dumps({
                                "colorName": "Blue", "colorHex": "#0284c7", "resolution": "480x320",
                                "tags": ["Blue fabric", "Metal keys", "Lanyard"],
                                "gridSignature": make_grid_signature(28, 132, 199), "simulated": True
                            }),
                            date_str,
                        ),
                    )

                    conn.execute(
                        """
                        INSERT INTO items (
                            id, user_id, reporter_name, type, name, category, date, time,
                            location, description, private_detail, image_url, image_analysis_json,
                            status, matched_with, created_at
                        ) VALUES (?, ?, ?, 'found', ?, 'Keys & Wallets', ?, ?, 'Main Auditorium', ?, ?, ?, ?, 'open', '', ?)
                        """,
                        (
                            found_id, finder_id, finder_name,
                            "Blue Campus Lanyard with Two Keys", date_str, time_str,
                            "Found a sky blue lanyard with silver dorm keys near seat row F in the Main Auditorium.",
                            "Brass tag engraved with 314 and small star charm",
                            img_found,
                            json.dumps({
                                "colorName": "Blue", "colorHex": "#0369a1", "resolution": "480x320",
                                "tags": ["Blue strap", "Silver keys", "Keychain"],
                                "gridSignature": make_grid_signature(30, 120, 190), "simulated": True
                            }),
                            date_str,
                        ),
                    )

                    notif_id = f"N-{next_counter(conn)}"
                    conn.execute(
                        """
                        INSERT INTO notifications (id, user_id, kind, title, message, lost_id, found_id, claim_id, is_read, created_at)
                        VALUES (?, NULL, 'match', ?, ?, ?, ?, '', 0, 'Just now')
                        """,
                        (
                            notif_id,
                            "AI Match Alert: Sky Blue Dorm Keychain & Lanyard",
                            f"Matching Agent paired Lost #{lost_id} with Found #{found_id} at Main Auditorium.",
                            lost_id,
                            found_id,
                        ),
                    )

            self.send_json(201, {"ok": True, "lostId": lost_id, "foundId": found_id})
            return

        if path == "/api/demo/reset":
            with DB_LOCK:
                with get_db() as conn:
                    seed_demo_data(conn, preserve_users=True)
            self.send_json(200, {"ok": True})
            return

        self.send_json(404, {"error": "Endpoint not found"})

    def serve_static(self, path: str) -> None:
        if path in ("/", ""):
            rel = "index.html"
        else:
            rel = path.lstrip("/")

        safe_rel = os.path.normpath(rel)
        if safe_rel.startswith("..") or os.path.isabs(safe_rel):
            self.send_error(403, "Forbidden")
            return

        # Never expose database or env files over HTTP
        if safe_rel.startswith("data") or safe_rel.startswith(".env") or safe_rel.endswith(".py") or safe_rel.endswith(".db"):
            self.send_error(403, "Forbidden")
            return

        target = BASE_DIR / safe_rel
        if not target.exists() or not target.is_file():
            self.send_error(404, "File not found")
            return

        ctype, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".svg":
            ctype = "image/svg+xml"
        elif not ctype:
            ctype = "application/octet-stream"

        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


def main() -> None:
    init_db()
    host = get_config("HOST", "0.0.0.0")
    port = int(get_config("PORT", "8765"))
    server = ThreadingHTTPServer((host, port), FindItHandler)
    print(f"FindIt AI – Lost & Found Detective running at http://{host}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
