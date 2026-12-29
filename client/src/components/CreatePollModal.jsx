import { usePanelMotion } from "../hooks/usePanelMotion";
import { useState } from "react";
import { createPortal } from "react-dom";
import { X, Plus, Trash2 } from "lucide-react";
import { useBackHandler } from "../lib/backNavigation";

const makeOption = (text = "") => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  text,
});

const CreatePollModal = ({ isOpen, onClose, onSubmit }) => {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(() => [makeOption(), makeOption()]);
  const [multipleAnswers, setMultipleAnswers] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(isOpen, dismiss, "create-poll-modal");

  if (!isOpen) return null;

  const handleAddOption = () => {
    if (options.length < 10) {
      setOptions([...options, makeOption()]);
    }
  };

  const handleRemoveOption = (id) => {
    if (options.length > 2) {
      setOptions(options.filter((opt) => opt.id !== id));
    }
  };

  const handleOptionChange = (id, value) => {
    const capped = value.slice(0, 200);
    setOptions(options.map((opt) => (opt.id === id ? { ...opt, text: capped } : opt)));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    const validOptions = options
      .filter((opt) => opt.text.trim().length > 0)
      .map((opt) => ({ text: opt.text.trim().slice(0, 200), votes: [] }));

    if (question.trim().length === 0 || validOptions.length < 2) {
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await onSubmit({
        question: question.trim().slice(0, 300),
        options: validOptions,
        multipleAnswers,
      });
      if (res?.success === false) return;

      // Reset only on success
      setQuestion("");
      setOptions([makeOption(), makeOption()]);
      setMultipleAnswers(false);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  // Portaled to document.body: ancestor backdrop-blur/filter would otherwise
  // hijack `fixed` positioning and clip the modal to the chat pane.
  const modalContent = (
    <div ref={panelRef} className="panel-overlay panel-sheet fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--modal-backdrop)] motion-panel">
      <div className="fixed inset-0" onClick={dismiss} />
      
      <div data-panel="CreatePoll" role="dialog" aria-modal="true" aria-label="Create Poll" className="relative w-full max-w-md bg-white dark:bg-[#121118] border border-black/10 dark:border-white/10 rounded-2xl shadow-2xl z-10 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02]">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-white">Create Poll</h2>
          <button type="button" aria-label="Close"
            onClick={dismiss}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Question</label>
            <input
              type="text"
              placeholder="Ask a question..."
              value={question}
              maxLength={300}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-500 dark:focus:border-zinc-400 transition-colors"
              autoFocus
            />
          </div>

          <div className="space-y-3">
            <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Options</label>
            {options.map((option, index) => (
              <div key={option.id} className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder={`Option ${index + 1}`}
                  value={option.text}
                  maxLength={200}
                  onChange={(e) => handleOptionChange(option.id, e.target.value)}
                  className="flex-1 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-2.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-500 dark:focus:border-zinc-400 transition-colors"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveOption(option.id)}
                    className="p-2.5 text-red-500 hover:bg-red-500/10 rounded-xl transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
            
            {options.length < 10 && (
              <button
                type="button"
                onClick={handleAddOption}
                className="w-full flex items-center justify-center gap-2 py-2.5 text-xs font-semibold text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 rounded-xl transition-colors mt-2"
              >
                <Plus size={16} />
                <span>Add Option</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-between py-2 border-t border-black/5 dark:border-white/5">
            <span className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Allow multiple answers</span>
            <button
              type="button"
              onClick={() => setMultipleAnswers(!multipleAnswers)}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                multipleAnswers ? "bg-zinc-900 dark:bg-white" : "bg-zinc-300 dark:bg-zinc-700"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#121118] shadow-sm ring-0 transition-transform duration-300 ease-bounce-soft ${
                  multipleAnswers ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || question.trim().length === 0 || options.filter((opt) => opt.text.trim().length > 0).length < 2}
            className="w-full py-3.5 bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-sm font-bold rounded-xl shadow-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-zinc-800 dark:hover:bg-zinc-100 transition-colors"
          >
            {isSubmitting ? "Sending..." : "Send Poll"}
          </button>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default CreatePollModal;
