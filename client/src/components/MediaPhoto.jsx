import { useCallback, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { fitMedia } from "../lib/mediaViewer";

const rest = () => ({ zoom: 1, angle: 0, x: 0, y: 0 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const clamp = (n, max) => Math.max(-max, Math.min(n, max));

// Gesture state stays local. Pointer movement only changes the image transform,
// so dragging or pinching never renders a new gallery or restarts an animated GIF.
export default function MediaPhoto({ ref, src, label, sticker, onZoom, onStep, onDismiss, onReady, onError }) {
  const area = useRef(null);
  const image = useRef(null);
  const size = useRef(null);
  const pose = useRef(rest());
  const points = useRef(new Map());
  const gesture = useRef(null);
  const lastTap = useRef(null);
  const frame = useRef(0);

  const paint = useCallback((next, immediate = false) => {
    const box = size.current;
    const img = image.current;
    if (!box || !img) return;
    const { width, height, w, h } = box;
    const fitted = fitMedia(width, height, w, h, next.angle);
    const sideways = next.angle % 180 !== 0;
    const zoom = Math.max(1, Math.min(5, next.zoom));
    const x = clamp(next.x, Math.max(0, ((sideways ? fitted.height : fitted.width) * zoom - w) / 2));
    const y = clamp(next.y, Math.max(0, ((sideways ? fitted.width : fitted.height) * zoom - h) / 2));
    pose.current = { zoom, x, y, angle: next.angle };
    const scale = fitted.width / box.base * zoom;
    const transform = "translate3d(" + x + "px," + y + "px,0) rotate(" + next.angle + "deg) scale(" + scale + ")";
    cancelAnimationFrame(frame.current);
    if (immediate) {
      frame.current = requestAnimationFrame(() => {
        img.style.transition = "none";
        img.style.transform = transform;
      });
    } else {
      img.style.removeProperty("transition");
      img.style.transform = transform;
      onZoom(zoom);
    }
  }, [onZoom]);

  const measure = useCallback(() => {
    const img = image.current;
    if (!img?.naturalWidth || !area.current) return;
    const { width: w, height: h } = area.current.getBoundingClientRect();
    if (!w || !h) return;
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const base = fitMedia(width, height, w, h, 0);
    img.style.width = base.width + "px";
    img.style.height = base.height + "px";
    size.current = { width, height, w, h, base: base.width };
    paint(pose.current);
  }, [paint]);

  const zoomAt = useCallback((origin, zoom, from, to = from, immediate = false) => {
    const ratio = Math.min(5, Math.max(1, zoom)) / origin.zoom;
    paint({ ...origin, zoom, x: to.x - (from.x - origin.x) * ratio,
      y: to.y - (from.y - origin.y) * ratio }, immediate);
  }, [paint]);

  function point(event, rect) {
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  }

  useImperativeHandle(ref, () => ({
    zoom: delta => paint({ ...pose.current, zoom: pose.current.zoom + delta }),
    rotate: delta => paint({ ...pose.current, angle: pose.current.angle + delta, x: 0, y: 0 }),
    reset: () => paint(rest()),
  }));

  useLayoutEffect(() => {
    const node = area.current;
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    const wheel = event => {
      event.preventDefault();
      const zoom = pose.current.zoom * Math.exp(-event.deltaY * (event.deltaMode ? .06 : .0025));
      zoomAt(pose.current, zoom, point(event, node.getBoundingClientRect()));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame.current);
      node.removeEventListener("wheel", wheel);
    };
  }, [measure, zoomAt]);

  function start(event) {
    if (event.button !== 0 || points.current.size >= 2) return;
    const rect = area.current.getBoundingClientRect();
    const p = point(event, rect);
    area.current.setPointerCapture(event.pointerId);
    points.current.set(event.pointerId, p);
    const [a, b] = points.current.values();
    gesture.current = { rect, p, origin: pose.current, background: event.target === area.current,
      ...(b && { span: Math.max(1, distance(a, b)), mid: center(a, b) }) };
  }

  function move(event) {
    if (!points.current.has(event.pointerId)) return;
    const { origin, rect, p, span, mid } = gesture.current;
    const now = point(event, rect);
    points.current.set(event.pointerId, now);
    if (span) {
      const [a, b] = points.current.values();
      zoomAt(origin, origin.zoom * distance(a, b) / span, mid, center(a, b), true);
    } else if (origin.zoom > 1) {
      paint({ ...origin, x: origin.x + now.x - p.x, y: origin.y + now.y - p.y }, true);
    }
  }

  function end(event) {
    if (!points.current.delete(event.pointerId)) return;
    const { origin, rect, p, span, background, pinched } = gesture.current;
    if (points.current.size) {
      gesture.current = { origin: pose.current, rect, p: points.current.values().next().value, pinched: true };
      return;
    }
    paint(pose.current);
    if (event.type !== "pointerup" || span || pinched) return;
    const now = point(event, rect);
    const dx = now.x - p.x;
    const dy = now.y - p.y;
    if (origin.zoom === 1 && Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.2)) {
      onStep(dx < 0 ? 1 : -1);
    } else if (origin.zoom === 1 && dy > 95 && dy > Math.abs(dx) * 1.2) {
      onDismiss();
    } else if (distance(p, now) < 7) {
      if (background && origin.zoom === 1) return onDismiss();
      const prior = lastTap.current;
      if (prior && event.timeStamp - prior.time < 320 && distance(now, prior) < 32) {
        zoomAt(origin, origin.zoom > 1 ? 1 : 2.5, now);
        lastTap.current = null;
      } else lastTap.current = { ...now, time: event.timeStamp };
    }
  }

  return (
    <div className="mv-photo" ref={area} data-sticker={sticker || undefined}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={end}>
      <img ref={image} src={src} alt={label} draggable={false} decoding="async"
        onLoad={() => { measure(); onReady(); }} onError={onError} />
    </div>
  );
}
