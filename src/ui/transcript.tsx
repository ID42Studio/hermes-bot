import { useEffect, useMemo, useRef, useState } from "react";
import type { AvatarVisual } from "../bots/avatar-state";
import { directiveProse, splitDirectives } from "../chat/directives";
import { canReply, replyGesture, splitQuoted, type QuoteDraft } from "../chat/quote";
import { isRunDraft, timelineFromRoom, type TimelineItem } from "../chat/reduce";
import { transcriptTailMode } from "../chat/indicator";
import { filesInMessage, mergeFiles, stripFileMentions } from "../files/refs";
import { replayRoom } from "../chat/status";
import type { MessageKey } from "../i18n";
import { coarsePointer } from "./pointer";
import { ArrowDownIcon, ReplyIcon, SpeakerIcon } from "./icons";
import { useSpeech } from "./speech-context";
import { FileCards } from "./files-view";
import { AssistantContent } from "./directives-view";
import { PromptCard } from "./prompt-card";
import type { ShownPrompt } from "../chat/clarify";
import { useStick } from "./useStick";
import { LiveStatus, type StatusFace } from "./live-status";
import { BotAvatar } from "./bot-avatar";
import { useChat } from "./useChat";
import { Wing } from "./app-shared";

function sameSender(left: TimelineItem | undefined, right: TimelineItem): boolean {
  if (!left || left.kind !== "message" || right.kind !== "message") return false;
  return left.role === right.role && (left.actor || "") === (right.actor || "");
}

function HistorySkeleton() {
  return (
    <div className="skeleton" data-testid="history-skeleton" aria-hidden="true">
      <i />
      <i className="right" />
      <i className="wide" />
      <i />
    </div>
  );
}

