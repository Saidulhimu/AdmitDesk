# AdmitDesk — AI Student Inquiry Assistant (Demo)

An AI-powered student & parent inquiry desk for a fictional coaching center (**Northbridge Prep Center**), built with a zero-dependency web UI, **Vercel Serverless API** (with **Google Gemini / OpenRouter / Groq** free-tier support + a built-in zero-key FAQ engine + optional self-hosted **n8n** workflow), and **Google Sheets** logging.

> **Notice:** Concept project with demo data.

## Architecture

```text
web/index.html (Vercel / localhost:5500)
   │  POST /api/inquiry  (or http://localhost:5678/webhook/student-inquiry with ?backend=n8n)
   ▼
Serverless Backend (api/inquiry.js + lib/inquiry-service.js)  [or n8n workflow.json]
   ├─► Validate & Sanitize Input (name, contact, question) ──► 400 Bad Request
   ├─► Load data/faq.json (15 structured FAQ entries)
   ├─► Route to Free AI: Gemini (primary) → OpenRouter → Groq → Built-in FAQ Engine (if no key set)
   ├─► Parse & Verify JSON Response (Answered + FAQ ID vs. Needs follow-up fallback)
   ├─► Optional: Log to Google Sheets (Apps Script Web App / n8n Google Sheets node)
   └─► Return 200 OK JSON (or 502 on configured upstream failure)
```

## Project Structure

```text
AdmitDesk/
├── api/
│   ├── faqs.js                   # GET /api/faqs — verified admissions FAQ catalog
│   ├── health.js                 # GET /api/health — deployment & provider status check
│   └── inquiry.js                # POST /api/inquiry — serverless inquiry handler
├── data/
│   └── faq.json                  # 15 structured admissions FAQs (FAQ-01 to FAQ-15)
├── lib/
│   └── inquiry-service.js        # Shared validation, Gemini/OpenRouter/Groq/local FAQ engine & Sheets logger
├── scripts/
│   └── google-apps-script.gs     # Optional 2-minute Google Sheets Web App logger
├── screenshots/                  # Demo screenshots (n8n, web UI, Google Sheets)
├── tests/
│   ├── run-tests.js              # Automated Node.js test suite (node:test)
│   └── test-cases.md             # 10 manual end-to-end test cases (TC-01 to TC-10)
├── web/
│   ├── favicon.svg               # Geometric academic SVG favicon for AdmitDesk
│   └── index.html                # Academic admissions portal UI & FAQ explorer
├── package.json                  # Zero-dependency scripts (dev, start, test)
├── server.js                     # Unified HTTP entrypoint (Vercel + local dev server)
├── vercel.json                   # Vercel configuration
├── workflow.json                 # Exported 12-node n8n workflow (Gemini API + Google Sheets)
└── .gitignore                    # Ignores secrets, .env, .vercel, .n8n, logs
```

## Features

- **Works Immediately — Even Without API Keys:** If no cloud API key is configured, the built-in deterministic FAQ engine (`local-faq`) answers all 15 FAQ topics and gracefully routes out-of-scope questions to `Needs follow-up`.
- **Multi-Provider Free Cloud AI:** Supports **Google Gemini** (`gemini-3.5-flash-lite` via Google AI Studio), **OpenRouter** (`meta-llama/llama-3.3-70b-instruct:free`), and **Groq** (`llama-3.1-8b-instant`) with automatic failover when multiple keys are configured.
- **Conversational + Strict FAQ Grounding:** Handles formal greetings (`hello`, `thank you`), broad exploratory queries (`"I want to know some information"`), multi-turn follow-ups, and strict FAQ-grounded answers from `data/faq.json` without fabricating prices, timings, or policies.
- **Input Sanitization & Validation:** Client (`web/index.html`) and server (`lib/inquiry-service.js` & `workflow.json`) strip `<` / `>` and enforce length limits (`name`: 2–80, `contact`: 5–100, `question`: 3–500).
- **Resilient Logging & Error Handling:** Optional Google Sheets logging never blocks the student's answer if unconfigured, and upstream AI outages return a clean `502` without leaking stack traces.

