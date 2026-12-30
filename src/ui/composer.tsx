import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, ModalHead } from "./modal";
import { bytesFromBase64 } from "../attach/bytes";
import {
  ATTACH_ACTIONS,
  PROMPT_SNIPPETS,
  atQuery,
  httpUrl,
  insertCompletion,
  isImageName,
  mimeFor,
  readyToSend,
  sizeProblem,
  type ComposerDraft,
} from "../attach/model";
import { uploadFile, uploadImage } from "../attach/upload";
import { isTauri } from "../bridge/link";
import { type SendMode, type SlashCommand } from "../chat/native";
import { quoteExcerpt, type QuoteDraft } from "../chat/quote";
import { formatBytes as formatSize } from "../files/refs";
import type { MessageKey } from "../i18n";
import { formatElapsed, joinTranscript, type VoiceProblem } from "../voice/recording";
import {
  ArrowUpIcon,
  CheckIcon,
  ClipboardIcon,
  ConversationIcon,
  FileIcon,
  FolderIcon,
  ImageIcon,
  LinkIcon,
  MicIcon,
  PlusIcon,
  SnippetIcon,
  StopIcon,
} from "./icons";
import { useOverlay } from "./overlays";
import {
  anchoredMenuOpen,
  mentionListVisible,
  slashListVisible,
  useOutsideOverlay,
} from "./popovers";
import { useSpeech } from "./speech-context";
import { useVoiceConversation, type ReplyView } from "./useVoiceConversation";
import { useVoiceInput } from "./useVoiceInput";

interface PickedNative {
  name: string;
  mime: string;
  size: number;
  data_base64: string;
}

