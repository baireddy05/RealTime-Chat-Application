import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GIF_CATEGORIES, GIF_ITEMS } from '../lib/gifCatalog';
import EmojiSpan from './EmojiSpan';
import { Search, X, Sparkles, Image as ImageIcon } from 'lucide-react';
import { GiphyFetch } from '@giphy/js-fetch-api';
import { Grid } from '@giphy/react-components';

// Initialize Giphy Fetch — key must come from env; no hardcoded secret in bundle.
const GIPHY_KEY = import.meta.env.VITE_GIPHY_API_KEY || "";
const gf = GIPHY_KEY ? new GiphyFetch(GIPHY_KEY) : null;

const STICKER_CATEGORIES = [
  { id: "all", label: "🔥 Trending" },
  { id: "reactions", label: "💬 Reactions" },
  { id: "love", label: "❤️ Love" },
  { id: "cute", label: "🐱 Cute" },
  { id: "happy", label: "✨ Happy" },
  { id: "party", label: "🎉 Party" },
  { id: "anime", label: "🌸 Anime" },
  { id: "memes", label: "🐸 Memes" },
  { id: "bye", label: "👋 Bye" },
];

// Search terms per sticker category. The offline catalog's own category ids
// (laugh, thumbsup, animals, ...) don't match these, so the fallback matcher
// below compares against tags/titles instead of exact category equality —
// otherwise most sticker categories render an empty grid offline.
const STICKER_SEARCH_TERMS = {
  all: "",
  reactions: "reaction",
  love: "love",
  cute: "cute",
  happy: "happy",
  party: "party",
  anime: "anime",
  memes: "meme",
  bye: "bye",
};

