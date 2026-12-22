import { useLayoutEffect, useState } from "react";

// CSS owns both directions, including reversals. Keep the closed style
// applied through React's removal commit so a late render cannot flash
// the menu back to its fully visible state.
export function useMenuPresence(open, ref) {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);

  useLayoutEffect(() => {
    if (open || !present) return;
    const node = ref.current;
    const fade = node?.getAnimations?.().find(a => a.transitionProperty === "opacity");
    if (!fade || node.matches("dialog:not([open])")) {
      setPresent(false);
      return;
    }
    let current = true;
    const finish = () => { if (current) setPresent(false); };
    fade.finished.then(finish, finish);
    return () => { current = false; };
  }, [open, present, ref]);

  return open || present;
}
