import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useBackHandler } from "../lib/backNavigation";
import { answerPrompt, usePrompts } from "../lib/prompts";

function Prompt({ prompt }) {
  const dialog = useRef(null);
  const cancel = () => answerPrompt(prompt);
  useBackHandler(true, cancel, "pulse-prompt");
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  return createPortal(
    <dialog ref={dialog} className="pulse-prompt" aria-labelledby="prompt-title" aria-describedby="prompt-message"
      onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); cancel(); }}
      onClick={e => { if (e.target === e.currentTarget) cancel(); }}>
      <form onSubmit={e => {
        e.preventDefault();
        answerPrompt(prompt, prompt.input ? e.currentTarget.elements.reason.value : true);
      }}>
        <h2 id="prompt-title">{prompt.title}</h2>
        <p id="prompt-message" dir="auto">{prompt.message}</p>
        {prompt.input && <input name="reason" aria-label="Reason (optional)" placeholder="Reason (optional)" />}
        <footer>
          {(prompt.confirm || prompt.input) && <button type="button" onClick={cancel}>Cancel</button>}
          <button type="submit" data-danger={prompt.confirm || undefined}>{prompt.action}</button>
        </footer>
      </form>
    </dialog>, document.body
  );
}

export default function PulsePrompt() {
  const prompt = usePrompts(queue => queue[0]);
  useLayoutEffect(() => () => {
    // Never carry an unanswered action into a different login session.
    for (const item of usePrompts.getState()) answerPrompt(item);
  }, []);
  return prompt ? <Prompt key={prompt.id} prompt={prompt} /> : null;
}
