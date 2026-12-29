import { Readable, Transform } from "stream";
import { isSafeUrl } from "../lib/safeUrl.js";

export const proxyDownloadFile = async (req, res) => {
  try {
    const { url, filename } = req.query;

    if (!url || typeof url !== "string") {
      return res.status(400).json({ error: "File URL is required" });
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return res.status(400).json({ error: "Only HTTP and HTTPS protocols are supported" });
    }

    if (!isSafeUrl(url)) {
      return res.status(400).json({ error: "URL is not allowed" });
    }

    let rawFilename = typeof filename === "string" && filename.trim() ? filename.trim() : "document.pdf";
    if (!rawFilename.includes(".") && url.toLowerCase().includes(".pdf")) {
      rawFilename += ".pdf";
    }
    const cleanFilename = rawFilename.replace(/[\r\n"\\/<>:|?*]/g, "_");

    const MAX_REDIRECTS = 3;
    let currentUrl = url;
    let remoteResponse = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isSafeUrl(currentUrl)) {
        return res.status(400).json({ error: "Redirect target not allowed" });
      }
      remoteResponse = await fetch(currentUrl, {
        headers: {
          "User-Agent": "PulseMessenger/1.0 (Windows NT 10.0; Win64; x64)",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });

      if (![301, 302, 303, 307, 308].includes(remoteResponse.status)) {
        break;
      }

      remoteResponse.body?.cancel?.().catch(() => {});
      if (hop === MAX_REDIRECTS) {
        return res.status(400).json({ error: "Too many redirects" });
      }
      const loc = remoteResponse.headers.get("location");
      if (!loc) {
        return res.status(400).json({ error: "Redirect target not allowed" });
      }
      let nextUrl;
      try {
        nextUrl = new URL(loc, currentUrl).toString();
      } catch {
        return res.status(400).json({ error: "Redirect target not allowed" });
      }
      if (!isSafeUrl(nextUrl)) {
        return res.status(400).json({ error: "Redirect target not allowed" });
      }
      currentUrl = nextUrl;
      remoteResponse = null;
    }

    if (!remoteResponse || !remoteResponse.ok) {
      return res.status(502).json({
        error: "Failed to fetch file from source",
      });
    }

    const MAX_PROXY_BYTES = 25 * 1024 * 1024;
    const contentLengthHeader = remoteResponse.headers.get("content-length");
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_PROXY_BYTES) {
      remoteResponse.body?.cancel?.().catch(() => {});
      return res.status(413).json({ error: "File too large to proxy" });
    }

    let contentType = remoteResponse.headers.get("content-type") || "application/octet-stream";
    if (cleanFilename.toLowerCase().endsWith(".pdf")) {
      contentType = "application/pdf";
    }

    const asciiFilename = cleanFilename.replace(/[^\x20-\x7E]/g, "_") || "document";
    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(cleanFilename)}`
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, Content-Length");
    if (contentLengthHeader) {
      res.setHeader("Content-Length", contentLengthHeader);
    }

    if (!remoteResponse.body) {
      return res.end();
    }

    const source = Readable.fromWeb(remoteResponse.body);
    let bytesWritten = 0;
    let aborted = false;

    const cleanup = () => {
      if (aborted) return;
      aborted = true;
      source.destroy();
    };
    req.on?.("close", cleanup);

    const limiter = new Transform({
      transform(chunk, _enc, cb) {
        bytesWritten += chunk.length;
        if (bytesWritten > MAX_PROXY_BYTES) {
          cb(Object.assign(new Error("File too large to proxy"), { code: "LIMIT_EXCEEDED" }));
          return;
        }
        cb(null, chunk);
      },
    });

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        req.removeListener?.("close", cleanup);
        resolve();
      };

      limiter.on("error", (err) => {
        source.destroy();
        if (err?.code === "LIMIT_EXCEEDED" && !res.headersSent) {
          res.status(413).json({ error: "File too large to proxy" });
        } else {
          res.destroy?.(err);
        }
        done();
      });

      source.on("error", (err) => {
        if (!res.headersSent) {
          res.status(502).json({ error: "Failed to download file" });
        } else {
          res.destroy?.(err);
        }
        done();
      });

      limiter.on("data", (chunk) => {
        if (!aborted) res.write(chunk);
      });

      limiter.on("end", () => {
        if (!aborted) res.end();
        done();
      });

      source.pipe(limiter);
    });
    return;
  } catch (error) {
    console.error("Error in proxyDownloadFile:", error.message);
    return res.status(500).json({ error: "Failed to download file" });
  }
};