function androidDevice(): boolean {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

const VOICE_PROBLEMS: Record<VoiceProblem, MessageKey> = {
  denied: "voice.denied",
  noMic: "voice.noMic",
  busyMic: "voice.busyMic",
  unsupported: "voice.unsupported",
  empty: "voice.empty",
  failed: "voice.failed",
};

const ICONS = {
  files: FileIcon,
  folder: FolderIcon,
  images: ImageIcon,
  paste: ClipboardIcon,
  url: LinkIcon,
  snippets: SnippetIcon,
} as const;

export function Composer(props: {
  t: (key: MessageKey) => string;
  streaming: boolean;
  disabled: boolean;
  placeholder: string;
  quote: QuoteDraft | null;
  onCancelQuote: () => void;
  serverUrl: string;
  profile: string;
  room: boolean;
  sessionId: string | null;
  onComplete: (word: string) => Promise<{ text: string; display: string }[]>;
  queue: { id: string; text: string }[];
  onEditQueue: (id: string, text: string) => void;
  onRemoveQueue: (id: string) => void;
  onSlash: (query: string) => Promise<SlashCommand[]>;
  onSend: (text: string, drafts: ComposerDraft[], mode?: SendMode) => Promise<boolean>;
  onStop: () => void;
  bindDrop?: (add: (files: File[]) => void) => void;
  /** The newest assistant message, for reading it aloud in hands-free conversation. */
  lastReply?: ReplyView | null;
}) {
  const { t } = props;
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<ComposerDraft[]>([]);
  const [menu, setMenu] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlValue, setUrlValue] = useState("");
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [hint, setHint] = useState("");
  const [matches, setMatches] = useState<{ text: string; display: string }[]>([]);
  const [slash, setSlash] = useState<SlashCommand[]>([]);
  const [modes, setModes] = useState(false);
  const [focused, setFocused] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const outside = useOutsideOverlay(formRef);
  const filesInput = useRef<HTMLInputElement>(null);
  const imagesInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const android = androidDevice();
  const voice = useVoiceInput({
    serverUrl: props.serverUrl,
    profile: props.profile,
    onText: (spoken) => {
      setText((current) => joinTranscript(current, spoken));
      setHint("");
      // On a phone the keyboard would cover the thread; the words are already in the field.
      if (!android) window.setTimeout(() => box.current?.focus(), 0);
    },
    onProblem: (problem, detail) => showVoiceProblem(problem, detail),
  });
  const speech = useSpeech();
  const showVoiceProblem = (problem: VoiceProblem, detail: string, spoken = false) => {
    const key: MessageKey = !spoken
      ? VOICE_PROBLEMS[problem]
      : problem === "unsupported"
        ? "voice.speakUnsupported"
        : problem === "denied"
          ? "voice.speakBlocked"
          : "voice.speakFailed";
    const line = t(key);
    setHint(problem === "failed" && detail ? `${line} ${detail}` : line);
  };
  const conversation = useVoiceConversation({
    voice,
    speech,
    streaming: props.streaming,
    lastReply: props.lastReply ?? null,
    onSend: (spoken) => props.onSend(spoken, [], "send"),
    onProblem: (problem, detail) => showVoiceProblem(problem, detail),
  });
  const speechProblem = speech.problem;
  useEffect(() => {
    if (speechProblem) showVoiceProblem(speechProblem.problem, speechProblem.detail, true);
    // Only a new failure changes the line.
  }, [speechProblem]);
  // A room has several voices answering; hands-free talks to one bot.
  const conversationOk = voice.supported && !props.room;
  const endConversation = conversation.end;
  useEffect(() => {
    if (props.room || props.disabled) endConversation();
  }, [props.room, props.disabled, endConversation]);
  const listening = voice.state === "recording";
  const transcribing = voice.state === "transcribing";
  const voiceBusy = listening || transcribing || conversation.active;

  useEffect(() => {
    const node = folderInput.current;
    node?.setAttribute("webkitdirectory", "");
    node?.setAttribute("directory", "");
  }, []);
  useEffect(() => {
    props.bindDrop?.((incoming) => {
      void addBrowserFiles(incoming, false);
    });
  });

  const query = atQuery(text, box.current?.selectionStart ?? text.length);
  const covered = outside || urlOpen || snippetsOpen;
  const slashWanted = slashListVisible({ focused, text, dismissedText: slashDismissed, covered });
  const mentionWanted = mentionListVisible({
    focused,
    query,
    dismissed: mentionDismissed,
    covered,
  });
  const attachOpen = anchoredMenuOpen(menu, covered);
  const modesOpen = anchoredMenuOpen(modes, covered);
  // One surface: Escape already clears every composer popup together.
  const composerPop = attachOpen || modesOpen || slashWanted || mentionWanted;
  useOverlay("composer", composerPop, () => {
    setMenu(false);
    setModes(false);
    setSlash([]);
    setMatches([]);
    setSlashDismissed(textRef.current);
    setMentionDismissed(true);
  });
  useEffect(() => {
    if (!mentionWanted || !query) {
      setMatches((current) => (current.length === 0 ? current : []));
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void props.onComplete(query).then((items) => {
        if (!cancelled) setMatches(items.slice(0, 8));
      });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [props, query, mentionWanted]);

  const slashPrefix = slashWanted ? text.trim().slice(1) : null;
  useEffect(() => {
    if (slashPrefix === null) {
      setSlash((current) => (current.length === 0 ? current : []));
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void props.onSlash(slashPrefix).then((items) => {
        if (!cancelled) setSlash(items.slice(0, 8));
      });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [props, slashPrefix]);

  useEffect(() => {
    if (!covered) return;
    setMenu(false);
    setModes(false);
    setSlash([]);
    setMatches([]);
    setSlashDismissed(textRef.current);
    setMentionDismissed(true);
  }, [covered]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      cancelVoice.current();
      setModes(false);
      setMenu(false);
      setMatches([]);
      setSlash([]);
      setSlashDismissed(textRef.current);
      setMentionDismissed(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cancelVoice = useRef(voice.cancel);
  cancelVoice.current = conversation.active
    ? conversation.end
    : voice.state === "idle"
      ? () => {}
      : voice.cancel;

  const submit = useMemo(
    () =>
      async (mode: SendMode = "send") => {
        if (busy.current || !readyToSend(text, drafts)) return;
        busy.current = true;
        const next = text;
        const attached = drafts;
        // The box empties at once, so what is typed during the send is kept.
        setText("");
        setDrafts([]);
        setMenu(false);
        setModes(false);
        setSlash([]);
        setMatches([]);
        setSlashDismissed(null);
        setMentionDismissed(false);
        let sent = false;
        try {
          sent = await props.onSend(next, attached, mode);
        } finally {
          if (sent) {
            setHint("");
            for (const draft of attached)
              if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
          } else {
            // Give back what did not go out, ahead of anything typed since.
            setText((typed) => (typed.trim() ? `${next}\n\n${typed}` : next));
            setDrafts((added) => [...attached, ...added]);
          }
          busy.current = false;
        }
      },
    [props, text, drafts],
  );

  const patch = (id: string, next: Partial<ComposerDraft>) => {
    setDrafts((current) =>
      current.map((draft) => (draft.id === id ? { ...draft, ...next } : draft)),
    );
  };

  const addDraft = (draft: ComposerDraft) => {
    setDrafts((current) => [...current, draft]);
    setMenu(false);
    setHint("");
  };

  const failSize = (kind: "file" | "image") => {
    const problem = sizeProblem(Number.MAX_SAFE_INTEGER, kind, props.room);
    const limit = formatSize(
      problem === "room" ? 15_000_000 : kind === "image" ? 25 * 1024 * 1024 : 16 * 1024 * 1024,
    );
    if (problem === "room") return t("attach.roomTooLarge").replace("{limit}", limit);
    if (kind === "image") return t("attach.imageTooLarge").replace("{limit}", limit);
    return t("attach.tooLarge").replace("{limit}", limit);
  };

  const storeBytes = async (name: string, mime: string, bytes: Uint8Array, image: boolean) => {
    const kind = image ? "image" : "file";
    const problem = sizeProblem(bytes.byteLength, kind, props.room);
    const id = crypto.randomUUID();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const previewUrl = image
      ? URL.createObjectURL(new Blob([copy], { type: mime || "image/png" }))
      : undefined;
    addDraft({
      id,
      kind,
      name,
      size: bytes.byteLength,
      mime: mime || mimeFor(name),
      progress: problem ? 100 : props.room ? 100 : 8,
      error: problem ? failSize(kind) : "",
      bytes,
      previewUrl,
    });
    if (problem || props.room) return;
    try {
      const uploaded = image
        ? await uploadImage(props.serverUrl, props.profile, name, mime, bytes, (progress) =>
            patch(id, { progress }),
          )
        : await uploadFile(props.serverUrl, props.profile, name, mime, bytes, (progress) =>
            patch(id, { progress }),
          );
      patch(id, {
        progress: 100,
        uploadedPath: uploaded.path,
        stagedUpload: "stagedUpload" in uploaded ? uploaded.stagedUpload : null,
        error: "",
      });
    } catch (error) {
      patch(id, {
        progress: 100,
        error:
          error instanceof Error && error.message && error.message !== "upload"
            ? error.message
            : t("attach.failed"),
      });
    }
  };

  const addBrowserFiles = async (list: File[], images: boolean) => {
    const files = [...list];
    if (files.length === 0) {
      setHint(t("attach.empty"));
      return;
    }
    for (const file of files) {
      const image = images || isImageName(file.name, file.type);
      const bytes = new Uint8Array(await file.arrayBuffer());
      await storeBytes(file.name, file.type, bytes, image);
    }
  };

  const pickNative = async (kind: "files" | "images" | "folder") => {
    if (!isTauri() || android) return false;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (kind === "folder") {
        const picked = await invoke<string>("pick_folder");
        if (picked)
          addDraft({
            id: crypto.randomUUID(),
            kind: "folder",
            name: picked.split(/[/\\]/).pop() || picked,
            size: 0,
            mime: "",
            progress: 100,
            error: "",
            folderPath: picked,
          });
        return true;
      }
      const picked = await invoke<PickedNative[]>("pick_files", { imagesOnly: kind === "images" });
      for (const file of picked) {
        await storeBytes(
          file.name,
          file.mime,
          bytesFromBase64(file.data_base64),
          kind === "images" || isImageName(file.name, file.mime),
        );
      }
      return true;
    } catch {
      return false;
    }
  };

  const pasteImages = async () => {
    try {
      const items = await navigator.clipboard.read();
      let found = false;
      for (const item of items) {
        const type = item.types.find((entry) => entry.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        await storeBytes("clipboard.png", type, bytes, true);
        found = true;
      }
      if (!found) setHint(t("attach.empty"));
    } catch {
      setHint(t("attach.failed"));
    }
  };

  const run = async (action: (typeof ATTACH_ACTIONS)[number]) => {
    if (action === "files") {
      if (await pickNative("files")) return;
      filesInput.current?.click();
      return;
    }
    if (action === "folder") {
      if (await pickNative("folder")) return;
      folderInput.current?.click();
      return;
    }
    if (action === "images") {
      if (await pickNative("images")) return;
      imagesInput.current?.click();
      return;
    }
    if (action === "paste") {
      setMenu(false);
      await pasteImages();
      return;
    }
    if (action === "url") {
      setMenu(false);
      setUrlOpen(true);
      return;
    }
    setMenu(false);
    setSnippetsOpen(true);
  };

  const canSend = readyToSend(text, drafts);

  return (
    <form
      ref={formRef}
      className={android ? "composer sheet-host" : "composer"}
      onSubmit={(event) => {
        event.preventDefault();
        if (props.streaming) {
          if (canSend) {
            setModes(true);
            return;
          }
          props.onStop();
          return;
        }
        if (props.disabled || !canSend) return;
        void submit();
      }}
    >
      {props.queue.length > 0 ? (
        <ul className="queue-list" data-testid="queue-list">
          {props.queue.map((item) => (
            <li key={item.id}>
              <input
                aria-label={t("queue.edit")}
                value={item.text}
                onChange={(event) => props.onEditQueue(item.id, event.target.value)}
              />
              <button
                type="button"
                aria-label={t("queue.remove")}
                onClick={() => props.onRemoveQueue(item.id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {props.quote ? (
        <div className="quote-bar" data-testid="quote-bar">
          <span>
            <strong>{props.quote.author}</strong>
            <span>{quoteExcerpt(props.quote.excerpt)}</span>
          </span>
          <button
            type="button"
            className="ghost"
            aria-label={t("reply.cancel")}
            onClick={props.onCancelQuote}
          >
            ×
          </button>
        </div>
      ) : null}
      {drafts.length > 0 ? (
        <ul className="attach-chips" data-testid="attach-chips">
          {drafts.map((draft) => (
            <li key={draft.id} className={draft.error ? "attach-chip bad" : "attach-chip"}>
              {draft.previewUrl ? (
                <img src={draft.previewUrl} alt="" />
              ) : (
                <i aria-hidden="true">
                  {draft.kind === "folder" ? "DIR" : draft.kind === "url" ? "URL" : "FILE"}
                </i>
              )}
              <span>
                <strong>{draft.name}</strong>
                <small>
                  {draft.size ? formatSize(draft.size) : draft.url || draft.folderPath || ""}
                  {draft.progress < 100 ? ` · ${draft.progress}%` : ""}
                  {draft.error ? ` · ${draft.error}` : ""}
                </small>
                {draft.progress < 100 ? (
                  <b className="attach-bar" style={{ width: `${draft.progress}%` }} />
                ) : null}
              </span>
              <button
                type="button"
                aria-label={t("attach.remove")}
                onClick={() => {
                  if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
                  setDrafts((current) => current.filter((item) => item.id !== draft.id));
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {hint ? <p className="attach-error">{hint}</p> : null}
      <button
        type="button"
        className="attach-open"
        data-testid="attach-open"
        aria-label={t("attach.open")}
        aria-expanded={attachOpen}
        disabled={props.disabled}
        onClick={() => setMenu((open) => !open)}
      >
        <PlusIcon />
      </button>
      {attachOpen ? (
        <div
          className={android ? "attach-menu sheet" : "attach-menu"}
          data-testid="attach-menu"
          role="menu"
        >
          {ATTACH_ACTIONS.map((action) => {
            const Icon = ICONS[action];
            const label =
              action === "files"
                ? "attach.files"
                : action === "folder"
                  ? "attach.folder"
                  : action === "images"
                    ? "attach.images"
                    : action === "paste"
                      ? "attach.paste"
                      : action === "url"
                        ? "attach.url"
                        : "attach.snippets";
            return (
              <button
                key={action}
                type="button"
                role="menuitem"
                data-testid={`attach-${action}`}
                onClick={() => void run(action)}
              >
                <Icon />
                <span>{t(label)}</span>
              </button>
            );
          })}
          {android ? (
            <button
              type="button"
              role="menuitem"
              data-testid="attach-camera"
              onClick={() => cameraInput.current?.click()}
            >
              <ImageIcon />
              <span>{t("attach.camera")}</span>
            </button>
          ) : null}
          <p className="attach-tip">{t("attach.tip")}</p>
        </div>
      ) : null}
      <textarea
        ref={box}
        data-testid="composer"
        aria-label={t("chat.messageLabel")}
        rows={2}
        value={text}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.form?.contains(next)) return;
          setFocused(false);
          setMenu(false);
          setModes(false);
          setSlash([]);
          setMatches([]);
        }}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (slashDismissed !== null && slashDismissed !== next) setSlashDismissed(null);
          setMentionDismissed(false);
        }}
        onPaste={(event) => {
          const files = [...event.clipboardData.files].filter((file) =>
            file.type.startsWith("image/"),
          );
          if (files.length === 0) return;
          event.preventDefault();
          void addBrowserFiles(files, true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setMenu(false);
            setMatches([]);
            setModes(false);
            setSlash([]);
            setSlashDismissed(text);
            setMentionDismissed(true);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (props.disabled || !canSend) return;
            if (props.streaming) {
              setModes(true);
              return;
            }
            void submit();
          }
        }}
      />
      {slashWanted && slash.length > 0 ? (
        <ul className="at-list" data-testid="slash-list">
          {slash.map((item) => (
            <li key={item.name}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setText(`${item.name} `);
                  setSlash([]);
                  setSlashDismissed(null);
                }}
              >
                <strong>{item.name}</strong>
                {item.description ? <small>{item.description}</small> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {mentionWanted && matches.length > 0 ? (
        <ul className="at-list" data-testid="at-list">
          {matches.map((item) => (
            <li key={item.text}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const caret = box.current?.selectionStart ?? text.length;
                  const next = insertCompletion(text, caret, item.text);
                  setText(next.text);
                  setMatches([]);
                  setMentionDismissed(false);
                }}
              >
                {item.display}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {modesOpen ? (
        <div className="send-modes" data-testid="send-modes" role="menu">
          <button
            type="button"
            data-testid="send-steer"
            onClick={() => {
              setModes(false);
              void submit("steer");
            }}
          >
            {t("send.steer")}
          </button>
          <button
            type="button"
            data-testid="send-queue"
            onClick={() => {
              setModes(false);
              void submit("queue");
            }}
          >
            {t("send.queue")}
          </button>
          <button
            type="button"
            data-testid="send-stop-send"
            onClick={() => {
              setModes(false);
              void submit("stop-send");
            }}
          >
            {t("send.stopSend")}
          </button>
          <button
            type="button"
            data-testid="send-btw"
            onClick={() => {
              setModes(false);
              void submit("btw");
            }}
          >
            {t("send.btw")}
          </button>
          <button
            type="button"
            data-testid="send-background"
            onClick={() => {
              setModes(false);
              void submit("background");
            }}
          >
            {t("send.background")}
          </button>
        </div>
      ) : null}
      {voiceBusy ? (
        <div
          className={
            listening && (!conversation.active || voice.heard)
              ? "voice-bar listening"
              : conversation.phase === "speaking"
                ? "voice-bar speaking"
                : "voice-bar"
          }
          data-testid="voice-bar"
          role="status"
          aria-live="polite"
        >
          <i aria-hidden="true" />
          <span>
            {listening
              ? t(conversation.active && !voice.heard ? "voice.yourTurn" : "voice.listening")
              : transcribing
                ? t("voice.transcribing")
                : conversation.phase === "speaking"
                  ? t("voice.speaking")
                  : t("voice.waiting")}
          </span>
          {listening && (!conversation.active || voice.heard) ? (
            <time>{formatElapsed(voice.elapsed)}</time>
          ) : null}
        </div>
      ) : null}
      <div className="composer-actions">
        {voiceBusy ? (
          <button
            type="button"
            className="ghost"
            data-testid="voice-cancel"
            aria-label={t(conversation.active ? "voice.endConversation" : "voice.cancel")}
            title={t(conversation.active ? "voice.endConversation" : "voice.cancel")}
            onClick={conversation.active ? conversation.end : voice.cancel}
          >
            ×
          </button>
        ) : null}
        {listening ? (
          <button
            type="button"
            className="send voice-done"
            data-testid="voice-done"
            aria-label={t("voice.done")}
            title={t("voice.done")}
            onClick={voice.stop}
          >
            <CheckIcon />
          </button>
        ) : null}
        {conversation.phase === "speaking" ? (
          <button
            type="button"
            className="send voice-done"
            data-testid="voice-interrupt"
            aria-label={t("voice.interrupt")}
            title={t("voice.interrupt")}
            onClick={conversation.interrupt}
          >
            <MicIcon />
          </button>
        ) : null}
        {conversationOk && !voiceBusy && voice.state === "idle" ? (
          <button
            type="button"
            className="ghost voice-start"
            data-testid="voice-conversation"
            aria-label={t("voice.conversation")}
            title={t("voice.conversation")}
            disabled={props.disabled || props.streaming}
            onClick={() => {
              setHint("");
              conversation.start();
            }}
          >
            <ConversationIcon />
          </button>
        ) : null}
        {voice.supported && !conversation.active && voice.state === "idle" ? (
          <button
            type="button"
            className="ghost voice-start"
            data-testid="voice-start"
            aria-label={t("voice.start")}
            title={t("voice.start")}
            disabled={props.disabled}
            onClick={() => {
              setHint("");
              void voice.start();
            }}
          >
            <MicIcon />
          </button>
        ) : null}
        {!voiceBusy && props.streaming && canSend ? (
          <button
            type="button"
            className="ghost"
            data-testid="stop"
            aria-label={t("chat.stop")}
            onClick={props.onStop}
          >
            <StopIcon />
          </button>
        ) : null}
        {!voiceBusy && !props.streaming && canSend ? (
          <button
            type="button"
            className="text-btn"
            data-testid="send-more"
            aria-label={t("send.more")}
            onClick={() => setModes((open) => !open)}
          >
            ⋯
          </button>
        ) : null}
        {voiceBusy ? null : (
          <button
            className="send"
            data-testid="send"
            type="submit"
            aria-label={props.streaming && !canSend ? t("chat.stop") : t("chat.send")}
            disabled={props.streaming ? false : props.disabled || !canSend}
          >
            {props.streaming && !canSend ? <StopIcon /> : <ArrowUpIcon />}
          </button>
        )}
      </div>
      <input
        ref={filesInput}
        type="file"
        multiple
        hidden
        data-testid="attach-file-input"
        onChange={(event) => {
          const list = event.target.files;
          if (list) void addBrowserFiles([...list], false);
          event.target.value = "";
        }}
      />
      <input
        ref={imagesInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const list = event.target.files;
          if (list) void addBrowserFiles([...list], true);
          event.target.value = "";
        }}
      />
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => {
          const list = event.target.files;
          if (list) void addBrowserFiles([...list], true);
          event.target.value = "";
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const list = [...(event.target.files ?? [])];
          const folder = list[0]?.webkitRelativePath.split("/")[0];
          if (folder)
            addDraft({
              id: crypto.randomUUID(),
              kind: "folder",
              name: folder,
              size: 0,
              mime: "",
              progress: 100,
              error: "",
              folderPath: folder,
            });
          else setHint(t("attach.empty"));
          event.target.value = "";
        }}
      />
      {urlOpen ? (
        <Modal label={t("attach.urlTitle")} onClose={() => setUrlOpen(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const url = httpUrl(urlValue);
              if (!url) {
                setHint(t("attach.badUrl"));
                return;
              }
              addDraft({
                id: crypto.randomUUID(),
                kind: "url",
                name: url,
                size: 0,
                mime: "",
                progress: 100,
                error: "",
                url,
              });
              setUrlValue("");
              setUrlOpen(false);
            }}
          >
            <ModalHead
              title={t("attach.urlTitle")}
              closeLabel={t("nav.close")}
              onClose={() => setUrlOpen(false)}
            />
            <label>
              URL
              <input
                data-testid="attach-url-input"
                value={urlValue}
                placeholder={t("attach.urlPlaceholder")}
                onChange={(event) => setUrlValue(event.target.value)}
              />
            </label>
            <div className="choices">
              <button className="quiet" type="button" onClick={() => setUrlOpen(false)}>
                {t("tasks.cancel")}
              </button>
              <button className="primary" type="submit">
                {t("attach.add")}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
      {snippetsOpen ? (
        <Modal label={t("attach.snippetsTitle")} onClose={() => setSnippetsOpen(false)}>
          <form onSubmit={(event) => event.preventDefault()}>
            <ModalHead
              title={t("attach.snippetsTitle")}
              closeLabel={t("nav.close")}
              onClose={() => setSnippetsOpen(false)}
            />
            <div className="snippet-list">
              {PROMPT_SNIPPETS.map((snippet) => (
                <button
                  key={snippet.id}
                  type="button"
                  data-testid={`snippet-${snippet.id}`}
                  onClick={() => {
                    setText((current) =>
                      current.trim()
                        ? `${current.trim()}\n\n${t(snippet.textKey)}`
                        : t(snippet.textKey),
                    );
                    setSnippetsOpen(false);
                  }}
                >
                  <strong>{t(snippet.labelKey)}</strong>
                  <span>{t(snippet.textKey)}</span>
                </button>
              ))}
            </div>
          </form>
        </Modal>
      ) : null}
    </form>
  );
}
