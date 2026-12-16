# AI Student Inquiry Assistant (Demo)

An AI-powered student & parent inquiry desk for a fictional coaching center (**Northbridge Prep Center**), built with a zero-dependency web UI, a self-hosted **n8n** workflow, **Groq AI**, and **Google Sheets** logging.

> **Notice:** Concept project with demo data.

## Architecture

```text
web/index.html (localhost:5500)
   │  POST http://localhost:5678/webhook/student-inquiry
   ▼
n8n Workflow (workflow.json)
   ├─► Validate Input (name, contact, question) ──► 400 Bad Request
   ├─► Read & Extract data/faq.json (15 FAQ entries)
   ├─► Build Prompt & Call Groq API (strict FAQ-only JSON response)
   ├─► Parse AI Response (Answered vs. Needs follow-up fallback)
   ├─► Append Row to Google Sheets (Inquiries tab)
   └─► Return 200 OK JSON (or 502 on upstream failure)
```

## Project Structure

```text
AI-Student-Inquiry-Assistant/
├── data/
│   └── faq.json                # 15 structured admissions FAQs (FAQ-01 to FAQ-15)
├── screenshots/                # Demo screenshots (n8n, web UI, Google Sheets)
├── tests/
│   └── test-cases.md           # 10 manual end-to-end test cases (TC-01 to TC-10)
├── web/
│   └── index.html              # Single-page chat UI with quick chips & validation
├── workflow.json               # Exported 12-node n8n workflow
├── .env.example                # Reference environment variables
└── .gitignore                  # Ignores secrets, .env, .n8n, logs
```

## Features

- **Strict FAQ-Grounded Answers:** The prompt instructs the LLM to answer *only* from `data/faq.json` and return structured JSON (`found`, `matched_faq_id`, `answer`) without fabricating prices, timings, or policies.
- **Graceful Follow-up Fallback:** Out-of-scope questions automatically return a polite staff follow-up message and log the status as `Needs follow-up`.
- **Input Sanitization & Validation:** Both client-side (`web/index.html`) and server-side (`Validate Input` node) enforce length limits (`name`: 2–80, `contact`: 5–100, `question`: 3–500) and strip `<` / `>`.
- **Inquiry Logging:** Every valid inquiry is appended to Google Sheets (`Timestamp`, `Name`, `Contact`, `Question`, `Answer`, `Status`).
- **Resilient Error Handling:** Failures in reading the FAQ file, calling Groq, or writing to Google Sheets route to a friendly `502` response without leaking stack traces.

## Setup & Running Locally

### 1. Prerequisites
- Self-hosted **n8n** (Node.js)
- A **Groq API key** (`https://api.groq.com/openai/v1/chat/completions`)
- A **Google Sheet** with an `Inquiries` tab containing headers: `Timestamp`, `Name`, `Contact`, `Question`, `Answer`, `Status`
- Python 3 (or any static file server) to serve `web/`

### 2. Configure n8n Workflow
1. Start n8n from the repository root (so the `Read FAQ File` node resolves `data/faq.json`):
   ```bash
   n8n start
   ```
2. Open `http://localhost:5678` and import `workflow.json`.
3. In **Call Groq AI**, configure an **HTTP Header Auth** credential (`Authorization: Bearer <YOUR_GROQ_API_KEY>`).
4. In **Save to Google Sheets**, connect your Google Sheets OAuth2 credential and replace `REPLACE_WITH_YOUR_GOOGLE_SHEET_ID` with your Sheet ID.
5. **Publish / Activate** the workflow.

### 3. Serve the Web UI
```bash
python -m http.server 5500 --directory web
```
Open `http://localhost:5500` in your browser and test using the sample chips or custom questions.

## Testing

See [`tests/test-cases.md`](tests/test-cases.md) for 10 manual test scenarios (`TC-01` through `TC-10`) covering FAQ answers, paraphrased queries, out-of-scope follow-ups, validation errors (`400`), and upstream failure handling (`502`).

## Demo Screenshots

- **n8n Workflow:** `screenshots/Screenshot 2026-12-16 095400.png`
- **Web Chat UI:** `screenshots/Screenshot 2026-12-16 095542.png`
- **Google Sheets Log:** `screenshots/Screenshot 2026-12-16 101005.png`
