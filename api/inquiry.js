"use strict";

const { handleInquiry } = require("../lib/inquiry-service");

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

module.exports = async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed. Use POST." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = body.trim() ? JSON.parse(body) : {};
    } catch (_) {
      return res.status(400).json({ ok: false, error: "Invalid JSON request body." });
    }
  }

  const result = await handleInquiry(body);
  return res.status(result.statusCode).json(result.payload);
};
