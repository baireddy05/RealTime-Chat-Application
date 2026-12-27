// Helper to prevent Server-Side Request Forgery (SSRF)
export const isSafeUrl = (rawUrl) => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    const hostname = parsed.hostname.toLowerCase();

    // Disallow localhost and internal domain names
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      return false;
    }

    // Disallow non-standard ports to prevent port scanning internal services
    if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
      return false;
    }

    // Disallow IPv4 loopback, private ranges, link-local / cloud metadata
    const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
    const match = hostname.match(ipv4Regex);
    if (match) {
      const o1 = Number(match[1]);
      const o2 = Number(match[2]);
      const o3 = Number(match[3]);
      const o4 = Number(match[4]);
      if (o1 > 255 || o2 > 255 || o3 > 255 || o4 > 255) return false;
      if (o1 === 127 || o1 === 0) return false; // 127.0.0.0/8, 0.0.0.0
      if (o1 === 10) return false; // 10.0.0.0/8
      if (o1 === 169 && o2 === 254) return false; // 169.254.0.0/16 (Cloud metadata)
      if (o1 === 172 && o2 >= 16 && o2 <= 31) return false; // 172.16.0.0/12
      if (o1 === 192 && o2 === 168) return false; // 192.168.0.0/16
      if (o1 >= 224) return false; // Multicast / reserved
    }

    // Disallow IPv6 loopback / private addresses
    if (hostname.includes(":") || hostname === "[::1]" || hostname === "::1") {
      return false;
    }

    return true;
  } catch {
    return false;
  }
};
