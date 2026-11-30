export const DEFAULT_BIO = "Hey there! I am using PulseChat.";

const LEGACY_DEFAULT_BIOS = new Set([
  "Hey there! I am using RealTime Chat.",
  "Hey there! I am using RealTime Chat",
  "Hey there! I am using Pulse.",
  "Hey there! I am using Pulse",
]);

/**
 * Maps legacy app-name default bios to the current PulseChat default while
 * preserving custom user-authored bios and intentionally blank values.
 */
export const normalizeLegacyBio = (bio) => {
  if (typeof bio !== "string") return bio;
  const trimmed = bio.trim();
  return LEGACY_DEFAULT_BIOS.has(trimmed) ? DEFAULT_BIO : bio;
};

/**
 * Returns the normalized bio or falls back to DEFAULT_BIO when unset/blank.
 */
export const getBioOrDefault = (bio) => {
  const normalized = normalizeLegacyBio(bio);
  return typeof normalized === "string" && normalized.trim() ? normalized : DEFAULT_BIO;
};
