// The APK uses three numeric parts. OTA releases add a fourth revision.
export function isNewerBundle(version, ...installed) {
  const valid = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
  if (!valid.test(version)) return false;
  const parts = version.split(".").map(Number);
  return installed.every(current => {
    if (!current) return true;
    if (!valid.test(current)) return false;
    const other = current.split(".").map(Number);
    for (let i = 0; i < 4; i++) {
      const diff = (parts[i] ?? 0) - (other[i] ?? 0);
      if (diff) return diff > 0;
    }
    return false;
  });
}
