"use strict";

const faqData = require("../data/faq.json");

const FALLBACK_REPLY =
  "Thank you for reaching out. I do not have exact information on that in our FAQ, so a staff member from Northbridge Prep Center will follow up with you shortly.";

const SYSTEM_ERROR_REPLY =
  "Sorry, our inquiry system is temporarily unavailable. Please try again shortly or email admissions@northbridgeprep.example.";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_OPENROUTER_MODEL = "meta-llama/llama-3.3-70b-instruct:free";
const DEFAULT_GROQ_MODEL = "llama-3.1-8b-instant";

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "before", "by", "can", "could",
  "do", "does", "for", "from", "get", "have", "how", "i", "if", "in", "is",
  "it", "me", "my", "of", "on", "or", "our", "please", "tell", "that", "the",
  "there", "this", "to", "us", "we", "what", "when", "where", "which", "who",
  "will", "with", "would", "you", "your"
]);

const SYNONYM_MAP = {
  cost: ["fee", "fees", "tuition", "price"],
  price: ["fee", "fees", "tuition"],
  charge: ["fee", "fees", "tuition"],
  charges: ["fee", "fees", "tuition"],
  pay: ["payment", "fees"],
  paying: ["payment", "fees"],
  refunds: ["refund", "refundable"],
  money: ["fee", "payment", "refund"],
  demo: ["trial", "free"],
  sample: ["trial", "demo"],
  brother: ["sibling"],
  sister: ["sibling"],
  siblings: ["sibling"],
  family: ["sibling"],
  bundle: ["bundles", "subjects"],
  discount: ["discounts"],
  discounts: ["discount"],
  saturday: ["weekend", "office"],
  saturdays: ["weekend", "office"],
  friday: ["weekend"],
  sunday: ["weekday"],
  monday: ["weekday"],
  tuesday: ["weekday"],
  wednesday: ["weekday"],
  thursday: ["weekday"],
  time: ["timings", "hours", "schedule"],
  timing: ["timings", "hours", "schedule"],
  times: ["timings", "hours"],
  open: ["timings", "hours", "weekend"],
  schedule: ["timings", "batches", "days"],
  grade: ["grades"],
  class: ["classes", "batch", "batches"],
  classes: ["class", "courses"],
  subject: ["subjects", "courses"],
  subjects: ["subject", "courses"],
  course: ["courses"],
  program: ["courses", "programs"],
  programs: ["courses"],
  tutor: ["instructors", "taught", "teachers"],
  teacher: ["instructors", "taught"],
  teachers: ["instructors", "taught"],
  faculty: ["instructors", "taught"],
  zoom: ["online"],
  remote: ["online"],
  virtual: ["online"],
  offline: ["in-person", "campus"],
  physical: ["in-person", "campus"],
  address: ["located", "campus"],
  where: ["located", "campus"],
  location: ["located", "campus"],
  contact: ["call", "email", "phone"],
  phone: ["call", "contact"],
  email: ["contact", "updates"],
  absent: ["misses", "miss"],
  missed: ["misses", "miss"],
  miss: ["misses"],
  makeup: ["catch-up", "clinic"],
  exam: ["diagnostic", "test"],
  entrance: ["admission", "diagnostic"],
  book: ["textbooks", "booklets"],
  books: ["textbooks", "booklets"],
  notes: ["worksheets", "materials"],
  mock: ["quizzes", "tests"],
  parents: ["parent", "progress", "updates"],
  report: ["summary", "updates"],
  size: ["students", "capped"]
};

/**
 * Strip angle brackets and surrounding whitespace from user input.
 */
function cleanInput(value) {
  return typeof value === "string" ? value.replace(/[<>]/g, "").trim() : "";
}

/**
 * Check whether an environment variable holds a real value (not empty or an example placeholder).
 */
function isConfiguredValue(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !/^your_.*_here$/i.test(trimmed) && !/^replace_with_/i.test(trimmed);
}

/**
 * Validate and sanitize incoming student inquiry payload.
 */
