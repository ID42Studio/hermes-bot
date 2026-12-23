/**
 * @vitest-environment happy-dom
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import { avatarClock } from "./avatar-motion";
import { BotAvatar, IDLE_SIGNAL_R, SIDEBAR_AVATAR_PX } from "./bot-avatar";
import { CHAT_AVATAR_GAP_PX, CHAT_AVATAR_PX, LiveStatus } from "./live-status";

/** styles.css with its @import lines replaced by the files they name, in order. */
function readStyles(file = "src/ui/styles.css"): string {
  return readFileSync(file, "utf8").replace(/^@import "([^"]+)";$/gm, (_, path: string) =>
    readStyles(join(dirname(file), path)),
  );
}

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function Harness(props: { tick: number; extra?: boolean }) {
  return (
    <div>
      <BotAvatar
        profile={{ name: "porto" }}
        color="#4842b7"
        label={props.tick === 0 ? "Porto" : `Porto ${props.tick}`}
        visual="working"
        size={CHAT_AVATAR_PX}
        testId="chat-avatar"
      />
      <BotAvatar
        profile={{ name: "porto" }}
        color="#4842b7"
        label="Porto"
        visual="working"
        size={SIDEBAR_AVATAR_PX}
        testId="side-avatar"
      />
      {props.extra ? (
        <BotAvatar
          profile={{ name: "lume" }}
          color="#825439"
          label="Lume"
          visual="working"
          size={CHAT_AVATAR_PX}
          testId="late-avatar"
        />
      ) : null}
    </div>
  );
}

function clockDelay(root: ParentNode, testId: string, name = "--look-delay"): string {
  const node = root.querySelector(`[data-testid="${testId}"] .avatar-clock`);
  if (!(node instanceof HTMLElement)) throw new Error(`missing clock for ${testId}`);
  return node.style.getPropertyValue(name);
}

