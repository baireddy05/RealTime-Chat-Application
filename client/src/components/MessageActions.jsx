import { useState } from "react";
import {
  AlarmClock, CheckCircle2, Copy, Forward, Info, Languages, ListChecks, Pencil, Pin,
  PinOff, Plus, Reply, Star, StarOff, Trash2, Volume2, VolumeX,
} from "lucide-react";
import ChatAvatar from "./ChatAvatar";
import EmojiSpan from "./EmojiSpan";
import MessageSheet from "./MessageSheet";
import { QUICK_REACTIONS } from "../lib/emoji";
import { formatSafeTime } from "../lib/formatDate";

function excerpt(message, text) {
  if (message.viewOnce) return "View once";
  if (message.isWhisper) return "Whisper";
  if (text) return text;
  if (message.image) return "Photo";
  if (message.audio) return "Voice message";
  if (message.videoNote) return "Video message";
  if (message.contact) return "Contact";
  if (message.poll) return message.poll.question || "Poll";
  if (message.location) return "Location";
  return message.file?.name || "Attachment";
}

export default function MessageActions({ message, mine, name, photo, starred, speaking, groups, close,
  reply, forward, star, pin, react, moreReactions, info, edit, select, task, remind, translate, speak, remove }) {
  const [error, setError] = useState("");
  const text = message.decryptedText || message.text;
  const editable = mine && ![message.image, message.audio, message.file, message.contact,
    message.videoNote, message.poll, message.location].some(Boolean);
  const run = action => {
    close();
    action();
  };
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      close();
    } catch { setError("Couldn’t copy. Check clipboard access and try again."); }
  }
  const primary = [
    ["Reply", Reply, reply],
    text && ["Copy", Copy, copy],
    ["Forward", Forward, forward],
    [starred ? "Unstar" : "Star", starred ? StarOff : Star, star],
  ].filter(Boolean);
  const tools = [
    [message.isPinned ? "Unpin" : "Pin", message.isPinned ? PinOff : Pin, pin],
    select && ["Select", CheckCircle2, select],
    editable && ["Edit", Pencil, edit],
    ["Message info", Info, info],
    remind && ["Remind me", AlarmClock, remind],
    task && ["Create task", ListChecks, task],
    text && ["Translate", Languages, translate],
    text && [speaking ? "Stop reading" : "Read aloud", speaking ? VolumeX : Volume2, speak],
  ].filter(Boolean);

  return (
    <MessageSheet title="Message actions" onClose={close} summary={
      <div className="message-summary">
        <ChatAvatar name={name} src={photo} />
        <div>
          <div><strong dir="auto">{mine ? "You" : name}</strong>
            <time>{formatSafeTime(message.createdAt)}</time>
          </div>
          <p dir="auto"><EmojiSpan text={excerpt(message, text)} /></p>
        </div>
      </div>
    }>
      <div className="message-emotes" role="group" aria-label="Quick reactions">
        {QUICK_REACTIONS.map(emoji => <button type="button" key={emoji} aria-label={"React " + emoji}
          aria-pressed={Boolean(groups[emoji]?.hasReacted)} onClick={() => run(() => react(emoji))}>
          <span aria-hidden="true"><EmojiSpan text={emoji} /></span>
        </button>)}
        <button type="button" title="More reactions" aria-label="More reactions" onClick={() => run(moreReactions)}><Plus /></button>
      </div>
      <div className="message-primary">
        {primary.map(([label, Icon, action]) => <button type="button" key={label} onClick={action === copy ? copy : () => run(action)}>
          <Icon aria-hidden="true" /><span>{label}</span>
        </button>)}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="message-tools">
        {tools.map(([label, Icon, action]) => <button type="button" key={label} onClick={() => run(action)}>
          <Icon aria-hidden="true" /><span>{label}</span>
        </button>)}
      </div>
      <button type="button" className="message-remove" onClick={() => run(remove)}><Trash2 size={20} />Delete message</button>
    </MessageSheet>
  );
}
