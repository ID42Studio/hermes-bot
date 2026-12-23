import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  avatarIsDeep,
  avatarShape,
  shapeSignalOffset,
  type AvatarShape,
  type ProfileAppearance,
} from "../bots/avatar";
import type { AvatarVisual } from "../bots/avatar-state";
import { avatarClock, lookPeriodMs, paintAvatarClock } from "./avatar-motion";

/** Sidebar stage. The shape path fills 24/32 of the view, so a 48px stage
 * paints about 36px — the height of the name plus the preview line. */
export const SIDEBAR_AVATAR_PX = 48;

/** Idle eye. Larger than the old 2-unit dot so a blink reads at 36px and 48px. */
export const IDLE_SIGNAL_R = 2.9;

interface AvatarProps {
  profile: ProfileAppearance;
  color: string;
  label: string;
  size?: number;
  visual?: AvatarVisual;
  /** Play the shared working motion. Prefer `visual`. */
  working?: boolean;
  /** Same as `working`. The sidebar used to pass this name. */
  busy?: boolean;
  /** Kept so older call sites still compile. The tile is never drawn. */
  bare?: boolean;
  /** Idle, waiting, and error lean toward the pointer when the row hovers. */
  interactive?: boolean;
  testId?: string;
}

function visualOf(props: AvatarProps): AvatarVisual {
  return props.visual ?? (props.working || props.busy ? "working" : "idle");
}

/**
 * The bot's avatar: the solid shape only, in the Hermes color, with no tile.
 * The central state symbol acts as the eye. Idle breathes and blinks. Working
 * and background stretch like a soft droplet. Waiting hops and wears a corner
 * badge. Error keeps a muted tint and a calm pulse. Every instance shares one
 * motion clock.
 *
 * The clock is sampled once, when this avatar's animated node is created. Chat
 * re-renders and streaming tokens must not sample it again and must not
 * recreate that node: WebKit restarts the stretch when `animation-delay` is
 * written again. A later turn samples the same shared clock at the moment its
 * shape group mounts, so it lines up with the sidebar.
 * Transforms sit on the shape group only. A transformed box, a fill on the
 * `<svg>`, or a filter on an ancestor paints a square behind the shape.
 */
function BotAvatarView(props: AvatarProps) {
  const visual = visualOf(props);
  const shape = avatarShape(props.profile, props.color);
  const size = props.size ?? 36;
  const clockRef = useRef<HTMLSpanElement>(null);
  const poseRef = useRef<SVGGElement>(null);
  const prevVisual = useRef(visual);
  const [shifting, setShifting] = useState(false);
  const moving = visual === "working" || visual === "background";
  const hoverable = props.interactive === true && !moving;
  const classes = ["avatar-stage", "bot-avatar"];
  if (avatarIsDeep(props.color)) classes.push("deep");
  if (shifting) classes.push("is-shifting");
  const box = useMemo(
    () => ({
      width: size,
      height: size,
      color: props.color,
      ["--size" as string]: `${size}px`,
    }),
    [props.color, size],
  );
  const periodKey = `${visual}:${lookPeriodMs(visual)}`;

  useLayoutEffect(() => {
    const clockNode = clockRef.current;
    if (!clockNode) return;
    const pose = poseRef.current;
    if (pose) {
      if (pose.dataset.phased === periodKey) return;
      paintAvatarClock(clockNode, avatarClock(readNow(), visual, props.profile.name));
      pose.dataset.phased = periodKey;
      clockNode.dataset.clocked = "1";
      return;
    }
    if (clockNode.dataset.clocked === "1") return;
    paintAvatarClock(clockNode, avatarClock(readNow(), visual, props.profile.name));
    clockNode.dataset.clocked = "1";
  }, [hoverable, moving, periodKey, props.profile.name, visual]);

  useEffect(() => {
    if (prevVisual.current === visual) return;
    prevVisual.current = visual;
    setShifting(true);
    const timer = window.setTimeout(() => setShifting(false), 220);
    return () => window.clearTimeout(timer);
  }, [visual]);

  const motionClass = moving ? "avatar-breathing" : hoverable ? "avatar-hover" : "avatar-alive";

  return (
    <span
      className={classes.join(" ")}
      data-state={visual}
      data-shape={shape.id}
      data-working={visual === "working" ? "true" : "false"}
      data-testid={props.testId}
      role="img"
      aria-label={props.label || props.profile.name}
      style={box}
    >
      <span ref={clockRef} className="avatar-clock">
        {visual === "working" || visual === "background" ? (
          <span
            className={visual === "background" ? "avatar-glow is-soft" : "avatar-glow"}
            aria-hidden="true"
          />
        ) : null}
        <span className={motionClass}>
          <svg className="avatar-svg" viewBox="0 0 32 32" overflow="visible" aria-hidden="true">
            <g className="avatar-breathe">
              <g className="avatar-pose" ref={poseRef}>
                <ShapeLayers shape={shape} visual={visual} depth={hoverable} />
              </g>
            </g>
          </svg>
        </span>
        {visual === "waiting" || visual === "error" ? (
          <svg className="avatar-halo" viewBox="0 0 32 32" overflow="visible" aria-hidden="true">
            <path className="avatar-pulse" d={shape.path} />
          </svg>
        ) : null}
        {visual === "waiting" ? <AlertBadge /> : null}
      </span>
    </span>
  );
}

