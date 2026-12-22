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
    if (!present) {
      // The node is now detached. Cancelling a filled effect before
      // React removes it shows the original surface for one frame.
      motion.current?.cancel();
      motion.current = null;
      return;
    }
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
      // A second tap may arrive before the first animation frame. There
      // is no painted exit to reverse in that case.
      if (open && !exit.currentTime) {
        motion.current = null;
        exit.cancel();
        return;
      }
      exit.reverse();
    } else {
      exit = node.animate(
        [{ opacity: 0, transform, offset: 1 }],
        { duration: 155, easing: "cubic-bezier(.38, 0, .72, .48)", fill: "forwards" }
      );
      motion.current = exit;
    }

    exit.onfinish = exit.oncancel = () => {
      if (motion.current !== exit) return;
      if (!open) {
        setPresent(false);
      } else {
        motion.current = null;
        exit.cancel();
      }
    };
    return () => { exit.onfinish = exit.oncancel = null; };
  }, [open, present, ref, transform]);

  return open || present;
}
