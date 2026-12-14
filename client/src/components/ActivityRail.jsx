import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";

// Render outside the scrolling rail so labels stay visible on short screens.
export default function ActivityRail({ children, user, className }) {
  const [anchor, setAnchor] = useState(null);
  const id = useId();
  const dismiss = () => setAnchor(null);

  useEffect(() => {
    if (!anchor) return;
    const escape = event => {
      if (event.key === "Escape") dismiss();
    };
    anchor.button.setAttribute("aria-describedby", id);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", dismiss);
    return () => {
      anchor.button.removeAttribute("aria-describedby");
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", dismiss);
    };
  }, [anchor, id]);

  const show = event => {
    if (event.pointerType === "touch") return;
    const button = event.target.closest("button");
    if (!button) return dismiss();
    if (button === anchor?.button) return;
    const rect = button.getBoundingClientRect();
    setAnchor({
      button, label: button.getAttribute("aria-label"),
      profile: button.hasAttribute("data-profile"),
      left: event.currentTarget.getBoundingClientRect().right + 8,
      middle: rect.top + rect.height / 2,
      bottom: Math.max(10, window.innerHeight - rect.bottom),
    });
  };

  return (
    <nav aria-label="Activity Rail" className={className}
      onPointerOver={show} onPointerLeave={dismiss} onClick={dismiss}
      onFocus={event => { if (event.target.matches(":focus-visible")) show(event); }}
      onBlur={dismiss} onScroll={dismiss}>
      {children}
      {anchor && createPortal(
        <div id={id} role="tooltip" className="rail-hint" key={anchor.label}
          style={{ left: anchor.left, ...(anchor.profile ? { bottom: anchor.bottom } : { top: anchor.middle }) }}>
          {anchor.profile ? <>
            <strong dir="auto">{user?.username || anchor.label}</strong>
            {user?.status && <span dir="auto">{user.status}</span>}
          </> : anchor.label}
        </div>,
        document.body
      )}
    </nav>
  );
}
