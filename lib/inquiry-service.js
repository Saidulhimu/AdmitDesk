"use strict";

const faqData = require("../data/faq.json");

const FALLBACK_REPLY =
  "Thank you for reaching out. I do not have exact information on that in our FAQ, so a staff member from Northbridge Prep Center will follow up with you shortly.";

const SYSTEM_ERROR_REPLY =
  "Sorry, our inquiry system is temporarily unavailable. Please try again shortly or email admissions@northbridgeprep.example.";

const DEFAULT_GROQ_MODEL = "llama-3.1-8b-instant";
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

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
 * Call Google Gemini GenerateContent API (free tier supported).
 */
async function callGemini({ apiKey, model, systemPrompt, userPrompt, fetchImpl = fetch }) {
  const selectedModel = model || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    selectedModel
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
 * Resolve configured AI providers in priority order.
 */
function resolveProviders(env = process.env) {
  const preferred = typeof env.AI_PROVIDER === "string" ? env.AI_PROVIDER.trim().toLowerCase() : "";
  const providers = [];

  const groqAvailable = isConfiguredValue(env.GROQ_API_KEY);
  const geminiAvailable = isConfiguredValue(env.GEMINI_API_KEY);

  const groqEntry = groqAvailable
    ? {
        name: "groq",
        apiKey: env.GROQ_API_KEY.trim(),
        model: isConfiguredValue(env.GROQ_MODEL) ? env.GROQ_MODEL.trim() : DEFAULT_GROQ_MODEL,
        invoke: callGroq
      }
    : null;

  const geminiEntry = geminiAvailable
    ? {
        name: "gemini",
        apiKey: env.GEMINI_API_KEY.trim(),
        model: isConfiguredValue(env.GEMINI_MODEL) ? env.GEMINI_MODEL.trim() : DEFAULT_GEMINI_MODEL,
        invoke: callGemini
      }
    : null;

  if (preferred === "gemini") {
    if (geminiEntry) providers.push(geminiEntry);
    if (groqEntry) providers.push(groqEntry);
  } else {
    if (groqEntry) providers.push(groqEntry);
    if (geminiEntry) providers.push(geminiEntry);
  }

  return providers;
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

  const providers = resolveProviders(env);
  if (providers.length === 0) {
    return {
      statusCode: 503,
      payload: {
        ok: false,
        error:
          "AI service is not configured yet. Add GROQ_API_KEY or GEMINI_API_KEY to your environment variables."
      }
    };
  }

  const faqs = getFaqs();
  const { systemPrompt, userPrompt } = buildPrompts(faqs, validation.question);

  let rawAiContent = null;
  let usedProvider = null;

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
    return {
      statusCode: 502,
      payload: { ok: false, error: SYSTEM_ERROR_REPLY }
    };
  }

  const parsed = parseAiResponse(rawAiContent, faqs);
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
  return {
    ok: true,
    aiConfigured: providers.length > 0,
    primaryProvider: providers[0] ? providers[0].name : null,
    availableProviders: providers.map((p) => p.name),
    faqCount: getFaqs().length,
    sheetsLoggingConfigured: isConfiguredValue(env.GOOGLE_APPS_SCRIPT_WEBHOOK_URL)
  };
}

module.exports = {
  FALLBACK_REPLY,
  SYSTEM_ERROR_REPLY,
  DEFAULT_GROQ_MODEL,
  DEFAULT_GEMINI_MODEL,
  cleanInput,
  isConfiguredValue,
  validateInquiry,
  getFaqs,
  buildPrompts,
  extractJsonObject,
  parseAiResponse,
  callGroq,
  callGemini,
  resolveProviders,
  logToGoogleSheets,
  handleInquiry,
  getHealthStatus
};
