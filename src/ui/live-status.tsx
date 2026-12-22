import { useEffect, useState } from "react";
import type { ProfileAppearance } from "../bots/avatar";
import {
  elapsedSuffix,
  fill,
  indicatorPhase,
  isWorkPhase,
  livePhrase,
  turnElapsedMs,
  visibleStatus,
  type LiveWork,
  type StatusPhase,
  type StatusSlot,
  type TurnMeter,
  emptyWork,
} from "../chat/status";
import {
  AVATAR_LABEL_KEY,
  AVATAR_ROW_KEY,
  avatarRowText,
  strongerVisual,
  type AvatarVisual,
} from "../bots/avatar-state";
import type { MessageKey } from "../i18n";
import { BotAvatar } from "./bot-avatar";

/** Drawn chat avatar beside a status line, in CSS pixels. The row matches it.
 *  The shape path fills 24/32 of the view, so a 36px stage paints about 27px,
 *  about 75% of the 36px sidebar mark. The phone app overrides this to 42px. */
export const CHAT_AVATAR_PX = 36;

/** Space between that avatar and the status text. */
export const CHAT_AVATAR_GAP_PX = 8;

export interface StatusFace {
  profile: ProfileAppearance;
  color: string;
  label: string;
}

interface StatusLine {
  id: string;
  phase: StatusPhase;
  actor: string;
  text: string;
  elapsed: string;
  retry: boolean;
}

/** Swap the phrase without changing the line height. Elapsed time stays outside the fade. */
function CrossfadePhrase(props: { text: string }) {
  const [current, setCurrent] = useState(props.text);
  const [previous, setPrevious] = useState<string | null>(null);

  useEffect(() => {
    if (props.text !== current) {
      setPrevious(current);
      setCurrent(props.text);
      return;
    }
    if (previous == null) return;
    const timer = window.setTimeout(() => setPrevious(null), 200);
    return () => window.clearTimeout(timer);
  }, [props.text, current, previous]);

  return (
    <span className="live-phrase">
      {previous != null ? (
        <span className="is-out" aria-hidden="true">
          {previous}
        </span>
      ) : null}
      <span className="is-in">{current}</span>
    </span>
  );
}

function faceFor(
  faces: StatusFace[] | undefined,
  actor: string,
  fallback?: StatusFace,
): StatusFace {
  const found = actor
    ? faces?.find((face) => face.label === actor || face.profile.name === actor)
    : undefined;
  return (
    found ??
    fallback ??
    faces?.[0] ?? { profile: { name: "hermes" }, color: "#2a3cc7", label: "Hermes" }
  );
}

function slotLine(
  t: (key: MessageKey) => string,
  slot: StatusSlot,
  meter: TurnMeter | undefined,
  now: number,
): StatusLine {
  const elapsedMs = turnElapsedMs(meter, now);
  const phrase = livePhrase({
    phase: slot.phase,
    actor: slot.actor,
    target: slot.target,
    steps: meter?.steps ?? 0,
    elapsedMs,
  });
  return {
    id: slot.actor || "self",
    phase: slot.phase,
    actor: slot.actor,
    text: fill(t(phrase.key as MessageKey), phrase.values),
    elapsed: phrase.showElapsed ? elapsedSuffix(elapsedMs) : "",
    retry: slot.retry === true,
  };
}

function buildLines(
  t: (key: MessageKey) => string,
  slots: StatusSlot[],
  work: LiveWork,
  meters: Record<string, TurnMeter>,
  now: number,
): { lines: StatusLine[]; extra: number; phase: StatusPhase | null } {
  const phase = indicatorPhase(
    slots,
    work.subagentIds.length > 0 || work.processes > 0 ? "working" : null,
  );
  if (phase === "waiting" || phase === "answer" || phase === "error" || phase === "stopped") {
    const slot =
      slots.find((item) => item.phase === phase) ??
      ({ actor: "", phase, at: now } satisfies StatusSlot);
    return { lines: [slotLine(t, slot, meters[slot.actor], now)], extra: 0, phase };
  }

  const rows: StatusLine[] = [];
  if (work.subagentIds.length > 0) {
    rows.push({
      id: "delegating",
      phase: "working",
      actor: "",
      text: fill(t("live.delegating"), { count: String(work.subagentIds.length) }),
      elapsed: "",
      retry: false,
    });
  }
  if (work.processes > 0) {
    rows.push({
      id: "background",
      phase: "working",
      actor: "",
      text: t("live.background"),
      elapsed: "",
      retry: false,
    });
  }
  const visible = visibleStatus(slots, 2);
  for (const slot of visible.lines) rows.push(slotLine(t, slot, meters[slot.actor], now));
  const capped = rows.slice(0, 2);
  return { lines: capped, extra: rows.length - capped.length + visible.extra, phase };
}

