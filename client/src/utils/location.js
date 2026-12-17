// Location utilities: Web Mercator tile calculation, reverse geocoding cache, and map URL helpers.

let lastLookup;

export function validPoint(lat, lng) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180;
}

// Web Mercator in CSS pixels. Wrap longitude, but never request tiles beyond the poles.
export function getMapView(lat, lng, zoom, width, height, offset) {
  const n = 2 ** zoom;
  const radians = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
  const x = (lng + 180) / 360 * n * 256;
  const y = (1 - Math.asinh(Math.tan(radians)) / Math.PI) * n * 128;
  const left = Math.round(x - width / 2 - offset.x);
  const top = Math.round(Math.max(0, Math.min(y - height / 2 - offset.y, n * 256 - height)));
  const tiles = [];
  for (let col = Math.floor(left / 256); col * 256 < left + width; col++) {
    for (let row = Math.floor(top / 256); row * 256 < top + height; row++) {
      const url = 'https://tile.openstreetmap.org/' + zoom + '/' + ((col % n + n) % n) + '/' + row + '.png';
      tiles.push({ url, left: col * 256 - left, top: row * 256 - top });
    }
  }
  return { tiles, x: x - left, y: y - top, metersPerPixel: 40075016.686 * Math.cos(radians) / (256 * n) };
}

/**
 * Format a single coordinate with cardinal direction
 */
export function formatCoordinate(val, type) {
  const num = Number(val);
  if (!Number.isFinite(num)) return "";
  const abs = Math.abs(num).toFixed(4);
  if (type === "lat") {
    return `${abs}° ${num >= 0 ? "N" : "S"}`;
  }
  return `${abs}° ${num >= 0 ? "E" : "W"}`;
}

/**
 * Format lat/lng pair into readable text e.g. "17.4435° N, 78.3772° E"
 */
export function formatCoordinatesPair(lat, lng) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return "Unknown location";
  return `${formatCoordinate(numLat, "lat")}, ${formatCoordinate(numLng, "lng")}`;
}

// Only an explicit lookup shares a rounded point with the address provider.
// Keep the most recent result in memory, without storing a location history.
export async function reverseGeocode(lat, lng) {
  if (!validPoint(lat, lng)) return {};
  const key = "lat=" + lat.toFixed(4) + "&lon=" + lng.toFixed(4);
  if (lastLookup?.key === key) return lastLookup.place;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&${key}&zoom=18&addressdetails=1`,
      {
        signal: controller.signal,
        headers: {
          Accept: "application/json",
        },
      }
    );

    if (!res.ok) return {};

    const data = await res.json();
    const addr = data.address || {};

    // Primary place name: landmark, building, shop, amenity, or road/suburb
    const primaryName =
      addr.amenity ||
      addr.building ||
      addr.shop ||
      addr.tourism ||
      addr.leisure ||
      addr.office ||
      addr.historic ||
      addr.road ||
      addr.suburb ||
      addr.neighbourhood ||
      data.name ||
      addr.city || addr.town || addr.village;
    if (!primaryName) return {};

    // Secondary line: suburb/locality, city/town, state
    const localityParts = [
      addr.suburb || addr.neighbourhood,
      addr.city || addr.town || addr.village || addr.county,
      addr.state,
    ]
      .filter(Boolean)
      .filter((item, idx, arr) => arr.indexOf(item) === idx && item !== primaryName);

    const subtitle = localityParts.join(", ") || addr.country || formatCoordinatesPair(lat, lng);
    const place = { name: primaryName, subtitle };
    lastLookup = { key, place };
    return place;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Navigation & external map link generators
 */
export function getGoogleMapsUrl(lat, lng) {
  return `https://www.google.com/maps/search/?api=1&query=${Number(lat)},${Number(lng)}`;
}

export function getGoogleDirectionsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat)},${Number(lng)}`;
}

export function getAppleMapsUrl(lat, lng, label = "Shared Location") {
  return `https://maps.apple.com/?ll=${Number(lat)},${Number(lng)}&q=${encodeURIComponent(label)}`;
}
