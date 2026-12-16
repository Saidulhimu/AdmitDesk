"use strict";

const faqData = require("../data/faq.json");

const FALLBACK_REPLY =
  "Thank you for reaching out. I do not have exact information on that in our FAQ, so a staff member from Northbridge Prep Center will follow up with you shortly.";

const SYSTEM_ERROR_REPLY =
  "Sorry, our inquiry system is temporarily unavailable. Please try again shortly or email admissions@northbridgeprep.example.";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_OPENROUTER_MODEL = "meta-llama/llama-3.3-70b-instruct:free";
const DEFAULT_GROQ_MODEL = "llama-3.1-8b-instant";

const VALID_INTENTS = new Set(["faq", "greeting", "general_inquiry", "out_of_scope"]);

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

const DEFAULT_SUGGESTIONS = [
  "What is the monthly tuition fee for Grade 9?",
  "Can a student attend a free demo class?",
  "What are your class days and timings?"
];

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
 * Sanitize optional recent conversation history for multi-turn context.
 */
function sanitizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .slice(-6)
    .map((turn) => {
      if (!turn || typeof turn !== "object") return null;
      const role = turn.role === "assistant" ? "assistant" : turn.role === "user" ? "user" : null;
      const text = cleanInput(turn.text).slice(0, 500);
      if (!role || !text) return null;
      return { role, text };
    })
    .filter(Boolean);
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
  const history = sanitizeHistory(source.history);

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
  } else if (!question || question.length < 2) {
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
    history,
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
 * Detect common conversational greetings, thanks, and broad info requests.
 */
function detectConversationalIntent(question) {
  const normalized = String(question || "")
    .toLowerCase()
    .replace(/[!.,?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (
    /^(hi|hello|hey|hii+|assalamu ?alaikum|salam|good morning|good afternoon|good evening|how are you|whats up|what s up|howdy|greetings)$/.test(
      normalized
    ) ||
    /^(thanks|thank you|thx|ok thanks|okay thanks|bye|goodbye)$/.test(normalized)
  ) {
    return "greeting";
  }

  if (
    /^(i want to know (some )?(info|information|details)|want to know more|tell me about (your|this) (center|school|coaching|institute|academy|programs)|can you help me|i need (some )?(help|info|information)|what (can you|do you) (do|help with)|how does this work|give me an overview)$/.test(
      normalized
    )
  ) {
    return "general_inquiry";
  }

  return null;
}

/**
 * Build a warm, helpful response for greetings or general exploratory questions.
 */
function buildConversationalResult(intent, studentName, question) {
  const firstName = studentName ? studentName.split(/\s+/)[0] : "there";
  const lower = String(question || "").toLowerCase();

  if (intent === "greeting") {
    if (/(thank|thx|bye|goodbye)/.test(lower)) {
      return {
        intent: "greeting",
        found: true,
        matchedFaqId: null,
        answer: `You're very welcome, ${firstName}! If you need anything else about Northbridge Prep Center's courses, tuition, schedules, or trial classes, feel free to ask anytime.`,
        status: "Greeting",
        suggestions: DEFAULT_SUGGESTIONS
      };
    }

    return {
      intent: "greeting",
      found: true,
      matchedFaqId: null,
      answer: `Hello ${firstName}! Welcome to AdmitDesk for Northbridge Prep Center. I can help you with our Grades 6–12 & SAT/IELTS programs, monthly tuition fees, class schedules, free 45-minute trial classes, and sibling discounts. What would you like to know first?`,
      status: "Greeting",
      suggestions: DEFAULT_SUGGESTIONS
    };
  }

  return {
    intent: "general_inquiry",
    found: true,
    matchedFaqId: null,
    answer: `Happy to help, ${firstName}! Northbridge Prep Center offers small-group tutoring (max 12 students) for Grades 6–12 in Math, English, Physics, Chemistry, Biology, plus SAT and IELTS prep—available both on-campus and live online via Zoom. Every new student also gets one free 45-minute trial class. Would you like details on fees, batch timings, or enrollment?`,
    status: "Answered",
    suggestions: DEFAULT_SUGGESTIONS
  };
}

/**
 * Built-in zero-key FAQ matcher so demos work cleanly even without external AI keys.
 */
function matchFaqLocally(question, faqs, studentName = "") {
  const convIntent = detectConversationalIntent(question);
  if (convIntent) {
    return buildConversationalResult(convIntent, studentName, question);
  }

  const rawTokens = Array.from(tokenize(question, false));
  if (rawTokens.length === 0) {
    return {
      intent: "out_of_scope",
      found: false,
      matchedFaqId: null,
      answer: FALLBACK_REPLY,
      status: "Needs follow-up",
      suggestions: DEFAULT_SUGGESTIONS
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
      intent: "faq",
      found: true,
      matchedFaqId: bestFaq.id,
      answer: bestFaq.answer,
      status: "Answered",
      suggestions: []
    };
  }

  return {
    intent: "out_of_scope",
    found: false,
    matchedFaqId: null,
    answer: FALLBACK_REPLY,
    status: "Needs follow-up",
    suggestions: DEFAULT_SUGGESTIONS
  };
}

/**
 * Build grounded system and user prompts supporting formal conversation, general inquiries, and strict FAQs.
 */
function buildPrompts(faqs, question, options = {}) {
  const studentName = options.studentName || "";
  const history = Array.isArray(options.history) ? options.history : [];

  const faqText = faqs
    .map((item) => `[${item.id}] (${item.category}) Q: ${item.question} | A: ${item.answer}`)
    .join("\n");

  const systemPrompt = [
    "You are AdmitDesk, the polite, warm, and professional admissions advisor for Northbridge Prep Center (a demo coaching center).",
    "Classify the user's message into one of four intents:",
    '1) "greeting": greetings (hello, hi, assalamu alaikum, good morning), thanks, or small talk -> greet the user warmly by first name if provided, briefly welcome them to Northbridge Prep Center, and invite them to ask about courses, fees, schedules, or trial classes. Set "found": true, "matched_faq_id": null.',
    '2) "general_inquiry": broad requests like "I want to know some information", "tell me about your center", or "how can you help?" -> give a helpful, concise overview using ONLY verified facts from the FAQ (Grades 6-12 & SAT/IELTS, max 12/batch, online Zoom & campus, free 45-min trial) and offer next questions. Set "found": true, "matched_faq_id": null.',
    '3) "faq": a specific question answered by the FAQ list below -> answer accurately using ONLY the FAQ facts (2-3 polite sentences). Never invent prices, timings, or policies. Set "found": true and "matched_faq_id" to the matching FAQ ID.',
    '4) "out_of_scope": a specific factual question NOT covered in the FAQ (e.g., robotics classes, principal phone number, unstated policies) -> NEVER guess or fabricate details. Set "found": false, "matched_faq_id": null.',
    'Return ONLY a valid JSON object with keys: {"intent": "faq"|"greeting"|"general_inquiry"|"out_of_scope", "found": boolean, "matched_faq_id": string|null, "answer": string, "suggestions": string[]}.',
    "Include 2-3 short, helpful follow-up question strings in suggestions when appropriate."
  ].join(" ");

  const historyBlock =
    history.length > 0
      ? `\nRECENT CONVERSATION:\n${history
          .map((h) => `${h.role === "assistant" ? "Advisor" : "Student"}: ${h.text}`)
          .join("\n")}\n`
      : "";

  const nameLine = studentName ? `STUDENT NAME: ${studentName}\n` : "";
  const userPrompt = `FAQ DATA:\n${faqText}\n${historyBlock}\n${nameLine}CURRENT MESSAGE:\n${question}`;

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
 * Parse and validate the structured AI response against known FAQ IDs and intents.
 */
function parseAiResponse(rawText, faqs) {
  const obj = extractJsonObject(rawText);
  const validIds = new Set(faqs.map((item) => item.id));

  if (obj && typeof obj.answer === "string" && obj.answer.trim().length > 0) {
    const rawIntent = typeof obj.intent === "string" ? obj.intent.trim().toLowerCase() : "";
    const inferredIntent = obj.found === true ? "faq" : "out_of_scope";
    const intent = VALID_INTENTS.has(rawIntent) ? rawIntent : inferredIntent;

    const suggestions = Array.isArray(obj.suggestions)
      ? obj.suggestions
          .map((s) => cleanInput(s))
          .filter((s) => s.length >= 3 && s.length <= 80)
          .slice(0, 3)
      : [];

    if (intent === "greeting") {
      return {
        intent: "greeting",
        found: true,
        matchedFaqId: null,
        answer: obj.answer.trim(),
        status: "Greeting",
        suggestions: suggestions.length > 0 ? suggestions : DEFAULT_SUGGESTIONS
      };
    }

    if (intent === "general_inquiry") {
      return {
        intent: "general_inquiry",
        found: true,
        matchedFaqId: null,
        answer: obj.answer.trim(),
        status: "Answered",
        suggestions: suggestions.length > 0 ? suggestions : DEFAULT_SUGGESTIONS
      };
    }

    if (intent === "faq" && obj.found === true) {
      const matchedFaqId =
        typeof obj.matched_faq_id === "string" && validIds.has(obj.matched_faq_id.trim())
          ? obj.matched_faq_id.trim()
          : null;

      return {
        intent: "faq",
        found: true,
        matchedFaqId,
        answer: obj.answer.trim(),
        status: "Answered",
        suggestions
      };
    }
  }

  return {
    intent: "out_of_scope",
    found: false,
    matchedFaqId: null,
    answer: FALLBACK_REPLY,
    status: "Needs follow-up",
    suggestions: DEFAULT_SUGGESTIONS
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
        temperature: 0.2,
        maxOutputTokens: 700,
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
      temperature: 0.2,
      max_tokens: 700,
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
      temperature: 0.2,
      max_tokens: 700,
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
    parsed = matchFaqLocally(validation.question, faqs, validation.name);
    usedProvider = "local-faq";
  } else {
    const { systemPrompt, userPrompt } = buildPrompts(faqs, validation.question, {
      studentName: validation.name,
      history: validation.history
    });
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
        parsed = matchFaqLocally(validation.question, faqs, validation.name);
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

  // Skip logging pure greetings ("hello", "thanks") so the counselor sheet tracks real inquiries
  const sheetResult =
    parsed.intent === "greeting"
      ? { logged: false, skipped: true }
      : await logToGoogleSheets(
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
      intent: parsed.intent,
      answer: parsed.answer,
      status: parsed.status,
      matched_faq_id: parsed.matchedFaqId,
      suggestions: parsed.suggestions || [],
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
  sanitizeHistory,
  validateInquiry,
  getFaqs,
  detectConversationalIntent,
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
