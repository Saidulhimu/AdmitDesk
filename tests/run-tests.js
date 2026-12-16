"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  FALLBACK_REPLY,
  SYSTEM_ERROR_REPLY,
  cleanInput,
  validateInquiry,
  getFaqs,
  buildPrompts,
  parseAiResponse,
  resolveProviders,
  handleInquiry,
  getHealthStatus
} = require("../lib/inquiry-service");

const inquiryHandler = require("../api/inquiry");
const healthHandler = require("../api/health");

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.ended = true;
      return this;
    },
    end(payload) {
      this.body = payload;
      this.ended = true;
      return this;
    }
  };
}

test("project JSON configs are valid and consistent", () => {
  const root = path.resolve(__dirname, "..");
  const faqJson = JSON.parse(fs.readFileSync(path.join(root, "data", "faq.json"), "utf8"));
  const workflowJson = JSON.parse(fs.readFileSync(path.join(root, "workflow.json"), "utf8"));
  const vercelJson = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  const pkgJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

  assert.equal(faqJson.faqs.length, 15);
  assert.equal(workflowJson.nodes.length, 12);
  assert.ok(Array.isArray(vercelJson.rewrites) && vercelJson.rewrites.length >= 2);
  assert.equal(pkgJson.scripts.test, "node tests/run-tests.js");
});

test("validateInquiry enforces length limits and strips angle brackets", () => {
  assert.equal(cleanInput("  <b>Tariq</b>  "), "bTariq/b");

  const emptyQuestion = validateInquiry({
    name: "Test User",
    contact: "test@example.com",
    question: ""
  });
  assert.equal(emptyQuestion.isValid, false);
  assert.equal(emptyQuestion.errorMessage, "Please type a question before submitting.");

  const badContact = validateInquiry({
    name: "",
    contact: "12",
    question: "What are the fees?"
  });
  assert.equal(badContact.isValid, false);

  const tooLong = validateInquiry({
    name: "Long User",
    contact: "long@example.com",
    question: "a".repeat(501)
  });
  assert.equal(tooLong.isValid, false);
  assert.match(tooLong.errorMessage, /500 characters/);

  const bracketOnly = validateInquiry({
    name: "<>",
    contact: "test@example.com",
    question: "What are the fees?"
  });
  assert.equal(bracketOnly.isValid, false);

  const valid = validateInquiry({
    name: " Tariq Hasan ",
    contact: " tariq@example.com ",
    question: " What is the monthly fee for Grade 9? "
  });
  assert.equal(valid.isValid, true);
  assert.equal(valid.name, "Tariq Hasan");
});

test("parseAiResponse handles fenced JSON, valid IDs, unknown IDs, and fallback", () => {
  const faqs = getFaqs();

  const fenced = parseAiResponse(
    '```json\n{"found": true, "matched_faq_id": "FAQ-04", "answer": "Monthly tuition is $95 per subject for Grades 6-10."}\n```',
    faqs
  );
  assert.equal(fenced.found, true);
  assert.equal(fenced.matchedFaqId, "FAQ-04");
  assert.equal(fenced.status, "Answered");

  const hallucinatedId = parseAiResponse(
    'Here is the JSON: {"found": true, "matched_faq_id": "FAQ-999", "answer": "Valid answer."}',
    faqs
  );
  assert.equal(hallucinatedId.found, true);
  assert.equal(hallucinatedId.matchedFaqId, null);

  const notFound = parseAiResponse(
    '{"found": false, "matched_faq_id": null, "answer": "Not sure"}',
    faqs
  );
  assert.equal(notFound.found, false);
  assert.equal(notFound.status, "Needs follow-up");
  assert.equal(notFound.answer, FALLBACK_REPLY);

  const malformed = parseAiResponse("not json at all", faqs);
  assert.equal(malformed.found, false);
  assert.equal(malformed.answer, FALLBACK_REPLY);
});

test("resolveProviders ignores placeholder keys and respects AI_PROVIDER preference", () => {
  const none = resolveProviders({
    GROQ_API_KEY: "your_groq_api_key_here",
    GEMINI_API_KEY: ""
  });
  assert.equal(none.length, 0);

  const preferredGemini = resolveProviders({
    AI_PROVIDER: "gemini",
    GROQ_API_KEY: "gsk_test_key",
    GEMINI_API_KEY: "AIza_test_key"
  });
  assert.deepEqual(
    preferredGemini.map((p) => p.name),
    ["gemini", "groq"]
  );
});

