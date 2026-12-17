import { create } from "zustand";

// Keep an incoming notice from replacing a pending confirmation.
export const usePrompts = create(() => []);
let nextId = 0;

function ask(options) {
  return new Promise(resolve => {
    const prompt = { ...options, id: ++nextId, resolve };
    usePrompts.setState(queue => [...queue, prompt], true);
  });
}

export function answerPrompt(prompt, value = null) {
  if (usePrompts.getState()[0] !== prompt) return;
  usePrompts.setState(queue => queue.slice(1), true);
  prompt.resolve(value);
}

export const showNotice = message => ask({ title: "Pulse", message, action: "OK" });
export const confirmAction = (message, action) => ask({ title: action, message, action, confirm: true });
export const requestReport = name => ask({
  title: "Report spam or abuse", message: `Reporting ${name} will also block them.`,
  action: "Report", input: true,
});
