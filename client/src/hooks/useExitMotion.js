import { useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../lib/motion";

// Keep the inert surface mounted while it leaves. Reverse an interrupted exit
// in place so rapid taps never jump to the fully open or fully closed pose.
export function useExitMotion(open, ref, transform = "translateY(6px) scale(.975)") {
  const [present, setPresent] = useState(open);
  const motion = useRef(null);
  if (open && !present) setPresent(true);

  useLayoutEffect(() => () => {
    motion.current?.cancel();
    motion.current = null;
  }, []);

  useLayoutEffect(() => {
    if (!present) return;
    const node = ref.current;
    let exit = motion.current;
    if (open && !exit) return;
    if (!node?.animate || node.matches("dialog:not([open])") || prefersReducedMotion()) {
      exit?.cancel();
      motion.current = null;
      setPresent(open);
      return;
    }
    if (exit) {
      exit.reverse();
    } else {
      exit = node.animate(
        [{ opacity: 0, transform }],
        { duration: 155, easing: "cubic-bezier(.38, 0, .72, .48)", fill: "forwards" }
      );
      motion.current = exit;
    }

    exit.onfinish = exit.oncancel = () => {
      if (motion.current !== exit) return;
      motion.current = null;
      if (!open) setPresent(false);
    };
    return () => { exit.onfinish = exit.oncancel = null; };
  }, [open, present, ref, transform]);

  return open || present;
}
