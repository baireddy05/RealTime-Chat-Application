import { useEffect, useRef, useState } from "react";
import { LocateFixed, MapPin, MapPinOff, Radio, Send, StickyNote } from "lucide-react";
import { useChatStore } from "../store/useChatStore";
import { formatCoordinatesPair, reverseGeocode, validPoint } from "../utils/location";
import MapTilePreview from "./MapTilePreview";
import { LocationSheet, StopSharing } from "./LocationStatus";

const durations = [[15, "15 min"], [60, "1 hour"], [480, "8 hours"]];
const issues = {
  1: "Allow location access in your browser or device settings, then try again.",
  2: "Turn on location services and check your signal.",
  3: "Finding your location took too long. Try again near a window or outside.",
};

export default function LocationPickerModal({ initialMode, recipient, expiresIn, onSend, onClose }) {
  const [mode, setMode] = useState(initialMode);
  const [minutes, setMinutes] = useState(15);
  const [note, setNote] = useState("");
  const [request, setRequest] = useState(0);
  const [fix, setFix] = useState(null);
  const [gpsError, setGpsError] = useState("");
  const [place, setPlace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const session = useChatStore(s => s.liveShare);
  const live = mode === "live";
  const blocked = live && session;
  const capped = expiresIn > 0 && expiresIn < minutes * 60;
  const lifetime = expiresIn % 60 === 0 ? expiresIn / 60 + " min" : expiresIn + " sec";

  useEffect(() => {
    let active = true;
    function fail({ code }) {
      if (active) setGpsError(issues[code] || "Location is unavailable on this device.");
    }
    function receive({ coords, timestamp }) {
      if (!active) return;
      const { latitude: lat, longitude: lng, accuracy } = coords;
      if (!validPoint(lat, lng)) return fail({ code: 2 });
      setFix({ lat, lng, accuracy, timestamp: timestamp || Date.now() });
    }
    // Defer until mounted so Strict Mode can't prompt twice.
    const timer = setTimeout(() => {
      try {
        navigator.geolocation.getCurrentPosition(receive, fail, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      } catch { fail({}); }
    }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [request]);

  function refresh() {
    if (pending.current) return;
    setFix(null);
    setPlace(null);
    setGpsError("");
    setError("");
    setRequest(n => n + 1);
  }

  async function lookup() {
    setPlace({ loading: true, fix });
    const data = await reverseGeocode(fix.lat, fix.lng);
    // A refreshed fix always takes precedence over the previous lookup.
    setPlace(prev => prev?.loading && prev.fix === fix ? data : prev);
  }

  async function send(e) {
    e.preventDefault();
    if (!fix || blocked || pending.current) return;
    if (Date.now() - fix.timestamp > 120000) {
      setError("This pin is over two minutes old. Refresh your location before sending.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    const location = { lat: fix.lat, lng: fix.lng };
    if (!live && place?.name) {
      location.name = place.name;
      location.address = place.subtitle;
    }
    try {
      const result = await onSend({
        location, text: note.trim(),
        ...(live && { liveUntil: new Date(Date.now() + minutes * 60000).toISOString() }),
      });
      if (result?.success) onClose();
      else setError("Couldn’t send your location. Check your connection and try again.");
    } catch {
      setError("Couldn’t send your location. Please try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const accuracy = fix?.accuracy;
  const range = accuracy > 999 ? (accuracy / 1000).toFixed(1) + " km" : Math.ceil(accuracy) + " m";
  const named = place?.name;
  return (
    <LocationSheet title="Share location" subtitle={"With " + recipient} busy={busy}
      onClose={() => { if (!pending.current) onClose(); }}>
      <form onSubmit={send}>
        <div className="geo-body">
          <div className="geo-segments" role="group" aria-label="Location type">
            {["current", "live"].map(value =>
              <button key={value} type="button" aria-pressed={mode === value} disabled={busy}
                onClick={() => { setMode(value); setError(""); }}>
                {value === "live" ? <><Radio size={17} /> Live</> : <><MapPin size={17} /> Current</>}
              </button>)}
          </div>
          <div className="geo-preview">
            {fix ? <MapTilePreview {...fix} isLive={live} interactive onRefresh={refresh} /> :
              <div className="geo-wait" role="status">
                {gpsError ? <MapPinOff size={27} /> : <LocateFixed size={28} />}
                {gpsError || "Finding your location…"}
                {gpsError && <button type="button" onClick={refresh}>Try again</button>}
              </div>}
          </div>
          {fix && <div className="geo-position">
            <div>
              <strong>{!live && named ? place.name : formatCoordinatesPair(fix.lat, fix.lng)}</strong>
              <p>{!live && named ? place.subtitle + " · " : ""}{accuracy > 0 ? "Accuracy ±" + range : "Accuracy unknown"}</p>
            </div>
            {!live && !named && <button className="geo-link" type="button" onClick={lookup}
              title="Look up these coordinates with OpenStreetMap" disabled={place?.loading || busy} aria-label="Look up these coordinates with OpenStreetMap">
              {place?.loading ? "Looking up…" : place ? "Retry address" : "Find address"}
            </button>}
          </div>}
          {blocked ? <div className="geo-existing">
            <p>Already sharing with {session.recipient}</p>
            {session.messageId && <StopSharing messageId={session.messageId} />}
          </div> : live ? <div className="geo-duration">
            <strong>Share for</strong>
            <div role="group" aria-label="Duration">
              {durations.map(([value, label]) => <button key={value} type="button" disabled={busy}
                aria-pressed={minutes === value} onClick={() => setMinutes(value)}>{label}</button>)}
            </div>
            <p>{capped
              ? "Sharing ends when this message disappears in " + lifetime + ". Keep Pulse open for updates."
              : "Keep Pulse open for updates. Stop anytime. The last pin stays with the message."}</p>
          </div> : <p>Send this pin once. It won’t move with you.</p>}
          <label className="geo-note"><StickyNote size={18} />
            <input aria-label="Location note" placeholder="Add a note or landmark" maxLength={300}
              value={note} onChange={e => setNote(e.target.value)} disabled={busy} />
          </label>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button className="geo-primary" disabled={!fix || busy || !!blocked} type="submit">
            {live ? <Radio size={18} /> : <Send size={17} />}
            {busy ? "Sending…" : live ? "Share live location" : "Send current location"}
          </button>
        </footer>
      </form>
    </LocationSheet>
  );
}
