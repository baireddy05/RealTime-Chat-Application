"""Reproducibly subset client/public/fonts/symbols.woff2 to the Material Symbols
ligatures used by PulseChat while preserving variable axes (FILL, GRAD, opsz, wght).
Run from repo root or client/: python client/scripts/subset-symbols.py
"""
import os
import re
import sys
from fontTools.ttLib import TTFont
from fontTools import subset

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_DIR = os.path.join(ROOT, "src")
FONT_PATH = os.path.join(ROOT, "public", "fonts", "symbols.woff2")

# Base icons guaranteed used across dynamic props/ternaries + extracted literals.
EXPLICIT_ICONS = {
    "add", "archive", "arrow_back", "arrow_downward", "attach_file",
    "auto_awesome", "block", "bookmark", "call", "call_log", "call_missed",
    "campaign", "chat", "check", "check_circle", "chevron_left",
    "chevron_right", "close", "content_copy", "counter_1", "delete",
    "delete_sweep", "description", "done", "done_all", "download", "edit",
    "error", "flag", "forum", "forward", "gif_box", "group_add", "groups",
    "image", "info", "keep_off", "label", "lock", "lock_open",
    "mark_chat_read", "mic", "mood", "more_vert", "motion_photos_on",
    "open_in_full", "palette", "pause", "person_add", "photo_camera",
    "play_arrow", "play_circle", "poll", "progress_activity", "push_pin",
    "radio_button_unchecked", "reply", "room", "schedule", "search", "send",
    "sentiment_satisfied", "settings", "share_location", "star", "stop",
    "sync", "task_alt", "travel_explore", "tune", "unarchive", "video",
    "videocam", "visibility", "visibility_off", "volume_off", "volume_up",
    "warning",
}


def collect_icons():
    icons = set(EXPLICIT_ICONS)
    for dirpath, _, filenames in os.walk(SRC_DIR):
        for fn in filenames:
            if not fn.endswith((".jsx", ".js")):
                continue
            with open(os.path.join(dirpath, fn), "r", encoding="utf-8") as fh:
                txt = fh.read()
            for m in re.finditer(r"material-symbols-outlined[^>]*>([\s\S]*?)</span>", txt):
                inner = m.group(1).strip()
                if re.fullmatch(r"[a-z0-9_]+", inner):
                    icons.add(inner)
                else:
                    for sm in re.finditer(r'["\']([a-z][a-z0-9_]+)["\']', inner):
                        icons.add(sm.group(1))
            for m in re.finditer(r'\bicon\s*[:=]\s*["\']([a-z][a-z0-9_]+)["\']', txt):
                icons.add(m.group(1))
    return sorted(icons)


def find_ligatures(font):
    cmap = font.getBestCmap()
    rev = {g: chr(cp) for cp, g in cmap.items() if cp < 128}
    lig_map = {}
    gsub = font["GSUB"].table
    for lk in gsub.LookupList.Lookup:
        subtables = lk.SubTable
        for st in subtables:
            inner = st.ExtSubTable if lk.LookupType == 7 else st
            if getattr(inner, "LookupType", lk.LookupType) == 4 or hasattr(inner, "ligatures"):
                for first, ligs in inner.ligatures.items():
                    for lig in ligs:
                        word = "".join(rev.get(g, "?") for g in ([first] + list(lig.Component)))
                        if "?" not in word:
                            lig_map[word] = (lig.LigGlyph, inner, first, lig)
    return lig_map


def main():
    wanted = collect_icons()
    orig_size = os.path.getsize(FONT_PATH)
    font = TTFont(FONT_PATH)
    lig_map = find_ligatures(font)
    print(f"Font has {len(lig_map)} ligatures; scanning for {len(wanted)} icon names")

    kept_glyphs = {".notdef"}
    cmap = font.getBestCmap()
    for cp in range(ord("0"), ord("9") + 1):
        if cp in cmap:
            kept_glyphs.add(cmap[cp])
    for cp in range(ord("a"), ord("z") + 1):
        if cp in cmap:
            kept_glyphs.add(cmap[cp])
    if ord("_") in cmap:
        kept_glyphs.add(cmap[ord("_")])

    matched = []
    missing = []
    for name in wanted:
        if name in lig_map:
            kept_glyphs.add(lig_map[name][0])
            matched.append(name)
        else:
            missing.append(name)

    if not matched:
        print("ERROR: matched 0 ligatures, aborting", file=sys.stderr)
        sys.exit(1)

    print(f"Matched: {len(matched)}  Not in font (unused/already absent): {len(missing)} {missing}")

    options = subset.Options()
    options.layout_features = ["*"]
    options.flavor = "woff2"
    options.desubroutinize = False
    options.name_IDs = ["*"]
    options.notdef_outline = True
    # Filter GSUB ligatures directly to ONLY our matched icons so closure doesn't re-add all 500 glyphs.
    wanted_set = set(matched)
    rev = {g: chr(cp) for cp, g in cmap.items() if cp < 128}
    gsub = font["GSUB"].table
    for lk in gsub.LookupList.Lookup:
        for st in lk.SubTable:
            inner = st.ExtSubTable if lk.LookupType == 7 else st
            if hasattr(inner, "ligatures"):
                new_ligs = {}
                for first, ligs in inner.ligatures.items():
                    filtered = [
                        lig for lig in ligs
                        if "".join(rev.get(g, "?") for g in ([first] + list(lig.Component))) in wanted_set
                    ]
                    if filtered:
                        new_ligs[first] = filtered
                inner.ligatures = new_ligs

    subsetter = subset.Subsetter(options=options)
    subsetter.populate(glyphs=kept_glyphs)
    subsetter.subset(font)

    out_path = FONT_PATH + ".tmp"
    font.flavor = "woff2"
    font.save(out_path)
    new_size = os.path.getsize(out_path)

    # Verify every matched icon still resolves in the subsetted font
    verify = TTFont(out_path)
    v_ligs = find_ligatures(verify)
    still_missing = [w for w in matched if w not in v_ligs]
    if still_missing:
        os.remove(out_path)
        print(f"ERROR: subset dropped icons: {still_missing}", file=sys.stderr)
        sys.exit(1)

    os.replace(out_path, FONT_PATH)
    print(f"Subsetted symbols.woff2: {orig_size/1024:.1f}KB -> {new_size/1024:.1f}KB ({(1 - new_size/orig_size)*100:.1f}% smaller, {len(verify.getGlyphOrder())} glyphs, {len(v_ligs)} ligatures)")


if __name__ == "__main__":
    main()
