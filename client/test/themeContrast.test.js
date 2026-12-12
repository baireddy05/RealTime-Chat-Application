import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_THEME_PRESETS, resolveThemeStyles } from "../src/lib/chatThemes.js";
import { UI_THEMES } from "../src/lib/uiThemes.js";
import { contrastRatio, hexToRgb } from "../src/lib/uiCustomColors.js";

for (const { name, vars } of UI_THEMES) {
  test(name + " keeps messages and timestamps legible", () => {
    const outgoing = vars["--bubble-outgoing-gradient"].match(/#[0-9a-f]{6}/gi);
    assert.ok(outgoing?.length >= 2);
    for (const direction of ["incoming", "outgoing"]) {
      const stops = direction === "outgoing" ? outgoing : [vars["--bubble-incoming-surface"]];
      for (const stop of stops) {
        for (const label of ["text", "subtext", "ticks"]) {
          const ink = vars["--bubble-" + direction + "-" + label];
          const ratio = contrastRatio(hexToRgb(ink), hexToRgb(stop));
          assert.ok(ratio >= 4.5, direction + " " + label + " on " + stop + " has contrast " + ratio);
        }
      }
    }
  });
}

for (const { id, name } of CHAT_THEME_PRESETS) {
  test(name + " chat colors keep labels legible in both modes", () => {
    for (const dark of [true, false]) {
      const styles = resolveThemeStyles(id, dark);
      for (const direction of ["Incoming", "Outgoing"]) {
        const background = direction === "Incoming" ? styles.bubbleIncomingSurface : styles.bubbleOutgoingGradient;
        const stops = background.match(/#[0-9a-f]{6}/gi);
        assert.ok(stops?.length);
        for (const stop of stops) {
          for (const label of ["Text", "Subtext", "Ticks"]) {
            const ink = styles["bubble" + direction + label];
            const ratio = contrastRatio(hexToRgb(ink), hexToRgb(stop));
            assert.ok(ratio >= 4.5, direction + " " + label + " on " + stop + " has contrast " + ratio);
          }
        }
      }
    }
  });
}