---

## Deploy Free on Vercel (Recommended — Always-On, No Sleep)

### 1. Choose Your Free AI Option
- **Option A — Google Gemini Free Tier (Recommended, works directly with Gmail):**
  Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → **Create API key**.
- **Option B — OpenRouter Free Tier:**
  Go to [openrouter.ai/keys](https://openrouter.ai/keys) → **Create Key** (supports `:free` models).
- **Option C — Zero-Key Built-in FAQ Mode:**
  You can deploy straight to Vercel without adding any key—the app will automatically run in `local-faq` mode until you add an API key later.

### 2. Deploy to Vercel
1. Go to [vercel.com](https://vercel.com) and sign in with GitHub.
2. Click **Add New → Project** and import your **`AdmitDesk`** repository.
3. Keep Framework Preset as **Other** (everything is preconfigured in `vercel.json`).
4. *(Optional)* Under **Environment Variables**, add:
   - `GEMINI_API_KEY` = your Google AI Studio key *(recommended)*
   - *(Optional)* `OPENROUTER_API_KEY` or `GROQ_API_KEY`
   - *(Optional)* `GOOGLE_APPS_SCRIPT_WEBHOOK_URL` = your Google Apps Script Web App URL
5. Click **Deploy**.
6. Verify `https://your-app.vercel.app/api/health` — it shows your active mode (`cloud-ai` or `local-faq`).

### 3. Optional: Connect Google Sheets Logging (2 Minutes)
1. Create a Google Sheet with a tab named `Inquiries` and row 1 headers:
   `Timestamp` | `Name` | `Contact` | `Question` | `Answer` | `Status` | `MatchedFAQ`
2. Open **Extensions → Apps Script**, paste [`scripts/google-apps-script.gs`](scripts/google-apps-script.gs), and save.
3. Click **Deploy → New deployment → Web app**, set **Execute as: Me** and **Who has access: Anyone**.
4. Add the Web App URL as `GOOGLE_APPS_SCRIPT_WEBHOOK_URL` in Vercel **Settings → Environment Variables**, then redeploy.

---

## Running Locally

### Option A: All-in-One Local Node Server (Recommended)
1. *(Optional)* Create a `.env` file in the project root with `GEMINI_API_KEY` (and optionally `OPENROUTER_API_KEY`, `GOOGLE_APPS_SCRIPT_WEBHOOK_URL`) — without `.env`, it still works in `local-faq` mode!
2. Start the server (Node.js 18+ required, no `npm install` needed):
   ```bash
   npm run dev
   ```
3. Open `http://localhost:5500` (and check `http://localhost:5500/api/health`).

### Option B: Self-Hosted n8n Mode
1. Start n8n from the repository root (so `Read FAQ File` resolves `data/faq.json`):
   ```bash
   n8n start
   ```
2. Open `http://localhost:5678` and import `workflow.json`.
3. In **Call Gemini AI**, configure an **HTTP Header Auth** credential (`Name: x-goog-api-key`, `Value: <YOUR_GEMINI_API_KEY>`).
4. In **Save to Google Sheets**, connect Google Sheets OAuth2 and replace `REPLACE_WITH_YOUR_GOOGLE_SHEET_ID`.
5. **Publish / Activate** the workflow and open `http://localhost:5500/?backend=n8n`.

## Testing

Run the automated test suite (`node:test`):
```bash
npm test
```

See [`tests/test-cases.md`](tests/test-cases.md) for the 10 manual end-to-end test scenarios (`TC-01` through `TC-10`).

## Demo Screenshots

- **n8n Workflow:** `screenshots/Screenshot 2026-12-16 095400.png`
- **Web Chat UI:** `screenshots/Screenshot 2026-12-16 095542.png`
- **Google Sheets Log:** `screenshots/Screenshot 2026-12-16 101005.png`
