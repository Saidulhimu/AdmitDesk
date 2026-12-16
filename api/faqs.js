"use strict";

const { getFaqs } = require("../lib/inquiry-service");

module.exports = function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "public, max-age=300");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed. Use GET." });
  }

  return res.status(200).json({
    ok: true,
    organization: "Northbridge Prep Center",
    brand: "AdmitDesk",
    faqs: getFaqs()
  });
};