describe("chat avatar motion", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("keeps the animated node and the shared delay across re-renders", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    act(() => {
      root.render(<Harness tick={0} />);
    });
    const chat = host.querySelector('[data-testid="chat-avatar"]');
    const side = host.querySelector('[data-testid="side-avatar"]');
    const pose = chat?.querySelector(".avatar-pose");
    expect(chat).toBeInstanceOf(HTMLElement);
    expect(pose?.tagName.toLowerCase()).toBe("g");
    expect(chat?.querySelector(".avatar-front")?.tagName.toLowerCase()).toBe("g");
    expect(chat?.querySelector(".avatar-gaze")).toBeTruthy();
    expect(chat?.querySelector(".tile")).toBeNull();
    expect(clockDelay(host, "chat-avatar")).toBe(avatarClock(1000).look);
    expect(clockDelay(host, "side-avatar")).toBe(avatarClock(1000).look);
    expect(clockDelay(host, "chat-avatar", "--blink-delay")).toBe(
      avatarClock(1000, "working", "porto").blink,
    );
    expect(clockDelay(host, "side-avatar", "--blink-delay")).toBe(
      clockDelay(host, "chat-avatar", "--blink-delay"),
    );

    now.mockReturnValue(2500);
    act(() => {
      root.render(<Harness tick={1} />);
    });
    expect(host.querySelector('[data-testid="chat-avatar"]')).toBe(chat);
    expect(host.querySelector('[data-testid="side-avatar"]')).toBe(side);
    expect(chat?.querySelector(".avatar-pose")).toBe(pose);
    expect(chat?.getAttribute("aria-label")).toBe("Porto 1");
    expect(clockDelay(host, "chat-avatar")).toBe("-1000ms");
    expect(clockDelay(host, "side-avatar")).toBe("-1000ms");

    act(() => {
      root.render(<Harness tick={1} extra />);
    });
    expect(host.querySelector('[data-testid="chat-avatar"]')).toBe(chat);
    expect(chat?.querySelector(".avatar-pose")).toBe(pose);
    expect(clockDelay(host, "chat-avatar")).toBe("-1000ms");
    expect(clockDelay(host, "late-avatar")).toBe(avatarClock(2500).look);
    expect(avatarClock(2500).look).toBe("-2500ms");
    expect(clockDelay(host, "late-avatar", "--blink-delay")).toBe(
      avatarClock(2500, "working", "lume").blink,
    );
    expect(clockDelay(host, "late-avatar", "--blink-delay")).not.toBe(
      avatarClock(2500, "working", "porto").blink,
    );
  });

  it("does not paint a transformed square behind the shape", () => {
    const css = readStyles();
    const row = css.match(/\.live-status p \{[^}]+\}/)?.[0] ?? "";
    expect(row).toContain("overflow: visible");
    expect(row).not.toContain("overflow: hidden");
    expect(css).not.toContain(".avatar-pose svg");
    expect(css).not.toMatch(/\.avatar-depth-back\s*\{[^}]*opacity\s*:/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(css).toContain("animation: none !important");
    const pose = css.match(/\.avatar-pose \{[^}]+\}/)?.[0] ?? "";
    expect(pose).toContain("backface-visibility: hidden");
    expect(pose).not.toMatch(/width:\s*100%/);
    expect(pose).not.toMatch(/position:\s*(relative|absolute)/);
  });

  it("draws the chat status avatar at 36px with an 8px gap", () => {
    expect(CHAT_AVATAR_PX).toBe(36);
    expect(CHAT_AVATAR_GAP_PX).toBe(8);
    const face = { profile: { name: "porto" }, color: "#4842b7", label: "Porto" };
    const renderStatus = (unified: boolean) => {
      act(() => {
        root.render(
          <LiveStatus
            t={(key) => translate("pt-BR", key)}
            slots={[{ actor: "", phase: "working", at: 0 }]}
            face={face}
            unified={
              unified
                ? { visual: "working", connected: true, description: "Notas", locale: "pt-BR" }
                : undefined
            }
          />,
        );
      });
    };
    renderStatus(true);
    const unified = host.querySelector(".live-status .bot-avatar");
    expect(unified).toBeInstanceOf(HTMLElement);
    expect((unified as HTMLElement).style.width).toBe("36px");
    expect((unified as HTMLElement).style.height).toBe("36px");
    expect((unified as HTMLElement).style.getPropertyValue("--size")).toBe("36px");

    renderStatus(false);
    const room = host.querySelector(".live-status .bot-avatar");
    expect(room).toBeInstanceOf(HTMLElement);
    expect((room as HTMLElement).style.width).toBe("36px");
    expect((room as HTMLElement).style.height).toBe("36px");

    const css = readStyles();
    expect(css).toContain("--chat-avatar: 36px");
    expect(css).toContain("--chat-avatar-gap: 8px");
    expect(css).toContain(
      "html.phone-app .transcript,\nhtml.phone-app .live-status {\n  --chat-avatar: 42px;\n}",
    );
    expect(css).toContain("width: var(--chat-avatar) !important;");
    expect(css).not.toMatch(/@media \(max-width: 800px\) \{[^}]*--chat-avatar: 42px/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    const row = css.match(/\.live-status p \{[^}]+\}/)?.[0] ?? "";
    expect(row).toContain("height: var(--chat-avatar)");
    expect(row).toContain("min-height: var(--chat-avatar)");
    expect(row).toContain("line-height: var(--chat-avatar)");
    expect(row).toContain("gap: var(--chat-avatar-gap)");
    expect(row).toContain("align-items: center");
    expect(row).toContain("overflow: visible");
    const mark =
      css.match(
        /\.live-status \.avatar-flat,\n\.live-status \.avatar-breathing,\n\.live-status \.avatar-hover,\n\.live-status \.avatar-alive \{[^}]+\}/,
      )?.[0] ?? "";
    expect(mark).toContain("width: var(--chat-avatar)");
    expect(mark).toContain("height: var(--chat-avatar)");
    expect(mark).not.toContain("0.84");
    const halo = css.match(/\.live-status \.avatar-halo \{[^}]+\}/)?.[0] ?? "";
    expect(halo).toContain("inset: 0");
    expect(halo).toContain("width: 100%");
    expect(css).toContain("min-height: var(--chat-avatar)");
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });

  it("draws the sidebar avatar at 48px so the painted mark fills the two-line row", () => {
    expect(SIDEBAR_AVATAR_PX).toBe(48);
    act(() => {
      root.render(
        <BotAvatar
          profile={{ name: "porto" }}
          color="#4842b7"
          label="Porto"
          visual="idle"
          size={SIDEBAR_AVATAR_PX}
          testId="sidebar-avatar"
        />,
      );
    });
    const mark = host.querySelector('[data-testid="sidebar-avatar"]');
    expect(mark).toBeInstanceOf(HTMLElement);
    expect((mark as HTMLElement).style.width).toBe("48px");
    expect((mark as HTMLElement).style.height).toBe("48px");
    expect((mark as HTMLElement).style.getPropertyValue("--size")).toBe("48px");

    const css = readStyles();
    const fill =
      css.match(
        /\.bots \.avatar-flat,\n\.bots \.avatar-breathing,\n\.bots \.avatar-hover,\n\.bots \.avatar-alive \{[^}]+\}/,
      )?.[0] ?? "";
    expect(fill).toContain("width: var(--size, 48px)");
    expect(fill).toContain("height: var(--size, 48px)");
    expect(fill).not.toContain("0.84");
    const halo = css.match(/\.bots \.avatar-halo \{[^}]+\}/)?.[0] ?? "";
    expect(halo).toContain("inset: 0");
    expect(halo).toContain("width: 100%");
    expect(css).toContain(
      ".sidebar .bots button > span.avatar-stage {\n    --size: 56px !important;",
    );
    expect(css).toContain(
      "html.phone-app .sidebar .bots button > span.avatar-stage {\n  --size: 56px !important;",
    );
    expect(css).toMatch(/\.bots \.avatar-flat[\s\S]*overflow: visible/);
  });

  it("keeps the central idle symbol and blinks it instead of drawing cartoon eyes", () => {
    act(() => {
      root.render(
        <BotAvatar
          profile={{ name: "norte" }}
          color="#147985"
          label="Norte"
          visual="idle"
          size={SIDEBAR_AVATAR_PX}
          testId="idle-avatar"
        />,
      );
    });
    const idle = host.querySelector('[data-testid="idle-avatar"]');
    const dot = idle?.querySelector(".avatar-blink circle.signal");
    expect(dot).toBeTruthy();
    expect(dot?.getAttribute("r")).toBe(String(IDLE_SIGNAL_R));
    expect(IDLE_SIGNAL_R).toBeGreaterThan(2);
    expect(idle?.querySelectorAll("circle.signal")).toHaveLength(1);
    expect(idle?.querySelector(".avatar-alert")).toBeNull();
    const css = readStyles();
    expect(css).toContain("@keyframes avatar-idle-life");
    expect(css).toContain("@keyframes avatar-idle-blink");
    expect(css).toContain("scaleY(0.08)");
    expect(css).toContain("avatar-idle-blink 19.5s");
    expect(css).toContain("12.821%");
    expect(css).toContain("92.308%");
    expect(css).toContain("overflow: visible");
  });

  it("blinks the central symbol in every state and freezes that blink when motion is off", () => {
    const states = ["idle", "working", "background", "waiting", "error"] as const;
    const circle = {
      name: "porto",
      ui_meta: { "hermes-bots": { shape: "circulo", custom: true, color: "#4842b7" } },
    };
    act(() => {
      root.render(
        <>
          {states.map((visual) => (
            <BotAvatar
              key={visual}
              profile={circle}
              color="#4842b7"
              label={visual}
              visual={visual}
              size={visual === "idle" ? 36 : SIDEBAR_AVATAR_PX}
              testId={`blink-${visual}`}
            />
          ))}
          <BotAvatar
            profile={{
              name: "vale",
              ui_meta: { "hermes-bots": { shape: "gota", custom: true, color: "#a84f16" } },
            }}
            color="#a84f16"
            label="gota"
            visual="idle"
            size={SIDEBAR_AVATAR_PX}
            testId="blink-offset"
          />
        </>,
      );
    });
    for (const visual of states) {
      const mark = host.querySelector(`[data-testid="blink-${visual}"]`);
      const blink = mark?.querySelector(".avatar-blink");
      expect(blink).toBeTruthy();
      expect(blink?.querySelector(".signal, .secondary-symbol")).toBeTruthy();
      expect((blink as HTMLElement).style.transformOrigin).toBe("16px 16px");
    }
    const idleChat = host.querySelector('[data-testid="blink-idle"] circle.signal');
    expect(idleChat?.getAttribute("r")).toBe(String(IDLE_SIGNAL_R));
    const offset = host.querySelector('[data-testid="blink-offset"] .avatar-blink') as HTMLElement;
    expect(offset.style.transformOrigin).toBe("16px 16px");
    const css = readStyles();
    expect(css).toContain("scaleY(0.08)");
    expect(css).toMatch(/\.avatar-blink \{[^}]*animation: avatar-idle-blink 19\.5s/);
    expect(css).toContain("13.169%");
    expect(css).toContain("33.169%");
    expect(css).toContain("47.528%");
    expect(css).toContain("65.99%");
    expect(css).toContain("79.323%");
    expect(css).toContain("92.656%");
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*\.avatar-blink/);
    expect(css).toContain("html[data-avatars-paused] .bot-avatar *");
    expect(css).toContain('[data-gateway="offline"] .avatar-blink');
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*\.avatar-blink[\s\S]*animation: none !important/,
    );
  });

  it("gives each bot its own blink phase and keeps one bot aligned across surfaces", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    act(() => {
      root.render(
        <>
          <BotAvatar
            profile={{ name: "porto" }}
            color="#4842b7"
            label="Porto"
            visual="idle"
            size={SIDEBAR_AVATAR_PX}
            testId="phase-side"
          />
          <BotAvatar
            profile={{ name: "porto" }}
            color="#4842b7"
            label="Porto chat"
            visual="working"
            size={36}
            testId="phase-chat"
          />
          <BotAvatar
            profile={{ name: "lume" }}
            color="#825439"
            label="Lume"
            visual="idle"
            size={SIDEBAR_AVATAR_PX}
            testId="phase-other"
          />
        </>,
      );
    });
    expect(now).toHaveBeenCalled();
    const side = clockDelay(host, "phase-side", "--blink-delay");
    const chat = clockDelay(host, "phase-chat", "--blink-delay");
    const other = clockDelay(host, "phase-other", "--blink-delay");
    expect(side).toBe(chat);
    expect(side).toBe(avatarClock(1000, "idle", "porto").blink);
    expect(other).toBe(avatarClock(1000, "idle", "lume").blink);
    expect(other).not.toBe(side);
  });

  it("draws a triangular alert badge on waiting and a glow on working", () => {
    act(() => {
      root.render(
        <>
          <BotAvatar
            profile={{ name: "vale" }}
            color="#a84f16"
            label="Vale"
            visual="waiting"
            size={SIDEBAR_AVATAR_PX}
            testId="waiting-avatar"
          />
          <BotAvatar
            profile={{ name: "porto" }}
            color="#4842b7"
            label="Porto"
            visual="working"
            size={SIDEBAR_AVATAR_PX}
            testId="working-avatar"
          />
        </>,
      );
    });
    expect(host.querySelector('[data-testid="waiting-avatar"] .avatar-alert')).toBeTruthy();
    expect(host.querySelector('[data-testid="waiting-avatar"] .signal')).toBeTruthy();
    expect(host.querySelector('[data-testid="working-avatar"] .avatar-glow')).toBeTruthy();
    expect(host.querySelector('[data-testid="working-avatar"] .avatar-alert')).toBeNull();
    const css = readStyles();
    expect(css).toContain("@keyframes avatar-stretch");
    expect(css).toContain("@keyframes avatar-hop");
    expect(css).toContain(".avatar-alert");
    expect(css).toContain(".avatar-glow");
    expect(css).toMatch(/\.avatar-stage \{[^}]*overflow: visible/);
    expect(css).toContain('[data-gateway="offline"] .avatar-glow');
  });

  it("holds the live status row through a short leave transition", () => {
    vi.useFakeTimers();
    const face = { profile: { name: "porto" }, color: "#4842b7", label: "Porto" };
    act(() => {
      root.render(
        <LiveStatus
          t={(key) => translate("pt-BR", key)}
          slots={[{ actor: "", phase: "working", at: 0 }]}
          face={face}
          unified={{ visual: "working", connected: true, description: "Notas", locale: "pt-BR" }}
        />,
      );
    });
    expect(host.querySelector(".live-status")).toBeTruthy();
    act(() => {
      root.render(
        <LiveStatus
          t={(key) => translate("pt-BR", key)}
          slots={[]}
          face={face}
          unified={{ visual: "idle", connected: true, description: "Notas", locale: "pt-BR" }}
        />,
      );
    });
    const leaving = host.querySelector(".live-status");
    expect(leaving).toBeTruthy();
    expect(leaving?.getAttribute("data-leave")).toBe("true");
    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(host.querySelector(".live-status")).toBeNull();
    vi.useRealTimers();
    const css = readStyles();
    expect(css).toContain("@keyframes live-status-in");
    expect(css).toContain("@keyframes live-status-out");
    expect(css).toContain("live-phrase-in 200ms ease");
  });
});
