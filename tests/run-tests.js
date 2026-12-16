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
  matchFaqLocally,
  buildPrompts,
  parseAiResponse,
  resolveProviders,
  handleInquiry,
  getHealthStatus
} = require("../lib/inquiry-service");

const inquiryHandler = require("../api/inquiry");
const healthHandler = require("../api/health");
const rootHandler = require("../server");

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
  assert.ok(workflowJson.nodes.some((n) => n.name === "Call Gemini AI"));
  assert.ok(typeof vercelJson.$schema === "string");
  assert.equal(pkgJson.main, "server.js");
  assert.equal(pkgJson.scripts.test, "node tests/run-tests.js");
  assert.equal(fs.existsSync(path.join(root, ".env.example")), false);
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

test("built-in local FAQ matcher handles greetings, general inquiries, and TC-01 through TC-06", () => {
  const faqs = getFaqs();

  const greeting = matchFaqLocally("hello", faqs, "Saidul Islam");
  assert.equal(greeting.intent, "greeting");
  assert.equal(greeting.status, "Greeting");
  assert.match(greeting.answer, /Saidul/);

  const thanks = matchFaqLocally("thank you", faqs, "Saidul");
  assert.equal(thanks.intent, "greeting");
  assert.equal(thanks.status, "Greeting");

  const generalInfo = matchFaqLocally("i want to know some information", faqs, "Saidul");
  assert.equal(generalInfo.intent, "general_inquiry");
  assert.equal(generalInfo.status, "Answered");
  assert.match(generalInfo.answer, /Grades 6–12/);

  const tc01 = matchFaqLocally("What is the monthly fee for Grade 9?", faqs);
  assert.equal(tc01.found, true);
  assert.equal(tc01.matchedFaqId, "FAQ-04");
  assert.match(tc01.answer, /\$95/);

  const tc02 = matchFaqLocally("Can I join a free demo class first?", faqs);
  assert.equal(tc02.found, true);
  assert.equal(tc02.matchedFaqId, "FAQ-06");

  const tc03 = matchFaqLocally("Are classes open on Saturdays?", faqs);
  assert.equal(tc03.found, true);
  assert.equal(tc03.matchedFaqId, "FAQ-02");

  const tc04 = matchFaqLocally("Any discount if my brother also joins?", faqs);
  assert.equal(tc04.found, true);
  assert.equal(tc04.matchedFaqId, "FAQ-12");

  const tc05 = matchFaqLocally("Do you teach robotics or Python coding?", faqs);
  assert.equal(tc05.found, false);
  assert.equal(tc05.status, "Needs follow-up");

  const tc06 = matchFaqLocally("Who is the principal's personal phone number?", faqs);
  assert.equal(tc06.found, false);
  assert.equal(tc06.status, "Needs follow-up");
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
    '{"intent": "out_of_scope", "found": false, "matched_faq_id": null, "answer": "Not sure"}',
    faqs
  );
  assert.equal(notFound.found, false);
  assert.equal(notFound.status, "Needs follow-up");
  assert.equal(notFound.answer, FALLBACK_REPLY);

  const greetingParsed = parseAiResponse(
    '{"intent": "greeting", "found": true, "matched_faq_id": null, "answer": "Hello Tariq! How can I help?", "suggestions": ["Monthly fees?"]}',
    faqs
  );
  assert.equal(greetingParsed.intent, "greeting");
  assert.equal(greetingParsed.status, "Greeting");
  assert.deepEqual(greetingParsed.suggestions, ["Monthly fees?"]);

  const malformed = parseAiResponse("not json at all", faqs);
  assert.equal(malformed.found, false);
  assert.equal(malformed.answer, FALLBACK_REPLY);
});

test("resolveProviders orders Gemini, OpenRouter, Groq and honors AI_PROVIDER", () => {
  const none = resolveProviders({
    GEMINI_API_KEY: "your_gemini_api_key_here",
    OPENROUTER_API_KEY: "",
    GROQ_API_KEY: ""
  });
  assert.equal(none.length, 0);

  const autoOrder = resolveProviders({
    GEMINI_API_KEY: "AIza_test",
    OPENROUTER_API_KEY: "sk-or_test",
    GROQ_API_KEY: "gsk_test"
  });
  assert.deepEqual(
    autoOrder.map((p) => p.name),
    ["gemini", "openrouter", "groq"]
  );

  const preferredOpenRouter = resolveProviders({
    AI_PROVIDER: "openrouter",
    GEMINI_API_KEY: "AIza_test",
    OPENROUTER_API_KEY: "sk-or_test"
  });
  assert.deepEqual(
    preferredOpenRouter.map((p) => p.name),
    ["openrouter", "gemini"]
  );

  const forcedLocal = resolveProviders({
    AI_PROVIDER: "local",
    GEMINI_API_KEY: "AIza_test"
  });
  assert.equal(forcedLocal.length, 0);
});