function phaseVisual(phase: StatusPhase): AvatarVisual {
  if (phase === "error") return "error";
  if (phase === "waiting" || phase === "answer") return "waiting";
  if (isWorkPhase(phase)) return "working";
  return "idle";
}

function lastStateLine(
  t: (key: MessageKey) => string,
  locale: string,
  visual: AvatarVisual,
): string {
  const label = t(AVATAR_LABEL_KEY[visual]).toLocaleLowerCase(locale);
  return t("avatar.lastState").replace("{state}", label);
}

/** One transient line under the latest message. It is not part of the transcript. */
export function LiveStatus(props: {
  t: (key: MessageKey) => string;
  slots: StatusSlot[];
  work?: LiveWork;
  meters?: Record<string, TurnMeter>;
  faces?: StatusFace[];
  face?: StatusFace;
  onRetry?: () => void;
  /**
   * Direct chat. One line, the same words as the sidebar, instead of a
   * per-tool phrase. Rooms leave this unset and keep an actor line each.
   */
  unified?: {
    visual: AvatarVisual;
    connected: boolean;
    description: string;
    locale: string;
  };
  /** Book visuals, so a room avatar matches the sidebar when it is hotter. */
  visuals?: Record<string, AvatarVisual>;
  connected?: boolean;
  locale?: string;
}) {
  const work = props.work ?? emptyWork();
  const meters = props.meters ?? {};
  const connected = props.unified?.connected ?? props.connected ?? true;
  const [now, setNow] = useState(() => Date.now());
  const active = props.slots.length > 0 || work.subagentIds.length > 0 || work.processes > 0;
  useEffect(() => {
    if (!active || !connected) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [active, connected]);

  const unified = props.unified;
  if (unified && unified.visual !== "idle") {
    const live = props.t(AVATAR_ROW_KEY[unified.visual]);
    const text = avatarRowText({
      connected: unified.connected,
      visual: unified.visual,
      description: unified.description,
      live,
      lastState: lastStateLine(props.t, unified.locale, unified.visual),
    });
    const face = props.face ?? faceFor(props.faces, "", undefined);
    return (
      <div
        className="live-status"
        data-testid="live-status"
        data-phase={unified.visual === "waiting" ? "waiting" : unified.visual}
        data-state={unified.visual}
        aria-live="polite"
      >
        <p>
          <BotAvatar
            visual={unified.visual}
            size={CHAT_AVATAR_PX}
            profile={face.profile}
            color={face.color}
            label={face.label}
          />
          <span className="state-line">{text}</span>
        </p>
        {unified.visual === "error" && props.onRetry ? (
          <button type="button" className="live-retry" onClick={props.onRetry}>
            {props.t("live.retry")}
          </button>
        ) : null}
      </div>
    );
  }

  const { lines, extra, phase } = buildLines(props.t, props.slots, work, meters, now);
  if (!phase || lines.length === 0) return null;
  const showRetry = lines.some((line) => line.retry) && props.onRetry;
  const locale = props.locale ?? "en";
  return (
    <div className="live-status" data-testid="live-status" data-phase={phase} aria-live="polite">
      {lines.map((line) => {
        const face = faceFor(props.faces, line.actor, props.face);
        const booked = props.visuals?.[face.profile.name] ?? props.visuals?.[face.label];
        const visual = booked
          ? strongerVisual(booked, phaseVisual(line.phase))
          : phaseVisual(line.phase);
        const text =
          connected || visual === "idle" ? line.text : lastStateLine(props.t, locale, visual);
        return (
          <p key={line.id}>
            <BotAvatar
              visual={visual}
              size={CHAT_AVATAR_PX}
              profile={face.profile}
              color={face.color}
              label={face.label}
            />
            <CrossfadePhrase text={text} />
            {connected && line.elapsed ? <em className="elapsed">{line.elapsed}</em> : null}
          </p>
        );
      })}
      {extra > 0 ? (
        <p className="live-more">{fill(props.t("live.more"), { count: String(extra) })}</p>
      ) : null}
      {showRetry ? (
        <button type="button" className="live-retry" onClick={props.onRetry}>
          {props.t("live.retry")}
        </button>
      ) : null}
    </div>
  );
}
