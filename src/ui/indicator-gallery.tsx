import { useState } from "react";
import { BotAvatar } from "./bot-avatar";
import type { TurnMeter } from "../chat/status";
import type { MessageKey } from "../i18n";
import { LiveStatus, type StatusFace } from "./live-status";
import { useChat } from "./useChat";

const SHAPE_SAMPLES = [
  { id: "flor", color: "#d64545", name: "hermes", label: "Hermes" },
  { id: "escudo", color: "#7a4db3", name: "pesquisa", label: "Pesquisa" },
  { id: "losango", color: "#2a3cc7", name: "atlas", label: "Atlas" },
  { id: "circulo", color: "#d9922b", name: "hermes", label: "Hermes" },
  { id: "estrela", color: "#d64545", name: "atlas", label: "Atlas" },
] as const;

function shapeFace(sample: (typeof SHAPE_SAMPLES)[number]): StatusFace {
  return {
    profile: {
      name: sample.name,
      ui_meta: { "hermes-bots": { shape: sample.id, custom: true, color: sample.color } },
    },
    color: sample.color,
    label: sample.label,
  };
}

const GALLERY_FACE: StatusFace = shapeFace(SHAPE_SAMPLES[0]);

export function IndicatorGallery(props: { t: (key: MessageKey) => string }) {
  const [now] = useState(() => Date.now());
  const samples: {
    id: string;
    label: string;
    slots: ReturnType<typeof useChat>["live"]["slots"];
    work?: ReturnType<typeof useChat>["live"]["work"];
    meters?: Record<string, TurnMeter>;
    retry?: boolean;
  }[] = [
    {
      id: "thinking",
      label: "thinking",
      slots: [{ actor: "", phase: "thinking", at: now }],
      meters: { "": { startedAt: now, steps: 0, tools: [] } },
    },
    {
      id: "reading",
      label: "reading",
      slots: [{ actor: "", phase: "reading", at: now, target: "manifest.py" }],
      meters: { "": { startedAt: now, steps: 1, tools: ["read"] } },
    },
    {
      id: "writing",
      label: "writing",
      slots: [{ actor: "", phase: "writing", at: now, target: "jogo_adivinha.py" }],
      meters: { "": { startedAt: now, steps: 1, tools: ["write"] } },
    },
    {
      id: "running",
      label: "running",
      slots: [{ actor: "", phase: "running", at: now }],
      meters: { "": { startedAt: now, steps: 1, tools: ["run"] } },
    },
    {
      id: "searching",
      label: "searching",
      slots: [{ actor: "", phase: "searching", at: now }],
      meters: { "": { startedAt: now, steps: 1, tools: ["search"] } },
    },
    {
      id: "browsing",
      label: "browsing",
      slots: [{ actor: "", phase: "browsing", at: now }],
      meters: { "": { startedAt: now, steps: 1, tools: ["page"] } },
    },
    {
      id: "delegating",
      label: "delegating",
      slots: [],
      work: { subagentIds: ["a", "b"], processes: 0 },
    },
    {
      id: "long",
      label: "long",
      slots: [{ actor: "", phase: "working", at: now }],
      meters: { "": { startedAt: now - 9_000, steps: 2, tools: ["a", "b"] } },
    },
    {
      id: "elapsed",
      label: "elapsed",
      slots: [{ actor: "", phase: "working", at: now - 25_000 }],
      meters: { "": { startedAt: now - 25_000, steps: 2, tools: ["a", "b"] } },
    },
    {
      id: "waiting",
      label: "waiting",
      slots: [{ actor: "", phase: "waiting", at: now }],
    },
    {
      id: "answer",
      label: "answer",
      slots: [{ actor: "", phase: "answer", at: now }],
    },
    {
      id: "error",
      label: "error",
      slots: [{ actor: "", phase: "error", at: now, retry: true }],
      retry: true,
    },
    {
      id: "stopped",
      label: "stopped",
      slots: [{ actor: "", phase: "stopped", at: now }],
    },
  ];
  return (
    <main className="indicator-gallery" data-testid="indicator-gallery">
      <h1>{props.t("live.long")}</h1>
      <ul className="indicator-shapes" data-testid="working-avatars">
        {SHAPE_SAMPLES.map((sample) => (
          <li key={sample.id}>
            <BotAvatar
              working
              size={56}
              profile={shapeFace(sample).profile}
              color={sample.color}
              label={sample.label}
              testId={`working-shape-${sample.id}`}
            />
            <span>{sample.id}</span>
          </li>
        ))}
      </ul>
      {samples.map((sample) => (
        <section key={sample.id} data-testid={`indicator-${sample.id}`}>
          <small>{sample.label}</small>
          <LiveStatus
            t={props.t}
            slots={sample.slots}
            work={sample.work}
            meters={sample.meters}
            face={GALLERY_FACE}
            onRetry={sample.retry ? () => undefined : undefined}
          />
        </section>
      ))}
    </main>
  );
}