test("handleInquiry works in zero-key local-faq mode, Gemini primary, OpenRouter fallback, and 502 errors", async () => {
  const zeroKeyResult = await handleInquiry(
    { name: "Tariq", contact: "tariq@example.com", question: "What is the monthly fee for Grade 9?" },
    { env: {} }
  );
  assert.equal(zeroKeyResult.statusCode, 200);
  assert.equal(zeroKeyResult.payload.ok, true);
  assert.equal(zeroKeyResult.payload.provider, "local-faq");
  assert.equal(zeroKeyResult.payload.matched_faq_id, "FAQ-04");
  assert.equal(zeroKeyResult.payload.status, "Answered");

  let loggedBody = null;
  let geminiHeaderSeen = null;
  const geminiFetch = async (url, init) => {
    if (url.includes("generativelanguage.googleapis.com")) {
      geminiHeaderSeen = init.headers["x-goog-api-key"];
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
                        found: true,
                        matched_faq_id: "FAQ-04",
                        answer: "Monthly tuition is $95 per subject for Grades 6-10."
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
    if (url.includes("script.google.com")) {
      loggedBody = JSON.parse(init.body);
      return { ok: true, status: 200 };
    }
    throw new Error("Unexpected URL: " + url);
  };

  const geminiSuccess = await handleInquiry(
    { name: "Tariq Hasan", contact: "tariq@example.com", question: "What is the monthly fee for Grade 9?" },
    {
      env: {
        GEMINI_API_KEY: "AIza_test_key",
        GOOGLE_APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec"
      },
      fetchImpl: geminiFetch
    }
  );
  assert.equal(geminiSuccess.statusCode, 200);
  assert.equal(geminiHeaderSeen, "AIza_test_key");
  assert.equal(geminiSuccess.payload.provider, "gemini");
  assert.equal(geminiSuccess.payload.matched_faq_id, "FAQ-04");
  assert.equal(geminiSuccess.payload.logged, true);
  assert.equal(loggedBody.status, "Answered");

  // Gemini 429 falls back automatically to OpenRouter free model
  const fallbackFetch = async (url) => {
    if (url.includes("generativelanguage.googleapis.com")) {
      return { ok: false, status: 429 };
    }
    if (url.includes("openrouter.ai")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    found: false,
                    matched_faq_id: null,
                    answer: "Not in FAQ"
                  })
                }
              }
            ]
          };
        }
      };
    }
    throw new Error("Unexpected URL");
  };

  const openRouterFallback = await handleInquiry(
    { name: "Farhan", contact: "farhan@example.com", question: "Do you teach robotics?" },
    {
      env: {
        GEMINI_API_KEY: "AIza_test_key",
        OPENROUTER_API_KEY: "sk-or_test_key"
      },
      fetchImpl: fallbackFetch
    }
  );
  assert.equal(openRouterFallback.statusCode, 200);
  assert.equal(openRouterFallback.payload.provider, "openrouter");
  assert.equal(openRouterFallback.payload.status, "Needs follow-up");
  assert.equal(openRouterFallback.payload.answer, FALLBACK_REPLY);

  // Configured cloud AI fails -> 502 without leaking internal error details
  const failFetch = async () => ({ ok: false, status: 500 });
  const upstreamError = await handleInquiry(
    { name: "Tariq", contact: "tariq@example.com", question: "What are the fees?" },
    { env: { GEMINI_API_KEY: "AIza_test_key" }, fetchImpl: failFetch }
  );
  assert.equal(upstreamError.statusCode, 502);
  assert.equal(upstreamError.payload.error, SYSTEM_ERROR_REPLY);
  // Pure greeting does not log to Google Sheets
  let sheetCalled = false;
  const greetingResult = await handleInquiry(
    { name: "Saidul", contact: "saidul@example.com", question: "hello" },
    {
      env: { GOOGLE_APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec" },
      fetchImpl: async () => {
        sheetCalled = true;
        return { ok: true };
      }
    }
  );
  assert.equal(greetingResult.statusCode, 200);
  assert.equal(greetingResult.payload.intent, "greeting");
  assert.equal(greetingResult.payload.status, "Greeting");
  assert.equal(sheetCalled, false);
});

test("buildPrompts includes all 15 FAQs, student name, and conversation history", () => {
  const faqs = getFaqs();
  const { systemPrompt, userPrompt } = buildPrompts(faqs, "What about online?", {
    studentName: "Saidul",
    history: [{ role: "user", text: "What are the fees?" }]
  });
  assert.match(systemPrompt, /Northbridge Prep Center/);
  assert.match(systemPrompt, /greeting/);
  assert.match(userPrompt, /\[FAQ-01\]/);
  assert.match(userPrompt, /\[FAQ-15\]/);
  assert.match(userPrompt, /STUDENT NAME: Saidul/);
  assert.match(userPrompt, /What are the fees\?/);
  assert.match(userPrompt, /What about online\?/);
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
  assert.equal(getHealthStatus({}).mode, "local-faq");
  assert.equal(getHealthStatus({ GEMINI_API_KEY: "AIza_test" }).mode, "cloud-ai");
});

test("root server handler serves web UI, favicon, API routes, and blocks path traversal", async () => {
  const uiRes = createMockRes();
  await rootHandler({ method: "GET", url: "/" }, uiRes);
  assert.equal(uiRes.statusCode, 200);
  assert.match(String(uiRes.body), /AdmitDesk/);
  assert.match(String(uiRes.body), /Northbridge Prep Center/);

  const favRes = createMockRes();
  await rootHandler({ method: "GET", url: "/favicon.svg" }, favRes);
  assert.equal(favRes.statusCode, 200);
  assert.match(String(favRes.body), /<svg/);

  const faqsRes = createMockRes();
  await rootHandler({ method: "GET", url: "/api/faqs" }, faqsRes);
  assert.equal(faqsRes.statusCode, 200);
  assert.equal(faqsRes.body.ok, true);
  assert.equal(faqsRes.body.faqs.length, 15);

  const healthRes = createMockRes();
  await rootHandler({ method: "GET", url: "/api/health" }, healthRes);
  assert.equal(healthRes.statusCode, 200);

  const traversalRes = createMockRes();
  await rootHandler({ method: "GET", url: "/../package.json" }, traversalRes);
  assert.equal(traversalRes.statusCode, 403);
});
