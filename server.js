"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const inquiryHandler = require("./api/inquiry");
const healthHandler = require("./api/health");
const faqsHandler = require("./api/faqs");

const ROOT_DIR = __dirname;
const WEB_DIR = path.join(ROOT_DIR, "web");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "web", "index.html");
const FAVICON_SVG_PATH = path.join(ROOT_DIR, "web", "favicon.svg");
const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

/**
 * Load key=value pairs from .env into process.env if not already set.
 */
function loadDotEnv(envPath = path.join(ROOT_DIR, ".env")) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

/**
 * Wrap Node's ServerResponse with .status() and .json() helpers.
 */
function wrapResponse(res) {
  if (typeof res.status === "function" && typeof res.json === "function") {
    return res;
  }

  let statusCode = 200;
  return {
    setHeader(name, value) {
      res.setHeader(name, value);
    },
    status(code) {
      statusCode = code;
      res.statusCode = code;
      return this;
    },
    json(data) {
      if (!res.headersSent) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      res.statusCode = statusCode;
      res.end(JSON.stringify(data));
      return this;
    },
    end(body = "") {
      res.statusCode = statusCode;
      res.end(body);
      return this;
    }
  };
}

/**
 * Read request body stream up to MAX_BODY_BYTES.
 */
function readRawBody(req) {
  if (req.body !== undefined) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("BODY_TOO_LARGE"));
        if (typeof req.destroy === "function") req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Unified HTTP request handler compatible with both local Node server and Vercel zero-config runtime.
 */
async function handleRequest(req, res) {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/api/health") {
    return healthHandler(req, wrapResponse(res));
  }

  if (urlPath === "/api/faqs") {
    return faqsHandler(req, wrapResponse(res));
  }

  if (urlPath === "/api/inquiry") {
    if (req.method === "POST") {
      try {
        req.body = await readRawBody(req);
      } catch (err) {
        const code = err.message === "BODY_TOO_LARGE" ? 413 : 400;
        return wrapResponse(res)
          .status(code)
          .json({ ok: false, error: "Request body is invalid or too large." });
      }
    }
    return inquiryHandler(req, wrapResponse(res));
  }

  const targetPath =
    urlPath === "/" || urlPath === "/index.html"
      ? INDEX_HTML_PATH
      : urlPath === "/favicon.svg"
        ? FAVICON_SVG_PATH
        : path.resolve(WEB_DIR, urlPath.replace(/^\/+/, ""));

  if (
    targetPath !== INDEX_HTML_PATH &&
    targetPath !== FAVICON_SVG_PATH &&
    !targetPath.startsWith(WEB_DIR + path.sep)
  ) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }

  return new Promise((resolve) => {
    fs.readFile(targetPath, (err, content) => {
      if (err) {
        res.statusCode = 404;
        res.end("Not found");
        resolve();
        return;
      }
      const ext = path.extname(targetPath).toLowerCase();
      res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
      res.statusCode = 200;
      res.end(content);
      resolve();
    });
  });
}

function createServer() {
  return http.createServer(handleRequest);
}

if (require.main === module) {
  loadDotEnv();
  const port = Number(process.env.PORT) || 5500;
  const server = createServer();
  server.listen(port, () => {
    console.log(`AdmitDesk server running at http://localhost:${port}`);
  });
}

module.exports = handleRequest;
module.exports.loadDotEnv = loadDotEnv;
module.exports.wrapResponse = wrapResponse;
module.exports.createServer = createServer;