const GifPicker = ({ onGifSelect, initialTab = 'gifs', hideTopTabs = true }) => {
  const [activeTab, setActiveTab] = useState(initialTab); // 'gifs' | 'stickers'
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  
  useEffect(() => {
    if (initialTab && (initialTab === 'gifs' || initialTab === 'stickers')) {
      queueMicrotask(() => setActiveTab(initialTab));
    }
  }, [initialTab]);

  // Track container width for the Giphy Grid
  const containerRef = useRef(null);
  const [width, setWidth] = useState(() => {
    if (typeof window !== 'undefined') {
      return Math.max(180, Math.min(window.innerWidth - 32, 360) - 16);
    }
    return 320;
  });

  const updateWidth = useCallback(() => {
    if (containerRef.current) {
      const measured = containerRef.current.clientWidth;
      if (measured > 50) {
        setWidth(Math.max(180, measured - 20));
      } else if (typeof window !== 'undefined') {
        const fallback = Math.min(window.innerWidth - 32, 360) - 20;
        setWidth(Math.max(180, fallback));
      }
    }
  }, []);

  useEffect(() => {
    updateWidth();
    const handleResize = () => updateWidth();
    window.addEventListener('resize', handleResize);

    let observer;
    if (containerRef.current && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateWidth();
      });
      observer.observe(containerRef.current);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      if (observer) observer.disconnect();
    };
  }, [updateWidth]);

  // Fetch function required by Giphy Grid with robust fallback
  // Debounced search input (raw query -> debounced term) prevents a Grid remount + fetch per keystroke.
  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    const trimmed = searchQuery.trim();
    const t = setTimeout(() => setDebouncedQuery(trimmed), trimmed ? 350 : 0);
    return () => clearTimeout(t);
  }, [searchQuery]);
  const fetchGifs = useCallback(async (offset) => {
    const isStickers = activeTab === 'stickers';
    const normOffset = Math.max(0, Number(offset) || 0);
    let term = debouncedQuery;
    if (!term) {
      term = isStickers
        ? (STICKER_SEARCH_TERMS[selectedCategory] ?? selectedCategory)
        : (selectedCategory !== 'all' ? selectedCategory : "");
    }
    const giphyTerm = term && term !== 'all' ? term : "";

    try {
      if (!gf) throw new Error("missing-giphy-key");
      if (giphyTerm) {
        return await (isStickers
          ? gf.search(giphyTerm, { type: 'stickers', offset: normOffset, limit: 20 })
          : gf.search(giphyTerm, { offset: normOffset, limit: 20 }));
      } else {
        return await (isStickers
          ? gf.trending({ type: 'stickers', offset: normOffset, limit: 20 })
          : gf.trending({ offset: normOffset, limit: 20 }));
      }
    } catch (err) {
      console.warn("[GifPicker] Giphy fetch fallback triggered:", err);
      const q = String(term || "").toLowerCase();
      // Lenient match: category ids differ between tabs and the offline
      // catalog, so compare against tags + title as well.
      let filtered = GIF_ITEMS.filter((item) => {
        if (!q || q === "all") return true;
        if (item.category === q) return true;
        const hay = `${item.title} ${(item.tags || []).join(" ")}`.toLowerCase();
        return q.split(/\s+/).some((w) => w && hay.includes(w));
      });
      // Never show a dead empty grid offline: fall back to the full catalog.
      if (filtered.length === 0) filtered = GIF_ITEMS;
      const page = filtered.slice(normOffset, normOffset + 20);
      return {
        data: page.map(f => ({
          id: f.id,
          title: f.title,
          images: {
            original: { url: f.url },
            fixed_width: { url: f.preview || f.url, width: 200, height: 150 },
          }
        })),
        pagination: { total_count: filtered.length, count: page.length, offset: normOffset }
      };
    }
  }, [activeTab, selectedCategory, debouncedQuery]);

  // Key to force Grid re-render when search/tab changes (debounced to avoid scroll reset per keystroke)
  const gridKey = `${activeTab}-${selectedCategory}-${debouncedQuery}`;
  const columnsCount = width < 290 ? 2 : 3;
  const categoriesList = activeTab === 'stickers' ? STICKER_CATEGORIES : GIF_CATEGORIES;

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full w-full max-w-full select-none text-theme-main overflow-hidden">
      {/* Optional Top Header Tabs: GIFs / Stickers */}
      {!hideTopTabs && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--glass-border)] bg-[var(--glass-header)]">
          <div className="flex items-center gap-1.5 p-0.5 rounded-xl bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10 w-full">
            <button
              type="button"
              onClick={() => {
                setActiveTab('gifs');
                setSelectedCategory('all');
                setSearchQuery('');
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-1.5 cursor-pointer ${
                activeTab === 'gifs'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] shadow-sm'
                  : 'text-theme-muted hover:text-theme-main'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">gif_box</span>
              <span>GIFs</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('stickers');
                setSelectedCategory('all');
                setSearchQuery('');
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-1.5 cursor-pointer ${
                activeTab === 'stickers'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] shadow-sm'
                  : 'text-theme-muted hover:text-theme-main'
              }`}
            >
              <Sparkles size={14} />
              <span>Stickers</span>
            </button>
          </div>
        </div>
      )}

      {/* Search Input */}
      <div className="p-2.5 border-b border-[var(--glass-border)] bg-[var(--glass-surface)]">
        <div className="relative flex items-center w-full">
          <Search size={15} className="absolute left-3 text-theme-muted pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value && selectedCategory !== 'all') {
                setSelectedCategory('all');
              }
            }}
            placeholder={`Search ${activeTab === 'gifs' ? 'GIFs...' : 'animated stickers...'}`}
            className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-theme-main placeholder:text-theme-muted focus:outline-none focus:ring-1 focus:ring-accent-primary transition-[background-color,border-color,color,opacity,transform]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 p-0.5 rounded-full text-theme-muted hover:text-theme-main"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Category Pills Strip */}
      <div className="px-2.5 py-1.5 border-b border-[var(--glass-border)] flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-[var(--glass-surface)] shrink-0">
        {categoriesList.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => {
              setSelectedCategory(cat.id);
              if (searchQuery) setSearchQuery('');
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-[background-color,border-color,color,opacity,transform] cursor-pointer ${
              selectedCategory === cat.id
                ? 'bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] shadow-sm'
                : 'bg-black/5 dark:bg-white/5 text-theme-muted hover:text-theme-main hover:bg-black/10 dark:hover:bg-white/10 border border-black/5 dark:border-white/10'
            }`}
          >
            <EmojiSpan text={cat.label} />
          </button>
        ))}
      </div>

      {/* Grid Display Area */}
      <div ref={containerRef} className="flex-1 p-2.5 overflow-y-auto overflow-x-hidden custom-scrollbar bg-[var(--glass-heavy)] w-full min-w-0">
        <Grid
          key={gridKey}
          fetchGifs={fetchGifs}
          width={width}
          columns={columnsCount}
          gutter={6}
          noResultsMessage={
            <div className="flex flex-col items-center justify-center h-48 text-center p-4">
              <ImageIcon size={32} className="text-theme-muted/40 mb-2" />
              <p className="text-xs font-semibold text-theme-main">No {activeTab} found</p>
              <p className="text-[11px] text-theme-muted mt-0.5">Try searching for different keywords</p>
            </div>
          }
          onGifClick={(gif, e) => {
            try {
              e?.preventDefault?.();
            } catch {}
            const gifUrl = gif?.images?.original?.url || gif?.images?.fixed_width?.url;
            if (!gifUrl) return;
            onGifSelect(gifUrl);
          }}
          hideAttribution={true}
        />
      </div>
    </div>
  );
};

export default GifPicker;

