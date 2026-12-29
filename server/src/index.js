import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { connectDB } from "./lib/db.js";
import { app, server } from "./lib/socket.js";

import authRoutes from "./routes/auth.route.js";
import chatRoutes from "./routes/chat.route.js";
import uploadRoutes from "./routes/upload.route.js";
import friendRoutes from "./routes/friend.route.js";
import statusRoutes from "./routes/status.route.js";
import callRoutes from "./routes/call.route.js";
import pushRoutes from "./routes/push.route.js";
import updateRoutes from "./routes/update.route.js";
import keyRoutes from "./routes/keys.route.js";

const PORT = process.env.PORT || 5000;

import { corsOptions } from "./lib/corsConfig.js";

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.set("etag", "strong");

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(self)");
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// Keep-Alive & Health Check Endpoints for Cronjobs / Monitoring / Uptime Checkers
// Placed before CORS to ensure external cron services (cron-job.org, UptimeRobot, Render keep-alive)
// always receive 200 OK without any origin or header restrictions.
const healthResponse = (req, res) => {
  const isDbConnected = mongoose.connection.readyState === 1;
  res.status(200).json({
    status: "ok",
    service: "Pulse Chat Backend",
    message: "Pulse Chat API is active and running ⚡",
    uptime: Math.floor(process.uptime()),
    database: isDbConnected ? "connected" : "connecting",
    timestamp: new Date().toISOString(),
  });
};

app.all("/", healthResponse);
app.all(["/health", "/api/health", "/ping"], healthResponse);

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(cors(corsOptions));

app.use("/api/auth", authRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/friends", friendRoutes);
app.use("/api/statuses", statusRoutes);
app.use("/api/calls", callRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/updates", updateRoutes);
app.use("/api/keys", keyRoutes);

const clientErrorLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 500 : 15,
  standardHeaders: true,
  legacyHeaders: false,
});
app.post("/api/client-errors", clientErrorLimiter, (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const clean = (v, max) => String(v ?? "").replace(/[\r\n]+/g, " ").slice(0, max);
  const msg = clean(body.message, 300);
  if (msg) {
    console.error(
      `[ClientError] platform=${clean(body.platform, 32)} ver=${clean(body.version, 32)} path=${clean(body.path, 160)} msg=${JSON.stringify(msg)}`
    );
  }
  res.status(204).end();
});

// Global Error Handler to catch any unhandled route errors gracefully
app.use((err, req, res, next) => {
  console.error("[Server Error]", err.message || err);
  if (res.headersSent) {
    return next(err);
  }
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    status: "error",
    error: status >= 500 ? "InternalError" : err.name || "Error",
    message: status >= 500 ? "An unexpected server error occurred" : err.message || "Request failed",
  });
});

import { startMessageScheduler } from "./lib/messageScheduler.js";

const startServer = async () => {
  try {
    await connectDB();
    startMessageScheduler();
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Server is running on PORT ${PORT}`);
    });
  } catch (err) {
    console.error("[Server] Fatal startup error:", err?.message || err);
    process.exit(1);
  }
};

startServer();
