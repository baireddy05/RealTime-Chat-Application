import { isIPv4 } from "node:net";

export const isOriginAllowed = (origin) => {
  // Allow requests without Origin header (cron jobs, curl, server-to-server, uptime monitors)
  if (!origin) return true;

  const normalized = origin.trim().replace(/\/$/, "");

  // Check explicit CLIENT_URL (supports comma-separated list and trailing slashes)
  if (process.env.CLIENT_URL) {
    const envOrigins = process.env.CLIENT_URL.split(",")
      .map((u) => u.trim().replace(/\/$/, ""))
      .filter(Boolean);
    if (envOrigins.includes(normalized)) return true;
  }

  // Credentialed requests must never trust unrelated preview deployments
  // or public DNS names that merely start with a private network prefix.
  if (["https://pulsechatmessenger.vercel.app", "https://localhost", "capacitor://localhost"].includes(normalized)) return true;
  try {
    const { protocol, hostname, origin: parsedOrigin } = new URL(normalized);
    if (protocol !== "http:" || parsedOrigin !== normalized) return false;
    if (hostname === "localhost" || hostname === "127.0.0.1") return true;
    if (!isIPv4(hostname)) return false;
    const [a, b] = hostname.split(".").map(Number);
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  } catch {
    return false;
  }
};

export const corsOptions = {
  origin: (origin, callback) => {
    // Requests without origin (cron jobs, server-to-server, curl) or allowed origins
    if (!origin || isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      // Use callback(null, false) so browser rejects CORS without crashing Express with 500
      callback(null, false);
    }
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Cookie", "X-Requested-With"],
};