function validateInquiry(rawBody) {
  const source =
    rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? rawBody.body && typeof rawBody.body === "object"
        ? rawBody.body
        : rawBody
      : {};

  const name = cleanInput(source.name);
  const contact = cleanInput(source.contact);
  const question = cleanInput(source.question);

  let isValid = true;
  let errorMessage = "";

  if (!name || name.length < 2) {
    isValid = false;
    errorMessage = "Please enter your name (at least 2 characters).";
  } else if (name.length > 80) {
    isValid = false;
    errorMessage = "Name is too long (maximum 80 characters).";
  } else if (!contact || contact.length < 5) {
    isValid = false;
    errorMessage = "Please provide a valid email or phone number.";
  } else if (contact.length > 100) {
    isValid = false;
    errorMessage = "Contact info is too long (maximum 100 characters).";
  } else if (!question || question.length < 3) {
    isValid = false;
    errorMessage = "Please type a question before submitting.";
  } else if (question.length > 500) {
    isValid = false;
    errorMessage = "Your question is too long (maximum 500 characters).";
  }

  return {
    isValid,
    errorMessage,
    name,
    contact,
    question,
    timestamp: new Date().toISOString()
  };
}

/**
 * Return the loaded FAQ entries.
 */
function getFaqs() {
  return Array.isArray(faqData && faqData.faqs) ? faqData.faqs : [];
}

/**
 * Tokenize text for local FAQ matching with optional domain synonyms.
 */
function tokenize(text, expandSynonyms = false) {
  const rawTokens = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));

  if (!expandSynonyms) {
    return new Set(rawTokens);
  }

  const expanded = new Set(rawTokens);
  for (const tok of rawTokens) {
    const syns = SYNONYM_MAP[tok];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return expanded;
}

/**
 * Built-in zero-key FAQ matcher so demos work cleanly even without external AI keys.
 */
function matchFaqLocally(question, faqs) {
  const rawTokens = Array.from(tokenize(question, false));
  if (rawTokens.length === 0) {
    return {
      found: false,
      matchedFaqId: null,
      answer: FALLBACK_REPLY,
      status: "Needs follow-up"
    };
  }

  let bestFaq = null;
  let bestScore = 0;

  for (const faq of faqs) {
    const titleTokens = tokenize(`${faq.category} ${faq.question}`, false);
    const answerTokens = tokenize(faq.answer, false);

    let score = 0;
    for (const tok of rawTokens) {
      const candidates = SYNONYM_MAP[tok] ? [tok, ...SYNONYM_MAP[tok]] : [tok];
      if (candidates.some((c) => titleTokens.has(c))) {
        score += 3;
      } else if (candidates.some((c) => answerTokens.has(c))) {
        score += 1.5;
      }
    }

    // Specific boost for grade-number fee inquiries like "Grade 9"
    if (/grade\s*\d+/i.test(question) && faq.id === "FAQ-04") {
      score += 2;
    }

    if (score > bestScore) {
      bestScore = score;
      bestFaq = faq;
    }
  }

  if (bestFaq && bestScore >= 4.5) {
    return {
      found: true,
      matchedFaqId: bestFaq.id,
      answer: bestFaq.answer,
      status: "Answered"
    };
  }

  return {
    found: false,
    matchedFaqId: null,
    answer: FALLBACK_REPLY,
    status: "Needs follow-up"
  };
}

/**
 * Build grounded system and user prompts from FAQ items.
 */
function buildPrompts(faqs, question) {
  const faqText = faqs
    .map((item) => `[${item.id}] (${item.category}) Q: ${item.question} | A: ${item.answer}`)
    .join("\n");

  const systemPrompt = [
    "You are the student inquiry assistant for Northbridge Prep Center (a fictional demo coaching center).",
    "Answer the student question using ONLY the FAQ list provided by the user.",
    "Do NOT guess, invent, or assume any prices, timings, policies, or details not explicitly written in the FAQ.",
    'If the FAQ does not directly answer the question, set "found" to false and "matched_faq_id" to null.',
    "Return ONLY a valid JSON object with exactly these keys:",
    '{"found": boolean, "matched_faq_id": string or null, "answer": string}',
    "Keep answers polite, concise (2-3 sentences), and accurate."
  ].join(" ");

  const userPrompt = `FAQ DATA:\n${faqText}\n\nSTUDENT QUESTION:\n${question}`;

  return { systemPrompt, userPrompt };
}

/**
 * Extract a JSON object from an LLM response string, tolerating markdown code fences.
 */
