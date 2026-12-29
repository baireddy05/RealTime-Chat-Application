import { statusBackground } from "../lib/statusColors";
import ChatAvatar from "./ChatAvatar";
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { X, ChevronRight, ChevronLeft, Trash2, MessageCircle, Eye, Loader } from "lucide-react";
import { useAuthStore } from "../store/useAuthStore";
import { useChatStore } from "../store/useChatStore";
import { useBackHandler } from "../lib/backNavigation";
import { usePanelMotion } from "../hooks/usePanelMotion";
import { formatSafeTime } from "../lib/formatDate";

// The active story owns one browser timeline. Holding or viewing the audience
// pauses that same timeline, even when the server refreshes the stories.
function StoryProgress({ paused, advance }) {
  const bar = useRef(null);
  const animation = useRef(null);
  const next = useRef(advance);
  useLayoutEffect(() => { next.current = advance; }, [advance]);
  useLayoutEffect(() => {
    const clock = bar.current.animate(
      [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
      { duration: 5000, fill: "both" }
    );
    animation.current = clock;
    clock.onfinish = () => next.current();
    return () => {
      clock.onfinish = null;
      clock.cancel();
    };
  }, []);
  useLayoutEffect(() => {
    const sync = () => {
      const clock = animation.current;
      if (clock.playState === "finished") return;
      if (paused || document.hidden) clock.pause();
      else clock.play();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [paused]);
  return <div ref={bar} className="story-progress h-full w-full bg-white origin-left" />;
}

const StatusModal = ({ onClose, initialViewer = null }) => {
  const authUser = useAuthStore(s => s.authUser);
  const networkPersons = useChatStore(s => s.networkStatuses);
  const myStories = useChatStore(s => s.myStatuses);
  const { deleteStatus, getStatuses, viewStatus, getStatusViewers, setSelectedChat } = useChatStore.getState();

  useEffect(() => {
    getStatuses();
  }, [getStatuses]);

  const [activeViewer, setActiveViewer] = useState(initialViewer);
  const [isPaused, setIsPaused] = useState(false);

  // Viewers panel state (own stories)
  const [showViewers, setShowViewers] = useState(false);
  const [viewersList, setViewersList] = useState([]);
  const [viewersLoading, setViewersLoading] = useState(false);

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(!showViewers, dismiss, "status-modal-main");
  useBackHandler(showViewers, () => setShowViewers(false), "status-modal-viewers");

  const activePerson = activeViewer
    ? activeViewer.type === "my"
      ? {
          id: "my-status",
          user: authUser?.username || "You",
          avatar: authUser?.profilePic,
          stories: Array.isArray(myStories) ? myStories : [],
        }
      : networkPersons[activeViewer.personIndex] || null
    : null;

  const personStories = Array.isArray(activePerson?.stories) ? activePerson.stories : [];
  const activeStory = personStories[activeViewer?.storyIndex] || null;

  // If opened directly to view a story, closing or finishing the story closes the modal
  useEffect(() => {
    if (!activeViewer || !activeStory) {
      onClose();
    }
  }, [activeViewer, activeStory, onClose]);

  const goToNextStory = useCallback(() => {
    if (!activeViewer) return;

    const currentStories =
      activeViewer.type === "my"
        ? (Array.isArray(myStories) ? myStories : [])
        : networkPersons[activeViewer.personIndex]?.stories || [];

    if (activeViewer.storyIndex < currentStories.length - 1) {
      setActiveViewer((curr) => ({
        ...curr,
        storyIndex: curr.storyIndex + 1,
      }));
    } else {
      if (activeViewer.type === "my") {
        if (networkPersons.length > 0) {
          const firstWithStories = networkPersons.findIndex(
            (p) => Array.isArray(p?.stories) && p.stories.length > 0
          );
          if (firstWithStories === -1) {
            setActiveViewer(null);
          } else {
            setActiveViewer({
              type: "network",
              personIndex: firstWithStories,
              storyIndex: 0,
            });
          }
        } else {
          setActiveViewer(null);
        }
      } else {
        // Skip persons whose stories emptied (deleted while viewing).
        let next = activeViewer.personIndex + 1;
        while (next < networkPersons.length && !(networkPersons[next]?.stories || []).length) {
          next++;
        }
        if (next < networkPersons.length) {
          setActiveViewer({
            type: "network",
            personIndex: next,
            storyIndex: 0,
          });
        } else {
          setActiveViewer(null);
        }
      }
    }
  }, [activeViewer, myStories, networkPersons]);

  const goToPrevStory = useCallback(() => {
    if (!activeViewer) return;

    if (activeViewer.storyIndex > 0) {
      setActiveViewer((curr) => ({
        ...curr,
        storyIndex: curr.storyIndex - 1,
      }));
    } else {
      if (activeViewer.type === "network") {
        if (activeViewer.personIndex > 0) {
          const prevPersonIndex = activeViewer.personIndex - 1;
          const prevPersonStories = networkPersons[prevPersonIndex]?.stories || [];
          if (prevPersonStories.length === 0) return;
          setActiveViewer({
            type: "network",
            personIndex: prevPersonIndex,
            storyIndex: prevPersonStories.length - 1,
          });
        } else if ((myStories || []).length > 0) {
          setActiveViewer({
            type: "my",
            personIndex: 0,
            storyIndex: myStories.length - 1,
          });
        }
      }
    }
  }, [activeViewer, myStories, networkPersons]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        if (activeViewer) {
          setActiveViewer(null);
        } else {
          onClose();
        }
      } else if (e.key === "ArrowRight" && activeViewer) {
        goToNextStory();
      } else if (e.key === "ArrowLeft" && activeViewer) {
        goToPrevStory();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeViewer, onClose, goToNextStory, goToPrevStory]);

  useEffect(() => {
    if (activeViewer?.type !== "network" || !activeStory?.id) return;
    try {
      const viewed = JSON.parse(localStorage.getItem("viewedStories") || "[]");
      if (!viewed.includes(activeStory.id)) {
        viewed.push(activeStory.id);
        localStorage.setItem("viewedStories", JSON.stringify(viewed));
        window.dispatchEvent(new Event("pulse:story-viewed"));
      }
    } catch {}
    // Record the view server-side for the owner's viewers list once per viewed story
    viewStatus(activeStory.id);
  }, [activeViewer?.type, activeStory?.id, viewStatus]);

  // Reset the viewers panel whenever the viewed story changes
  useEffect(() => {
    queueMicrotask(() => {
      setShowViewers(false);
      setViewersList([]);
    });
  }, [activeStory?.id]);

  const handleReplyToStory = () => {
    if (activeViewer?.type !== "network" || !activePerson) return;
    setSelectedChat({
      id: activePerson.id,
      name: activePerson.user,
      type: "user",
      profilePic: activePerson.avatar,
    });
    onClose();
  };

  const toggleViewers = async () => {
    if (showViewers) {
      setShowViewers(false);
      return;
    }
    setShowViewers(true);
    setViewersLoading(true);
    const list = await getStatusViewers(activeStory?.id);
    setViewersList(list);
    setViewersLoading(false);
  };

  const handleDeleteMyStory = async (storyId, e) => {
    e?.stopPropagation();
    try {
      await deleteStatus(storyId);
      const updated = myStories.filter((s) => s.id !== storyId);
      if (updated.length === 0) {
        setActiveViewer(null);
      } else if (activeViewer?.storyIndex >= updated.length) {
        setActiveViewer((curr) => ({
          ...curr,
          storyIndex: updated.length - 1,
        }));
      }
    } catch (error) {
      console.error("Failed to delete status", error);
    }
  };

  return (
    <div 
      ref={panelRef}
      className="story-stage motion-panel fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex items-center justify-center p-4 max-md:p-0 select-none"
      onClick={dismiss}
    >
      {/* Story Viewer Overlay */}
      {activeViewer && activePerson && activeStory ? (
        <div
          data-story-card=""
          role="dialog"
          aria-modal="true"
          aria-label="Status updates"
          className="relative w-full max-w-sm h-[580px] max-h-[88vh] rounded-3xl overflow-hidden shadow-2xl flex flex-col justify-between p-5 md:p-6 max-md:pt-[max(1.25rem,env(safe-area-inset-top))] max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))] select-none max-md:max-w-none max-md:w-full max-md:h-full max-md:max-h-full max-md:rounded-none"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={() => setIsPaused(true)}
          onMouseUp={() => setIsPaused(false)}
          onMouseLeave={() => setIsPaused(false)}
          onTouchCancel={() => setIsPaused(false)}
          onTouchStart={() => setIsPaused(true)}
          onTouchEnd={() => setIsPaused(false)}
        >
          {/* Background: photo/video fills the frame, else gradient */}
          {activeStory.mediaUrl ? (
            <>
              {activeStory.mediaType === "video" ? (
                <video
                  src={activeStory.mediaUrl}
                  autoPlay
                  muted
                  loop
                  playsInline
                  controls
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <img
                  src={activeStory.mediaUrl}
                  alt="Status"
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/60 pointer-events-none" />
            </>
          ) : (
            <div className="absolute inset-0 -z-10 transition-colors" style={{ background: statusBackground(activeStory.bg) }} />
          )}

          {/* Progress Bars */}
          <div className="flex gap-1.5 w-full z-20">
            {activePerson.stories.map((s, idx) => (
              <div key={s.id} className="flex-1 h-1 bg-white/25 rounded-full overflow-hidden">
                {idx < activeViewer.storyIndex && <div className="h-full w-full bg-white" />}
                {idx === activeViewer.storyIndex &&
                  <StoryProgress paused={isPaused || showViewers} advance={goToNextStory} />}
              </div>
            ))}
          </div>

          {/* Top User Info & Actions */}
          <div className="flex items-center justify-between mt-3 text-white z-20">
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 text-sm"><ChatAvatar name={activePerson.user} src={activePerson.avatar} /></span>
              <div>
                <p className="font-semibold text-xs leading-tight text-white">{activePerson.user}</p>
                <p className="text-[10px] text-white/80">
                  {activeStory.time}
                  {activePerson.stories.length > 1 && (
                    <span className="ml-1 text-white/70">
                      • {activeViewer.storyIndex + 1}/{activePerson.stories.length}
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {activeViewer.type === "my" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleViewers();
                  }}
                  className="p-1.5 rounded-full hover:bg-black/25 text-white/80 hover:text-white transition-colors flex items-center gap-1"
                  title="Seen by"
                 aria-label="Seen by">
                  <Eye size={15} />
                  {(activeStory.viewersCount ?? 0) > 0 && (
                    <span className="text-[10px] font-bold">{activeStory.viewersCount}</span>
                  )}
                </button>
              )}
              {activeViewer.type === "my" && (
                <button
                  type="button"
                  onClick={(e) => handleDeleteMyStory(activeStory.id, e)}
                  className="p-1.5 rounded-full hover:bg-black/25 text-white/80 hover:text-red-300 transition-colors"
                  title="Delete this status update"
                 aria-label="Delete this status update">
                  <Trash2 size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={dismiss}
                className="p-1.5 rounded-full hover:bg-black/25 text-white transition-colors"
                title="Close"
               aria-label="Close">
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Story Text Content with click-to-navigate touch zones */}
          <div className="flex-1 relative flex items-center justify-center text-center px-4 z-10 my-4">
            <div
              className="absolute left-0 top-0 bottom-0 w-[30%] cursor-pointer z-10"
              onClick={(e) => {
                e.stopPropagation();
                goToPrevStory();
              }}
              title="Previous"
            />
            <div
              className="absolute right-0 top-0 bottom-0 w-[70%] cursor-pointer z-10"
              onClick={(e) => {
                e.stopPropagation();
                goToNextStory();
              }}
              title="Next"
            />

            <p className="text-white text-xl md:text-2xl font-medium leading-relaxed drop-shadow-md pointer-events-none">
              {activeStory.mediaUrl ? "" : activeStory.text}
            </p>
            {activeStory.mediaUrl && activeStory.text ? (
              <div className="absolute bottom-1 inset-x-2 z-10 text-center pointer-events-none">
                <p className="inline-block text-white text-sm leading-relaxed drop-shadow-md bg-black/35 backdrop-blur-sm px-3 py-1.5 rounded-2xl">
                  {activeStory.text}
                </p>
              </div>
            ) : null}
          </div>

          {/* Bottom Navigation Controls */}
          <div className="flex justify-between items-center z-20">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goToPrevStory();
              }}
              disabled={activeViewer.type === "my" && activeViewer.storyIndex === 0}
              className="p-2 rounded-full bg-black/25 text-white disabled:opacity-20 hover:bg-black/40 transition-colors"
              title="Previous story"
             aria-label="Previous story">
              <ChevronLeft size={18} />
            </button>

            <span className="text-[11px] text-white/70 font-medium">
              {activePerson.stories.length > 1
                ? `${activeViewer.storyIndex + 1} of ${activePerson.stories.length}`
                : "1 status update"}
            </span>

            <div className="flex items-center gap-2">
              {activeViewer.type === "network" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleReplyToStory();
                  }}
                  className="p-2 rounded-full bg-black/25 text-white hover:bg-black/40 transition-colors"
                  title="Reply to story"
                 aria-label="Reply to story">
                  <MessageCircle size={18} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goToNextStory();
                }}
                className="p-2 rounded-full bg-black/25 text-white hover:bg-black/40 transition-colors"
                title="Next story"
               aria-label="Next story">
                <ChevronRight size={18} />
              </button>
            </div>
          </div>

          {/* Viewers bottom sheet (own stories) */}
          {showViewers && activeViewer.type === "my" && (
            <div
              className="story-viewers absolute inset-x-0 bottom-0 z-30 max-h-[48%] overflow-y-auto bg-black/75 backdrop-blur-xl rounded-t-3xl p-4 animate-slideUp"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Eye size={13} /> Viewed by
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowViewers(false);
                  }}
                  className="p-1 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <X size={14} />
                </button>
              </div>
              {viewersLoading ? (
                <div className="flex items-center justify-center py-6 gap-2 text-white/70">
                  <Loader size={16} className="animate-spin" />
                  <span className="text-xs">Loading…</span>
                </div>
              ) : viewersList.length === 0 ? (
                <p className="text-xs text-white/60 text-center py-4">No views yet.</p>
              ) : (
                <div className="space-y-1">
                  {viewersList.map((v) => (
                    <div key={v._id} className="flex items-center justify-between gap-2 py-1.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="person-avatar w-8 h-8 text-sm shrink-0"><ChatAvatar name={v.username} src={v.profilePic} /></span>
                        <span className="text-xs font-semibold text-white truncate">{v.username}</span>
                      </div>
                      <span className="text-[10px] text-white/60 shrink-0">
                        {formatSafeTime(v.at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};

export default StatusModal;
