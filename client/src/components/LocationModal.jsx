import { memo, useState } from "react";
import { Copy, ExternalLink, Maximize2, Navigation, Radio, Share2 } from "lucide-react";
import { validPoint, formatCoordinatesPair, getGoogleMapsUrl, getGoogleDirectionsUrl, getAppleMapsUrl } from "../utils/location";
import MapTilePreview from "./MapTilePreview";
import { useShareTime } from "../lib/useShareTime";
import { LocationSheet, StopSharing } from "./LocationStatus";

function Directions({ lat, lng }) {
  return <a className="geo-primary" target="_blank" rel="noopener noreferrer"
    href={getGoogleDirectionsUrl(lat, lng)} onClick={e => e.stopPropagation()}>
    <Navigation size={16} /> Directions
  </a>;
}

function LocationModal({ title, subtitle, lat, lng, stop, active, onClose }) {
  const [feedback, setFeedback] = useState("");
  const url = getGoogleMapsUrl(lat, lng);
  async function copy(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(label + " copied");
    } catch {
      setFeedback("Couldn’t copy. Select the coordinates below.");
    }
  }
  async function share() {
    if (!navigator.share) return copy(url, "Map link");
    try {
      await navigator.share({ title, url });
    } catch (error) {
      if (error.name !== "AbortError") setFeedback("Sharing unavailable. Try copying the coordinates.");
    }
  }

  return <LocationSheet title={title} subtitle={subtitle} expanded onClose={onClose}>
    <div className="geo-body">
      <div className="geo-preview"><MapTilePreview lat={lat} lng={lng} isLive={active} interactive /></div>
      <div className="geo-actions">
        <button type="button" onClick={() => copy(lat + ", " + lng, "Coordinates")}><Copy size={16} /> Copy coordinates</button>
        <button type="button" onClick={share}><Share2 size={16} /> {navigator.share ? "Share pin" : "Copy link"}</button>
        <a href={url} target="_blank" rel="noopener noreferrer">Google Maps <ExternalLink size={14} /></a>
        <a href={getAppleMapsUrl(lat, lng, title)} target="_blank" rel="noopener noreferrer">Apple Maps <ExternalLink size={14} /></a>
      </div>
      {feedback && <p role="status">{feedback}</p>}
      <p className="geo-coordinates">{lat}, {lng}</p>
    </div>
    <footer>{stop}<Directions lat={lat} lng={lng} /></footer>
  </LocationSheet>;
}

const LocationCard = memo(function LocationCard({ message, isMine }) {
  const [open, setOpen] = useState(false);
  const { active, label } = useShareTime(message.liveUntil);
  const { lat, lng, name, address } = message.location;
  if (!validPoint(lat, lng)) return <span>Location unavailable</span>;
  const point = formatCoordinatesPair(lat, lng);
  const title = message.liveUntil ? (active ? "Live location" : "Last shared location") : name || "Shared location";
  const received = active && message.locationReceivedAt;
  const detail = received
    ? "Update received at " + new Date(received).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : point;
  const subtitle = message.liveUntil ? label + " · " + detail : address || point;
  const stop = active && isMine && !message.isOptimistic ? <StopSharing messageId={message._id} /> : null;

  return <>
    <div className="geo-card" onClick={e => e.stopPropagation()}>
      <div className="geo-preview">
        <MapTilePreview lat={lat} lng={lng} isLive={active} />
        <button type="button" className="geo-expand" onClick={() => setOpen(true)} aria-label="View location">
          <span>{active && <Radio size={14} />}{message.liveUntil ? label : "Location"}</span>
          <Maximize2 size={17} />
        </button>
      </div>
      <button className="geo-description" type="button" onClick={() => setOpen(true)}>
        <strong>{title}</strong>
        <small>{!message.liveUntil && address || detail}</small>
      </button>
      <div className="geo-links"><Directions lat={lat} lng={lng} />{stop}</div>
    </div>
    {open && <LocationModal {...{ title, subtitle, lat, lng, stop, active }} onClose={() => setOpen(false)} />}
  </>;
});

export default LocationCard;