function extractJsonObject(rawText) {
  if (typeof rawText !== "string") return null;
  const cleaned = rawText.replace(/```json|```/gi, "").trim();
  if (!cleaned) return null;

  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch (_) {
      return null;
    }
  }
}

/**
 * Parse and validate the structured AI response against known FAQ IDs.
 */
function parseAiResponse(rawText, faqs) {
  const obj = extractJsonObject(rawText);
  const validIds = new Set(faqs.map((item) => item.id));

  if (
    obj &&
    typeof obj.found === "boolean" &&
    typeof obj.answer === "string" &&
    obj.answer.trim().length > 0
  ) {
    if (obj.found) {
      const matchedFaqId =
        typeof obj.matched_faq_id === "string" && validIds.has(obj.matched_faq_id.trim())
          ? obj.matched_faq_id.trim()
          : null;

      return {
        found: true,
        matchedFaqId,
        answer: obj.answer.trim(),
        status: "Answered"
      };
    }
  }

  return {
    found: false,
    matchedFaqId: null,
    answer: FALLBACK_REPLY,
    status: "Needs follow-up"
  };
}

/**
 * Call Google Gemini GenerateContent API (free tier via Google AI Studio).
 */
async function callGemini({ apiKey, model, systemPrompt, userPrompt, fetchImpl = fetch }) {
  const selectedModel = model || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    selectedModel
  )}:generateContent`;

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 600,
        responseMimeType: "application/json"
      }
    }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Gemini upstream failed with status ${response.status}`);
  }

  const data = await response.json();
  const parts =
    data &&
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    Array.isArray(data.candidates[0].content.parts)
      ? data.candidates[0].content.parts
      : [];

  return parts.map((p) => (typeof p.text === "string" ? p.text : "")).join("");
}

/**
 * Call OpenRouter Chat Completions API (supports free :free models).
 */
async function callOpenRouter({ apiKey, model, systemPrompt, userPrompt, fetchImpl = fetch }) {
  const response = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "X-Title": "AdmitDesk Student Inquiry Assistant"
    },
    body: JSON.stringify({
      model: model || DEFAULT_OPENROUTER_MODEL,
      temperature: 0.1,
      max_tokens: 600,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`OpenRouter upstream failed with status ${response.status}`);
  }

  const data = await response.json();
  return data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content || ""
    : "";
}

/**
 * Call Groq Chat Completions API.
 */
