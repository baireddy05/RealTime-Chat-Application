import { useLayoutEffect, useState } from "react";
import { prefersReducedMotion } from "../lib/motion";

// Retain an inert surface just for its exit. A rapid reopen cancels the exit
// before its completion callback can unmount the new surface.
export function useExitMotion(open, ref, transform = "translateY(6px) scale(.975)") {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  useLayoutEffect(() => {
    if (open || !present) return;
    const node = ref.current;
    if (!node?.animate || prefersReducedMotion()) {
      setPresent(false);
      return;
    }
    const exit = node.animate(
      [{ opacity: 0, transform }],
      { duration: 145, easing: "cubic-bezier(.4, 0, .75, .45)", fill: "forwards" }
    );
    exit.onfinish = exit.oncancel = () => setPresent(false);
    return () => {
      exit.onfinish = exit.oncancel = null;
      exit.cancel();
    };
  }, [open, present, ref, transform]);
  return open || present;
}
