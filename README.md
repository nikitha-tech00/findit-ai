# FindIt AI – Lost & Found Detective

**Problem Statement:** The Lost & Found Detective  
**Tech Stack:** HTML, CSS, JavaScript + Python 3 Standard-Library Backend (`server.py`) + SQLite (`data/findit.db`)

## Key Features

1. **Secure Login & Registration (`#auth`)**:
   - Application title **Lost & Found Detective** in a blue & white theme.
   - **Email Login**, **Indian Phone (+91) Login**, **Password Show/Hide**, **Create Account** (Full Name, Email, `+91` Mobile, Password, Confirm Password), and **Forgot Password**.
   - Passwords are salted and hashed with **PBKDF2-HMAC-SHA256** (200,000 iterations) in SQLite—no plain-text passwords.
   - Real **Twilio Verify** REST API hooks for `+91` SMS OTP (disabled cleanly without fake OTPs unless credentials are added to `.env`).
2. **Home Dashboard (`#dashboard`)**: Personalized welcome message, quick buttons (**Report Lost**, **Report Found**, **Browse Lost/Found**, **AI Smart Matching**, **My Reports**, **Notifications**, **My Profile**, **Logout**), KPI stats, and Smart Search & Filters (Item Name, Category, Location, Date, Status).
3. **Report Lost & Report Found (`#report-lost`, `#report-found`)**: Photograph upload (saved to `uploads/`), live preview, private identifying details, and date/time fields.
4. **AI Image & Text Matching (`#match-finder`)**: Deterministic 4×4 RGB pixel-grid cosine similarity + NLP text/category/location/date scoring (no random percentages).
5. **Claim Item & Safe Ownership Verification (`#verification`)**: Privacy-safe verification questions, Claim Request submission, reporter **Approve / Reject** review, and safe in-app messaging without exposing personal contact info.
6. **Notifications (`#notifications`)**: Alerts for potential matches, claim requests, claim decisions, and safe messages.
7. **My Profile (`#profile`)**: User details, verified password change, My Lost Reports, My Found Reports, My Claim Requests, and Logout.
8. **4 Specialized AI Agents (`#agents`)**: Interactive workflow showcasing Image Analysis, Matching, Verification, and Notification agents.

## How to Run (Zero Extra Packages Required)

1. Open PowerShell or Command Prompt in the project folder:
   ```powershell
   cd "c:\Users\n2257\OneDrive\Desktop\findit ai"
   python server.py
   ```
2. Open your browser and visit: **`http://localhost:8765`**
3. You can register a new account or use the pre-seeded Demo Student account:
   - **Email:** `alex.student@campus.edu`
   - **Phone:** `+91 9876543210`
   - **Password:** `Campus@123`

## Optional: Enabling Real +91 SMS OTP (Twilio Verify)

1. Copy `.env.example` to `.env`.
2. Add your `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID`.
3. Restart `python server.py`.