test("handleInquiry processes Groq success, Gemini fallback, Sheets logging, and 502/503 errors", async () => {
  const missingKey = await handleInquiry(
    { name: "Tariq", contact: "tariq@example.com", question: "What are the fees?" },
    { env: {} }
  );
  assert.equal(missingKey.statusCode, 503);
  assert.equal(missingKey.payload.ok, false);

  let loggedBody = null;
  const groqFetch = async (url, init) => {
    if (url.includes("api.groq.com")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    found: true,
                    matched_faq_id: "FAQ-04",
                    answer: "Monthly tuition is $95 per subject for Grades 6-10."
                  })
                }
              }
            ]
          };
        }
      };
    }
    if (url.includes("script.google.com")) {
      loggedBody = JSON.parse(init.body);
      return { ok: true, status: 200 };
    }
    throw new Error("Unexpected URL: " + url);
  };

  const groqSuccess = await handleInquiry(
    { name: "Tariq Hasan", contact: "tariq@example.com", question: "What is the monthly fee for Grade 9?" },
    {
      env: {
        GROQ_API_KEY: "gsk_test_key",
        GOOGLE_APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec"
      },
      fetchImpl: groqFetch
    }
  );
  assert.equal(groqSuccess.statusCode, 200);
  assert.equal(groqSuccess.payload.ok, true);
  assert.equal(groqSuccess.payload.provider, "groq");
  assert.equal(groqSuccess.payload.matched_faq_id, "FAQ-04");
  assert.equal(groqSuccess.payload.status, "Answered");
  assert.equal(groqSuccess.payload.logged, true);
  assert.equal(loggedBody.status, "Answered");

  // Groq 429 falls back automatically to Gemini free tier
  const fallbackFetch = async (url) => {
    if (url.includes("api.groq.com")) {
      return { ok: false, status: 429 };
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        found: false,
                        matched_faq_id: null,
                        answer: "Not in FAQ"
                      })
                    }
                  ]
                }
              }
            ]
          };
        }
      };
    }
    throw new Error("Unexpected URL");
  };

  const geminiFallback = await handleInquiry(
    { name: "Farhan", contact: "farhan@example.com", question: "Do you teach robotics?" },
    {
      env: {
        GROQ_API_KEY: "gsk_test_key",
        GEMINI_API_KEY: "AIza_test_key"
      },
      fetchImpl: fallbackFetch
    }
  );
  assert.equal(geminiFallback.statusCode, 200);
  assert.equal(geminiFallback.payload.provider, "gemini");
  assert.equal(geminiFallback.payload.status, "Needs follow-up");
  assert.equal(geminiFallback.payload.answer, FALLBACK_REPLY);

  // All upstreams fail -> 502 without leaking internal error details
  const failFetch = async () => ({ ok: false, status: 500 });
  const upstreamError = await handleInquiry(
    { name: "Tariq", contact: "tariq@example.com", question: "What are the fees?" },
    { env: { GROQ_API_KEY: "gsk_test_key" }, fetchImpl: failFetch }
  );
  assert.equal(upstreamError.statusCode, 502);
  assert.equal(upstreamError.payload.error, SYSTEM_ERROR_REPLY);
});

test("buildPrompts includes all 15 FAQs and user question", () => {
  const faqs = getFaqs();
  const { systemPrompt, userPrompt } = buildPrompts(faqs, "What are the timings?");
  assert.match(systemPrompt, /Northbridge Prep Center/);
  assert.match(userPrompt, /\[FAQ-01\]/);
  assert.match(userPrompt, /\[FAQ-15\]/);
  assert.match(userPrompt, /What are the timings\?/);
});

test("API HTTP handlers validate methods, JSON bodies, and health status", async () => {
  const optRes = createMockRes();
  await inquiryHandler({ method: "OPTIONS" }, optRes);
  assert.equal(optRes.statusCode, 204);

  const getRes = createMockRes();
  await inquiryHandler({ method: "GET" }, getRes);
  assert.equal(getRes.statusCode, 405);

  const badJsonRes = createMockRes();
  await inquiryHandler({ method: "POST", body: "{bad json" }, badJsonRes);
  assert.equal(badJsonRes.statusCode, 400);

  const healthRes = createMockRes();
  healthHandler({ method: "GET" }, healthRes);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.faqCount, 15);
  assert.deepEqual(Object.keys(getHealthStatus({})).sort(), [
    "aiConfigured",
    "availableProviders",
    "faqCount",
    "ok",
    "primaryProvider",
    "sheetsLoggingConfigured"
  ]);
});