export function RoomTranscript(props: {
  t: (key: MessageKey) => string;
  events: ReturnType<typeof useChat>["roomEvents"];
  pending: boolean;
  prompts: ShownPrompt[];
  serverUrl: string;
  cards: ReturnType<typeof useChat>["cards"];
  faces?: StatusFace[];
  face?: StatusFace;
  onAnswer: (id: string | number, result: unknown) => void;
  onLock?: (id: string | number, qid: string, answer: string | null) => void;
  onAck?: (id: string | number) => void;
  onReply: (quote: QuoteDraft) => void;
  visuals?: Record<string, AvatarVisual>;
  connected?: boolean;
  locale?: string;
  bindJump: (jump: () => void) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const items = useMemo(
    () =>
      timelineFromRoom(props.events).map((item) => {
        const extra = item.threadId ? (props.cards[item.threadId] ?? []) : [];
        if (extra.length === 0) return item;
        return { ...item, files: mergeFiles(extra, item.files ?? []) };
      }),
    [props.cards, props.events],
  );
  const replayed = useMemo(() => replayRoom(props.events, now), [props.events, now]);
  const slots = replayed.slots;
  const contentKey = `${items.length}:${items.at(-1)?.text.length ?? 0}:${props.pending}`;
  const stick = useStick(contentKey);
  useEffect(() => {
    props.bindJump(() => stick.jump("auto"));
  });
  useEffect(() => {
    if (slots.length === 0 || props.connected === false) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [props.connected, slots.length]);
  if (props.pending && items.length === 0) {
    return (
      <div className="transcript-wrap">
        <div className="transcript" data-testid="room-log">
          <HistorySkeleton />
        </div>
      </div>
    );
  }
  if (items.length === 0 && slots.length === 0) {
    return (
      <div className="transcript empty" data-testid="room-log">
        <p>{props.t("room.empty")}</p>
      </div>
    );
  }
  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        data-testid="room-log"
        ref={stick.ref}
        onScroll={stick.onScroll}
        onWheel={stick.onUserScroll}
        onTouchMove={stick.onUserScroll}
        onPointerDown={stick.onUserScroll}
        onKeyDown={stick.onUserScroll}
      >
        {items.map((item, index) => (
          <MessageBubble
            key={item.id}
            t={props.t}
            item={item}
            tight={sameSender(items[index - 1], item)}
            serverUrl={props.serverUrl}
            profile={item.handle || ""}
            you={props.t("preview.you")}
            face={
              item.kind === "message" && item.role === "assistant"
                ? props.faces?.find(
                    (face) =>
                      face.profile.name === item.handle ||
                      face.label === item.actor ||
                      face.profile.name === item.actor,
                  )
                : undefined
            }
            onReply={props.onReply}
            onReveal={(excerpt) => {
              stick.release();
              revealExcerpt(items, excerpt);
            }}
          />
        ))}
        {slots.length > 0 || replayed.work.subagentIds.length > 0 || replayed.work.processes > 0 ? (
          <div className="transcript-tail" data-mode="status" data-testid="transcript-tail">
            <LiveStatus
              t={props.t}
              slots={slots}
              work={replayed.work}
              meters={replayed.meters}
              faces={props.faces}
              face={props.face}
              visuals={props.visuals}
              connected={props.connected}
              locale={props.locale}
            />
          </div>
        ) : null}
        {props.prompts.map((prompt) => (
          <PromptCard
            key={String(prompt.request.id)}
            t={props.t}
            prompt={prompt}
            onAnswer={props.onAnswer}
            onLock={props.onLock}
            onAck={props.onAck}
          />
        ))}
      </div>
      {stick.showNew ? (
        <button type="button" className="jump-bottom" onClick={() => stick.jump("smooth")}>
          {props.t("chat.newMessages")}
        </button>
      ) : null}
    </div>
  );
}

function revealExcerpt(items: TimelineItem[], excerpt: string) {
  const needle = excerpt.slice(0, 40);
  const match = items.find((item) => item.kind === "message" && item.text.includes(needle));
  if (match) revealMessage(match.id);
}

function revealMessage(id: string) {
  const node = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
  if (!(node instanceof HTMLElement)) return;
  node.scrollIntoView({ behavior: "smooth", block: "center" });
  node.classList.add("flash");
  window.setTimeout(() => node.classList.remove("flash"), 1200);
}

function MessageBubble(props: {
  t: (key: MessageKey) => string;
  item: TimelineItem;
  tight?: boolean;
  serverUrl: string;
  profile: string;
  you: string;
  onReply: (quote: QuoteDraft) => void;
  onReveal: (excerpt: string) => void;
  /** In a room, the speaking bot's own shape and color beside its name. */
  face?: StatusFace;
}) {
  const tight = props.tight ? " tight" : "";
  const quoted = props.item.role === "user" ? splitQuoted(props.item.text) : null;
  const body = quoted?.body ?? props.item.text;
  const prose = props.item.role === "assistant" ? directiveProse(splitDirectives(body)) : body;
  const files = mergeFiles(props.item.files ?? [], filesInMessage(prose));
  const shown = stripFileMentions(prose);
  const author =
    props.item.role === "user" ? props.you : props.item.actor || props.profile || props.you;
  const replyTo = () =>
    props.onReply({
      author,
      excerpt: shown || prose,
      targetId: props.item.id,
      mention: props.item.handle || undefined,
    });
  const replyOk = canReply({
    role: props.item.role,
    text: shown || prose,
    streaming: props.item.streaming,
  });
  const gesture = useRef<{ x: number; y: number; at: number } | null>(null);
  const speech = useSpeech();
  const speaking = speech.speakingId === props.item.id;
  const speakOk = speech.available && replyOk && props.item.role === "assistant";
  const speakButton = speakOk ? (
    <button
      type="button"
      data-testid="speak"
      className={speaking ? "speak-btn speaking" : "speak-btn"}
      aria-pressed={speaking}
      aria-label={props.t(
        !speaking
          ? "voice.speak"
          : speech.phase === "loading"
            ? "voice.speakLoading"
            : "voice.speakStop",
      )}
      title={props.t(
        !speaking
          ? "voice.speak"
          : speech.phase === "loading"
            ? "voice.speakLoading"
            : "voice.speakStop",
      )}
      onClick={() => {
        if (speaking) speech.stop();
        else void speech.speak(props.item.id, body, props.item.handle || undefined);
      }}
    >
      <SpeakerIcon />
    </button>
  ) : null;
  const quoteBlock = quoted ? (
    <button type="button" className="quote-chip" onClick={() => props.onReveal(quoted.excerpt)}>
      <strong>{quoted.author}</strong>
      <span>{quoted.excerpt}</span>
    </button>
  ) : null;
  if (props.item.notice) {
    return (
      <details className={`transcript-notice${tight}`} data-message-id={props.item.id}>
        <summary>{props.t("chat.notice")}</summary>
        <p className="notice-body">{props.item.text}</p>
      </details>
    );
  }
  if (props.item.role === "user") {
    return (
      <div className={`msg-wrap bubble user${tight}`} data-message-id={props.item.id}>
        {quoteBlock}
        {shown}
        <FileCards t={props.t} files={files} serverUrl={props.serverUrl} profile={props.profile} />
      </div>
    );
  }
  const who = props.item.actor;
  return (
    <div
      className={`assistant-wrap${tight}${speaking ? " is-speaking" : ""}`}
      data-message-id={props.item.id}
    >
      {who && !props.tight ? (
        <div className="bubble-who">
          {props.face ? (
            <BotAvatar
              size={18}
              profile={props.face.profile}
              color={props.face.color}
              label={props.face.label}
            />
          ) : (
            <i aria-hidden="true">{who.slice(0, 1).toUpperCase()}</i>
          )}
          <span>{who}</span>
        </div>
      ) : null}
      <div className="assistant-row">
        <article
          className={props.item.streaming ? "bubble assistant streaming" : "bubble assistant"}
          onPointerDown={(event) => {
            if (!replyOk || event.button !== 0) return;
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest(".table-scroll, pre, .inline-preview")) return;
            gesture.current = { x: event.clientX, y: event.clientY, at: Date.now() };
          }}
          onPointerUp={(event) => {
            const origin = gesture.current;
            gesture.current = null;
            if (!origin || !replyOk) return;
            if (
              replyGesture(
                origin,
                { x: event.clientX, y: event.clientY },
                Date.now() - origin.at,
              ) === "reply"
            )
              replyTo();
          }}
          onPointerCancel={() => {
            gesture.current = null;
          }}
          onContextMenu={(event) => {
            if (replyOk && coarsePointer()) event.preventDefault();
          }}
        >
          <AssistantContent
            t={props.t}
            text={body}
            serverUrl={props.serverUrl}
            profile={props.item.handle || props.profile}
          />
        </article>
        {replyOk ? (
          <span className="msg-actions">
            <button
              type="button"
              data-testid="reply"
              aria-label={props.t("reply.action")}
              title={props.t("reply.action")}
              onClick={replyTo}
            >
              <ReplyIcon />
            </button>
            {speakButton}
          </span>
        ) : null}
      </div>
      {speakButton ? <div className="msg-touch-actions">{speakButton}</div> : null}
      <FileCards
        t={props.t}
        files={files}
        serverUrl={props.serverUrl}
        profile={props.item.handle || props.profile}
      />
    </div>
  );
}