function readNow(): number {
  return typeof performance === "undefined" ? 0 : performance.now();
}

function sameAvatar(prev: AvatarProps, next: AvatarProps): boolean {
  if (visualOf(prev) !== visualOf(next)) return false;
  if (prev.color !== next.color || prev.label !== next.label) return false;
  if ((prev.size ?? 36) !== (next.size ?? 36)) return false;
  if (Boolean(prev.interactive) !== Boolean(next.interactive)) return false;
  if (prev.testId !== next.testId) return false;
  return avatarShape(prev.profile, prev.color).id === avatarShape(next.profile, next.color).id;
}

export const BotAvatar = memo(BotAvatarView, sameAvatar);

/** Depth copies for the hover lean, and the front mark. */
function ShapeLayers(props: { shape: AvatarShape; visual: AvatarVisual; depth: boolean }) {
  return (
    <>
      {props.depth ? (
        <>
          <g className="avatar-depth avatar-depth-back">
            <path d={props.shape.path} />
          </g>
          <g className="avatar-depth avatar-depth-mid">
            <path d={props.shape.path} />
          </g>
        </>
      ) : null}
      <g className="avatar-front">
        <ShapeFront shape={props.shape} visual={props.visual} gaze />
      </g>
    </>
  );
}

function ShapeFront(props: { shape: AvatarShape; visual: AvatarVisual; gaze: boolean }) {
  const [ox, oy] = shapeSignalOffset(props.shape);
  const signal = (
    <g transform={`translate(${ox} ${oy})`}>
      <g className="avatar-blink" style={{ transformOrigin: "16px 16px" }}>
        <AvatarSignal visual={props.visual} />
      </g>
    </g>
  );
  return (
    <>
      <path className="ink outline" d={props.shape.path} />
      {props.gaze ? (
        <g className="avatar-gaze">
          <g className="avatar-follow">{signal}</g>
        </g>
      ) : (
        signal
      )}
    </>
  );
}

function AvatarSignal(props: { visual: AvatarVisual }) {
  if (props.visual === "working") {
    return (
      <g className="signal">
        <rect x="10.55" y="12.6" width="2.55" height="6.8" rx="1.27" />
        <rect x="14.72" y="10" width="2.55" height="12" rx="1.27" />
        <rect x="18.89" y="12.6" width="2.55" height="6.8" rx="1.27" />
      </g>
    );
  }
  if (props.visual === "background") {
    return (
      <g className="secondary-symbol" transform="translate(16 16) scale(0.88) translate(-16 -16)">
        <BranchMark />
      </g>
    );
  }
  if (props.visual === "error") {
    return (
      <g className="secondary-symbol">
        <path
          d="m12 12 8 8m0-8-8 8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
    );
  }
  if (props.visual === "waiting") {
    return (
      <g className="signal">
        <rect x="14.7" y="10.2" width="2.6" height="7.3" rx="1.3" />
        <circle cx="16" cy="21.1" r="1.4" />
      </g>
    );
  }
  return <circle className="signal" cx="16" cy="16" r={IDLE_SIGNAL_R} />;
}

/** Always two branches. The delegation count does not add more. */
function BranchMark() {
  return (
    <g className="branch-base" fill="currentColor" stroke="currentColor">
      <path
        d="M16 11v3l-5 6m5-6 5 6"
        fill="none"
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="10.8" r="2.65" />
      <circle cx="11" cy="20.5" r="1.85" />
      <circle cx="21" cy="20.5" r="1.85" />
    </g>
  );
}

/** Triangular attention mark at the top-right of a waiting avatar. */
function AlertBadge() {
  return (
    <span className="avatar-alert" aria-hidden="true">
      <svg viewBox="0 0 18 16" overflow="visible">
        <path className="avatar-alert-mark" d="M9 1.2 16.65 14.55H1.35Z" />
        <path className="avatar-alert-bang" d="M9 5.55v4.15" />
        <circle className="avatar-alert-dot" cx="9" cy="12.05" r="0.82" />
      </svg>
    </span>
  );
}

/** Pause every avatar while the window is hidden. One listener for the page. */
export function useAvatarPause(): void {
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      root.toggleAttribute("data-avatars-paused", document.hidden);
    };
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      document.removeEventListener("visibilitychange", sync);
      root.removeAttribute("data-avatars-paused");
    };
  }, []);
}
