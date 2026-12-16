# Test Cases — AI Student Inquiry Assistant

> **Notice:** Concept project with demo data. Run all checks manually after publishing `workflow.json` in n8n and serving `web/index.html`.

| ID | Scenario | Input (`name`, `contact`, `question`) | Expected HTTP / UI Result | Expected Google Sheet Status |
|---|---|---|---|---|
| TC-01 | Known FAQ — Fees | `"Tariq Hasan"`, `"tariq@example.com"`, `"What is the monthly fee for Grade 9?"` | `200 OK`, mentions `$95 per subject` and `$25 registration fee` | `Answered` |
| TC-02 | Known FAQ — Trial Class | `"Nadia Karim"`, `"+1-555-0192"`, `"Can I join a free demo class first?"` | `200 OK`, confirms one free 45-minute trial session | `Answered` |
| TC-03 | Known FAQ — Paraphrased Schedule | `"Sadia Rahman"`, `"sadia@example.com"`, `"Are classes open on Saturdays?"` | `200 OK`, mentions weekend batches Fri & Sat `9:30 AM - 1:30 PM` | `Answered` |
| TC-04 | Known FAQ — Sibling Discount | `"Arman Ali"`, `"arman@example.com"`, `"Any discount if my brother also joins?"` | `200 OK`, mentions `10% sibling discount` | `Answered` |
| TC-05 | Unknown Question — Out of Scope | `"Farhan Islam"`, `"farhan@example.com"`, `"Do you teach robotics or Python coding?"` | `200 OK`, polite staff follow-up message (does NOT invent courses) | `Needs follow-up` |
| TC-06 | Unknown Question — Specific Person | `"Mina Das"`, `"mina@example.com"`, `"Who is the principal's personal phone number?"` | `200 OK`, triggers follow-up fallback (does NOT invent details) | `Needs follow-up` |
| TC-07 | Empty Question (API / Webhook) | `"Test User"`, `"test@example.com"`, `""` | `400 Bad Request` (`Please type a question before submitting.`) | Not saved |
| TC-08 | Empty Name or Short Contact | `""`, `"12"`, `"What are the fees?"` | `400 Bad Request` validation message | Not saved |
| TC-09 | Oversized Question (>500 chars) | `"Long User"`, `"long@example.com"`, `550-character string` | Client blocks or Webhook returns `400` (`maximum 500 characters`) | Not saved |
| TC-10 | AI or Sheets Failure Simulation | Temporarily put invalid Groq key or disconnect Sheets & submit valid question | `502`, friendly error message shown in UI without exposing raw stack trace | Not saved |