export function Transcript(props: {
  t: (key: MessageKey) => string;
  items: ReturnType<typeof useChat>["items"];
  pending: boolean;
  prompts: ShownPrompt[];
  onLock?: (id: string | number, qid: string, answer: string | null) => void;
  onAck?: (id: string | number) => void;
  slots: ReturnType<typeof useChat>["live"]["slots"];
  work: ReturnType<typeof useChat>["live"]["work"];
  meters?: ReturnType<typeof useChat>["live"]["meters"];
  faces?: StatusFace[];
  face?: StatusFace;
  onRetry?: () => void;
  unified?: {
    visual: AvatarVisual;
    connected: boolean;
    description: string;
    locale: string;
  };
  serverUrl: string;
  profile: string;
  profileLabel: string;
  onAnswer: (id: string | number, result: unknown) => void;
  onReply: (quote: QuoteDraft) => void;
  bindJump: (jump: () => void) => void;
}) {
  const contentKey = `${props.items.length}:${props.items.at(-1)?.text.length ?? 0}:${props.prompts.length}:${props.pending}`;
  const stick = useStick(contentKey);
  useEffect(() => {
    props.bindJump(() => stick.jump("auto"));
  });
  const messages = props.items.filter((item) => item.kind === "message");
  const statusOn =
    (props.unified != null && props.unified.visual !== "idle") ||
    props.slots.length > 0 ||
    props.work.subagentIds.length > 0 ||
    props.work.processes > 0;
  const trailing = props.items.at(-1);
  const draftHoldsRow = trailing != null && isRunDraft(trailing);

  if (props.pending && messages.length === 0) {
    return (
      <div className="transcript-wrap">
        <div className="transcript" data-testid="message-list">
          <HistorySkeleton />
        </div>
      </div>
    );
  }

  if (props.items.length === 0 && props.prompts.length === 0 && !statusOn) {
    return (
      <div className="transcript empty" data-testid="message-list">
        <Wing />
        <h2>{props.t("chat.emptyTitle")}</h2>
        <p>{props.t("chat.emptyBody")}</p>
      </div>
    );
  }

  const statusNode = (
    <LiveStatus
      t={props.t}
      slots={props.slots}
      work={props.work}
      meters={props.meters}
      faces={props.faces}
      face={props.face}
      onRetry={props.onRetry}
      unified={props.unified}
    />
  );

  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        data-testid="message-list"
        ref={stick.ref}
        onScroll={stick.onScroll}
        onWheel={stick.onUserScroll}
        onTouchMove={stick.onUserScroll}
        onPointerDown={stick.onUserScroll}
        onKeyDown={stick.onUserScroll}
      >
        {props.items.map((item, index) => {
          const previous = [...props.items.slice(0, index)]
            .reverse()
            .find((row) => row.kind === "message" && (row.role !== "assistant" || row.text));
          const holdsRow = item.kind === "message" && isRunDraft(item) && item.id === trailing?.id;
          if (holdsRow && item.kind === "message") {
            const tight = sameSender(previous, item);
            const mode = transcriptTailMode(item.text, statusOn);
            return (
              <div
                key={item.id}
                className={tight ? "transcript-tail tight" : "transcript-tail"}
                data-mode={mode}
                data-testid="transcript-tail"
              >
                {mode === "answer" || mode === "both" ? (
                  <MessageBubble
                    t={props.t}
                    item={item}
                    tight={tight}
                    serverUrl={props.serverUrl}
                    profile={props.profileLabel || props.profile}
                    you={props.t("preview.you")}
                    onReply={props.onReply}
                    onReveal={(excerpt) => {
                      stick.release();
                      revealExcerpt(messages, excerpt);
                    }}
                  />
                ) : null}
                {mode === "status" || mode === "both" ? statusNode : null}
              </div>
            );
          }
          if (item.kind === "message") {
            if (item.role === "assistant" && !item.text) return null;
            return (
              <MessageBubble
                key={item.id}
                t={props.t}
                item={item}
                tight={sameSender(previous, item)}
                serverUrl={props.serverUrl}
                profile={props.profileLabel || props.profile}
                you={props.t("preview.you")}
                onReply={props.onReply}
                onReveal={(excerpt) => {
                  stick.release();
                  revealExcerpt(messages, excerpt);
                }}
              />
            );
          }
          return (
            <p key={item.id} className={item.kind === "error" ? "line error" : "line"}>
              {item.text}
            </p>
          );
        })}
        {statusOn && !draftHoldsRow ? (
          <div className="transcript-tail" data-mode="status" data-testid="transcript-tail">
            {statusNode}
          </div>
        ) : null}
        {props.prompts.map((prompt) => (
          <PromptCard
            key={String(prompt.request.id)}
            t={props.t}
            prompt={prompt}
            onAnswer={props.onAnswer}
            onLock={props.onLock}
            onAck={props.onAck}
          />
        ))}
      </div>
      {stick.showNew ? (
        <button
          type="button"
          className="jump-bottom"
          data-testid="new-messages"
          onClick={() => stick.jump("smooth")}
        >
          <ArrowDownIcon /> {props.t("chat.newMessages")}
        </button>
      ) : null}
    </div>
  );
}
