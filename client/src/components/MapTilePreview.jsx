import { memo, useLayoutEffect, useRef, useState } from "react";
import { LocateFixed, MapPin, Minus, Plus, RefreshCw, WifiOff } from "lucide-react";
import { getMapView } from "../utils/location";

const origin = { x: 0, y: 0 };

function MapTilePreview({ lat, lng, isLive, accuracy, interactive = false, onRefresh }) {
  const root = useRef(null);
  const drag = useRef(null);
  const frame = useRef(null);
  const pending = useRef(null);
  const [size, setSize] = useState(null);
  const [zoom, setZoom] = useState(15);
  const [offset, setOffset] = useState(origin);
  const [failed, setFailed] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const { width, height } = contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(root.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame.current); };
  }, []);

  const view = size && getMapView(lat, lng, zoom, size.width, size.height, offset);
  const unavailable = view?.tiles.some(t => t.url === failed);
  const diameter = Math.min(accuracy * 2 / view?.metersPerPixel, 1500);

  function move(event) {
    if (event.pointerId !== drag.current?.id) return;
    const { x, y } = drag.current;
    pending.current = { x: event.clientX - x, y: event.clientY - y };
    if (frame.current == null) frame.current = requestAnimationFrame(() => {
      frame.current = null;
      setOffset(pending.current);
    });
  }

  return (
    <div className="geo-map" ref={root} data-interactive={interactive}>
      <div className="geo-canvas" aria-hidden="true"
        onPointerDown={event => {
          if (!interactive || !event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX - offset.x, y: event.clientY - offset.y };
        }}
        onPointerMove={interactive ? move : undefined} onLostPointerCapture={() => { drag.current = null; }}>
        <div className="geo-tiles" key={zoom + ":" + attempt}>
          {view?.tiles.map(({ url, left, top }) =>
            <img decoding="async" key={url} src={url} alt="" draggable={false} loading={interactive ? "eager" : "lazy"}
              style={{ transform: `translate(${left}px, ${top}px)` }} onError={() => setFailed(url)} />
          )}
        </div>
        {view && !unavailable && (
          <div className="geo-point" style={{ transform: `translate(${view.x}px, ${view.y}px)` }}>
            {diameter > 0 && <span className="geo-radius" style={{ width: diameter, height: diameter }} />}
            <span className="geo-marker" data-live={isLive}><MapPin size={20} /></span>
          </div>
        )}
      </div>
      {unavailable && <div className="geo-map-error">
        <WifiOff size={19} /> Map unavailable
        {interactive && <button type="button" onClick={() => { setFailed(null); setAttempt(a => a + 1); }}>Retry map</button>}
      </div>}
      {interactive && <>
        {onRefresh && <button className="geo-refresh" type="button" onClick={onRefresh} aria-label="Refresh location"><RefreshCw size={16} /> Refresh</button>}
        <div className="geo-controls">
          <button type="button" aria-label="Zoom in" disabled={zoom === 19} onClick={() => { setZoom(zoom + 1); setOffset(origin); }}><Plus size={19} /></button>
          <button type="button" aria-label="Zoom out" disabled={zoom === 3} onClick={() => { setZoom(zoom - 1); setOffset(origin); }}><Minus size={19} /></button>
          <button type="button" aria-label="Center on location" onClick={() => setOffset(origin)}><LocateFixed size={18} /></button>
        </div>
      </>}
      <a href="https://www.openstreetmap.org/copyright" className="geo-credit" target="_blank" rel="noopener noreferrer"
        onClick={e => e.stopPropagation()}>© OpenStreetMap contributors</a>
    </div>
  );
}

export default memo(MapTilePreview);
