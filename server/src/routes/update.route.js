import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { io } from "../lib/socket.js";
import { notifyAppUpdate } from "../lib/notify.js";

const router = express.Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPDATES_ROOT = path.resolve(__dirname, "../../updates");
const MANIFEST_PATH = path.join(UPDATES_ROOT, "manifest.json");
const BUNDLES_DIR = path.join(UPDATES_ROOT, "bundles");
const APK_DIR = path.join(UPDATES_ROOT, "apk");

// Ensure storage directories exist cleanly
for (const dir of [UPDATES_ROOT, BUNDLES_DIR, APK_DIR]) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
}

const BUNDLE_NAME_RE = /^web-[a-zA-Z0-9._-]+\.zip$/;
const APK_NAME_RE = /^[a-zA-Z0-9._-]+\.apk$/;

function readManifest() {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) {
      return { web: null, apk: null };
    }
    const raw = fs.readFileSync(MANIFEST_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      web: parsed?.web && typeof parsed.web === "object" ? parsed.web : null,
      apk: parsed?.apk && typeof parsed.apk === "object" ? parsed.apk : null,
    };
  } catch (err) {
    console.error("[Updates] Failed reading manifest.json:", err.message);
    return { web: null, apk: null };
  }
}

function isAuthorizedPublish(req) {
  const configured = process.env.UPDATE_PUBLISH_SECRET;
  if (!configured) return { ok: false, reason: "unconfigured" };

  let supplied = req.headers["x-update-secret"];
  if (!supplied && typeof req.headers.authorization === "string") {
    const m = req.headers.authorization.match(/^Bearer\s+(.+)$/i);
    if (m) supplied = m[1];
  }
  if (typeof supplied !== "string" || !supplied) {
    return { ok: false, reason: "unauthorized" };
  }

  const a = Buffer.from(configured, "utf8");
  const b = Buffer.from(supplied, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "unauthorized" };
  }
  return { ok: true };
}

function streamSafeArtifact(baseDir, nameRegex, contentType) {
  return (req, res) => {
    const filename = String(req.params.filename || "");
    if (!nameRegex.test(filename)) {
      return res.status(400).json({ error: "Invalid artifact filename" });
    }

    const resolved = path.resolve(baseDir, filename);
    if (!resolved.startsWith(baseDir + path.sep)) {
      return res.status(400).json({ error: "Invalid artifact path" });
    }

    let stat;
    try {
      stat = fs.statSync(resolved);
    } catch {
      return res.status(404).json({ error: "Artifact not found" });
    }
    if (!stat.isFile()) {
      return res.status(404).json({ error: "Artifact not found" });
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(stat.size));
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "public, max-age=86400");

    const stream = fs.createReadStream(resolved);
    stream.on("error", (err) => {
      console.error("[Updates] Stream error:", err.message);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed reading artifact" });
      } else {
        res.destroy(err);
      }
    });
    stream.pipe(res);
  };
}

// GET /api/updates/manifest — public manifest checked by web + Android clients
router.get("/manifest", (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const manifest = readManifest();
  res.json({ ok: true, ...manifest });
});

// GET /api/updates/bundles/:filename — OTA web bundle zips
router.get("/bundles/:filename", streamSafeArtifact(BUNDLES_DIR, BUNDLE_NAME_RE, "application/zip"));

// GET /api/updates/apk/:filename — Native Android APK downloads
router.get(
  "/apk/:filename",
  streamSafeArtifact(APK_DIR, APK_NAME_RE, "application/vnd.android.package-archive")
);

// POST /api/updates/announce — Admin trigger after uploading new artifacts;
// pushes Socket.io alert to connected users AND push notifications to all subscribed devices.
router.post("/announce", async (req, res) => {
  const auth = isAuthorizedPublish(req);
  if (!auth.ok) {
    if (auth.reason === "unconfigured") {
      return res.status(503).json({ error: "UPDATE_PUBLISH_SECRET is not configured" });
    }
    return res.status(401).json({ error: "Unauthorized" });
  }

  const manifest = readManifest();
  io.emit("app:update-available", manifest);

  const shouldPush = req.body?.sendPush !== false;
  const push = shouldPush ? await notifyAppUpdate(manifest) : { skipped: true };
  res.json({ ok: true, announced: true, push, manifest });
});

export default router;