async function callGroq({ apiKey, model, systemPrompt, userPrompt, fetchImpl = fetch }) {
  const response = await fetchImpl("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: model || DEFAULT_GROQ_MODEL,
      temperature: 0.1,
      max_tokens: 600,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Groq upstream failed with status ${response.status}`);
  }

  const data = await response.json();
  return data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content || ""
    : "";
}

/**
 * Resolve configured cloud AI providers in priority order.
 * Priority: AI_PROVIDER preference, then Gemini -> OpenRouter -> Groq.
 */
function resolveProviders(env = process.env) {
  const preferred = typeof env.AI_PROVIDER === "string" ? env.AI_PROVIDER.trim().toLowerCase() : "";
  if (preferred === "local") {
    return [];
  }

  const candidates = [];

  if (isConfiguredValue(env.GEMINI_API_KEY)) {
    candidates.push({
      name: "gemini",
      apiKey: env.GEMINI_API_KEY.trim(),
      model: isConfiguredValue(env.GEMINI_MODEL) ? env.GEMINI_MODEL.trim() : DEFAULT_GEMINI_MODEL,
      invoke: callGemini
    });
  }

  if (isConfiguredValue(env.OPENROUTER_API_KEY)) {
    candidates.push({
      name: "openrouter",
      apiKey: env.OPENROUTER_API_KEY.trim(),
      model: isConfiguredValue(env.OPENROUTER_MODEL)
        ? env.OPENROUTER_MODEL.trim()
        : DEFAULT_OPENROUTER_MODEL,
      invoke: callOpenRouter
    });
  }

  if (isConfiguredValue(env.GROQ_API_KEY)) {
    candidates.push({
      name: "groq",
      apiKey: env.GROQ_API_KEY.trim(),
      model: isConfiguredValue(env.GROQ_MODEL) ? env.GROQ_MODEL.trim() : DEFAULT_GROQ_MODEL,
      invoke: callGroq
    });
  }

  if (!preferred || preferred === "auto") {
    return candidates;
  }

  const primary = candidates.filter((p) => p.name === preferred);
  const rest = candidates.filter((p) => p.name !== preferred);
  return [...primary, ...rest];
}

/**
 * Append a processed inquiry to Google Sheets via an optional Apps Script Web App URL.
 * Non-fatal: logging issues never discard a valid AI answer.
 */
async function logToGoogleSheets(entry, webhookUrl, fetchImpl = fetch) {
  if (!isConfiguredValue(webhookUrl)) {
    return { logged: false, skipped: true };
  }

  try {
    const response = await fetchImpl(webhookUrl.trim(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
      signal: AbortSignal.timeout(6000)
    });

    return { logged: response.ok, skipped: false };
  } catch (_) {
    return { logged: false, skipped: false };
  }
}

/**
 * End-to-end handler for student inquiry submissions.
 */
async function handleInquiry(rawBody, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;

  const validation = validateInquiry(rawBody);
  if (!validation.isValid) {
    return {
      statusCode: 400,
      payload: { ok: false, error: validation.errorMessage }
    };
  }

  const faqs = getFaqs();
  const providers = resolveProviders(env);

  let parsed = null;
  let usedProvider = null;

  if (providers.length === 0) {
    // Zero-key mode: use built-in deterministic FAQ matcher so demos always work smoothly
    parsed = matchFaqLocally(validation.question, faqs);
    usedProvider = "local-faq";
  } else {
    const { systemPrompt, userPrompt } = buildPrompts(faqs, validation.question);
    let rawAiContent = null;

    for (const provider of providers) {
      try {
        rawAiContent = await provider.invoke({
          apiKey: provider.apiKey,
          model: provider.model,
          systemPrompt,
          userPrompt,
          fetchImpl
        });
        usedProvider = provider.name;
        break;
      } catch (err) {
        console.error(`[inquiry] ${provider.name} request failed:`, err.message);
      }
    }

    if (rawAiContent === null) {
      if (String(env.LOCAL_FALLBACK_ON_ERROR || "").toLowerCase() === "true") {
        parsed = matchFaqLocally(validation.question, faqs);
        usedProvider = "local-faq";
      } else {
        return {
          statusCode: 502,
          payload: { ok: false, error: SYSTEM_ERROR_REPLY }
        };
      }
    } else {
      parsed = parseAiResponse(rawAiContent, faqs);
    }
  }

  const sheetResult = await logToGoogleSheets(
    {
      timestamp: validation.timestamp,
      name: validation.name,
      contact: validation.contact,
      question: validation.question,
      answer: parsed.answer,
      status: parsed.status,
      matched_faq_id: parsed.matchedFaqId
    },
    env.GOOGLE_APPS_SCRIPT_WEBHOOK_URL,
    fetchImpl
  );

  return {
    statusCode: 200,
    payload: {
      ok: true,
      answer: parsed.answer,
      status: parsed.status,
      matched_faq_id: parsed.matchedFaqId,
      provider: usedProvider,
      logged: sheetResult.logged,
      timestamp: validation.timestamp
    }
  };
}

/**
 * Return safe health status metadata without exposing secrets.
 */
function getHealthStatus(env = process.env) {
  const providers = resolveProviders(env);
  const aiConfigured = providers.length > 0;
  return {
    ok: true,
    mode: aiConfigured ? "cloud-ai" : "local-faq",
    aiConfigured,
    primaryProvider: providers[0] ? providers[0].name : "local-faq",
    availableProviders: providers.map((p) => p.name),
    localFaqFallbackReady: true,
    faqCount: getFaqs().length,
    sheetsLoggingConfigured: isConfiguredValue(env.GOOGLE_APPS_SCRIPT_WEBHOOK_URL)
  };
}

module.exports = {
  FALLBACK_REPLY,
  SYSTEM_ERROR_REPLY,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_GROQ_MODEL,
  cleanInput,
  isConfiguredValue,
  validateInquiry,
  getFaqs,
  matchFaqLocally,
  buildPrompts,
  extractJsonObject,
  parseAiResponse,
  callGemini,
  callOpenRouter,
  callGroq,
  resolveProviders,
  logToGoogleSheets,
  handleInquiry,
  getHealthStatus
};
