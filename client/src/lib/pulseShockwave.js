/**
 * Zero-reflow caret and typing coordinate calculator for interactive keystroke ripples.
 */
let measureCanvas = null;

function getMeasureContext(style) {
  if (!measureCanvas) {
    measureCanvas = document.createElement("canvas");
  }
  const ctx = measureCanvas.getContext("2d");
  const fontSize = style.fontSize || "14px";
  const fontFamily = style.fontFamily || "sans-serif";
  const fontWeight = style.fontWeight || "400";
  ctx.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  return ctx;
}

export function getCaretCoordinates(target) {
  if (!target || typeof target.getBoundingClientRect !== "function") {
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }

  const rect = target.getBoundingClientRect();

  // 1. Single-line <input>
  if (target.tagName === "INPUT") {
    try {
      const style = window.getComputedStyle(target);
      const paddingLeft = parseFloat(style.paddingLeft) || 0;
      const borderLeft = parseFloat(style.borderLeftWidth) || 0;
      const ctx = getMeasureContext(style);

      const text = target.value || "";
      const caretPos = typeof target.selectionStart === "number" ? target.selectionStart : text.length;
      const textWidth = ctx.measureText(text.slice(0, caretPos)).width;

      const scrollLeft = target.scrollLeft || 0;
      const rawX = rect.left + borderLeft + paddingLeft + textWidth - scrollLeft;
      const clampedX = Math.min(rect.right - 10, Math.max(rect.left + paddingLeft, rawX));
      const clampedY = rect.top + rect.height / 2;

      return { x: clampedX, y: clampedY };
    } catch {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }

  // 2. Multi-line <textarea> (canvas line wrapping — avoids DOM mirror layout reflows)
  if (target.tagName === "TEXTAREA") {
    try {
      const style = window.getComputedStyle(target);
      const paddingLeft = parseFloat(style.paddingLeft) || 0;
      const paddingRight = parseFloat(style.paddingRight) || 0;
      const paddingTop = parseFloat(style.paddingTop) || 0;
      const borderLeft = parseFloat(style.borderLeftWidth) || 0;
      const borderTop = parseFloat(style.borderTopWidth) || 0;
      const fontSize = parseFloat(style.fontSize) || 15;
      const parsedLineHeight = parseFloat(style.lineHeight);
      const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : fontSize * 1.4;
      const innerWidth = Math.max(40, target.clientWidth - paddingLeft - paddingRight);

      const ctx = getMeasureContext(style);
      const text = target.value || "";
      const caretPos = typeof target.selectionStart === "number" ? target.selectionStart : text.length;
      const lines = text.slice(0, caretPos).split("\n");

      let wrappedRowsBefore = 0;
      for (let i = 0; i < lines.length - 1; i++) {
        const w = ctx.measureText(lines[i]).width;
        wrappedRowsBefore += Math.max(1, Math.ceil(w / innerWidth));
      }

      const activeLineWidth = ctx.measureText(lines[lines.length - 1] || "").width;
      const activeSubRow = activeLineWidth > 0 ? Math.floor(activeLineWidth / innerWidth) : 0;
      const activeX = activeLineWidth > 0 ? activeLineWidth % innerWidth || (activeSubRow > 0 ? innerWidth : 0) : 0;
      const totalRow = wrappedRowsBefore + activeSubRow;

      const rawX = rect.left + borderLeft + paddingLeft + activeX;
      const rawY = rect.top + borderTop + paddingTop + totalRow * lineHeight - (target.scrollTop || 0) + lineHeight / 2;

      const clampedX = Math.min(rect.right - 12, Math.max(rect.left + paddingLeft + 4, rawX));
      const clampedY = Math.min(rect.bottom - 8, Math.max(rect.top + paddingTop + 6, rawY));

      return { x: clampedX, y: clampedY };
    } catch {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }

  // 3. Contenteditable
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    const rangeRect = range.getBoundingClientRect();
    if (rangeRect && rangeRect.left > 0 && rangeRect.top > 0) {
      return { x: rangeRect.left, y: rangeRect.top + rangeRect.height / 2 };
    }
  }

  // Fallback: center of target element
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * Dispatch helper to trigger custom pulse at element or coords
 */
export function emitPulseShockwave(xOrElement, y, variant = "key") {
  if (typeof xOrElement === "number" && typeof y === "number") {
    window.dispatchEvent(new CustomEvent("pulse-shockwave", { detail: { x: xOrElement, y, variant } }));
  } else if (xOrElement && typeof xOrElement.getBoundingClientRect === "function") {
    const rect = xOrElement.getBoundingClientRect();
    window.dispatchEvent(
      new CustomEvent("pulse-shockwave", {
        detail: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, variant },
      })
    );
  }
}
