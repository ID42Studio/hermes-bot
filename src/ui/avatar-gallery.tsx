import { useEffect, useState } from "react";
import { AVATAR_SHAPES, type ProfileAppearance } from "../bots/avatar";
import { AVATAR_GROUPS, AVATAR_GROUP_KEY } from "../bots/avatar-shapes";
import {
  AVATAR_LABEL_KEY,
  AVATAR_ROW_KEY,
  avatarRowText,
  type AvatarVisual,
} from "../bots/avatar-state";
import { translate, type MessageKey } from "../i18n";
import { BotAvatar, SIDEBAR_AVATAR_PX } from "./bot-avatar";
import { LiveStatus } from "./live-status";

/** Fictional roster used only by the dev gallery and the state screenshots. */
const DEMOS: {
  id: string;
  shape: string;
  color: string;
  visual: AvatarVisual;
  description: string;
}[] = [
  {
    id: "norte",
    shape: "hexagono",
    color: "#147985",
    visual: "idle",
    description: "Notas do litoral norte para a reunião de planejamento da semana que vem",
  },
  {
    id: "porto",
    shape: "circulo",
    color: "#4842b7",
    visual: "working",
    description: "Organização de tarefas",
  },
  {
    id: "vale",
    shape: "capsula",
    color: "#a84f16",
    visual: "waiting",
    description: "Pauta da reunião",
  },
  {
    id: "lume",
    shape: "gota",
    color: "#825439",
    visual: "background",
    description: "Pesquisa de exemplo",
  },
  {
    id: "cerro",
    shape: "escudo",
    color: "#ac344b",
    visual: "error",
    description: "Planejamento",
  },
];

function appearance(demo: (typeof DEMOS)[number]): ProfileAppearance {
  return {
    name: demo.id,
    ui_meta: { "hermes-bots": { shape: demo.shape, custom: true, color: demo.color } },
  };
}

function rowText(
  t: (key: MessageKey) => string,
  demo: (typeof DEMOS)[number],
  connected: boolean,
): string {
  const live = demo.visual === "idle" ? demo.description : t(AVATAR_ROW_KEY[demo.visual]);
  const label = t(AVATAR_LABEL_KEY[demo.visual]).toLocaleLowerCase("pt-BR");
  return avatarRowText({
    connected,
    visual: demo.visual,
    description: demo.description,
    live,
    lastState: t("avatar.lastState").replace("{state}", label),
  });
}

function DemoRows(props: { t: (key: MessageKey) => string; connected: boolean }) {
  return (
    <ul className="bots">
      {DEMOS.map((demo) => (
        <li key={demo.id}>
          <div className="bot-line">
            <button type="button" className="bot-main" data-state={demo.visual}>
              <BotAvatar
                profile={appearance(demo)}
                color={demo.color}
                label={demo.id}
                visual={demo.visual}
                size={SIDEBAR_AVATAR_PX}
                interactive={props.connected}
              />
              <span>
                <strong>{demo.id}</strong>
                <small>{rowText(props.t, demo, props.connected)}</small>
              </span>
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Cycles the chat status so enter and exit transitions can be reviewed. */
function StatusCycle(props: { t: (key: MessageKey) => string; working: (typeof DEMOS)[number] }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const timer = window.setInterval(() => setOn((value) => !value), 2400);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <section className="avatar-shot avatar-chat-shot" data-shot="chat-cycle">
      <div className="bubble user">Organize as notas da semana.</div>
      {on ? null : <div className="bubble assistant">Separei as notas em três grupos.</div>}
      <LiveStatus
        t={props.t}
        slots={on ? [{ actor: "", phase: "working", at: 0 }] : []}
        face={{
          profile: appearance(props.working),
          color: props.working.color,
          label: props.working.id,
        }}
        unified={{
          visual: on ? "working" : "idle",
          connected: true,
          description: props.working.description,
          locale: "pt-BR",
        }}
      />
    </section>
  );
}

/** Dev-only board for the five states, the offline treatment, and all 32 shapes. */
export function AvatarGallery() {
  const t = (key: MessageKey) => translate("pt-BR", key);
  const working = DEMOS[1];
  return (
    <main className="avatar-gallery" data-testid="avatar-gallery">
      <section className="avatar-shot sidebar" data-shot="sidebar">
        <DemoRows t={t} connected />
      </section>
      <section className="avatar-shot" data-shot="offline" data-gateway="offline">
        <p className="gateway-warning" role="status">
          {t("avatar.gatewayOffline")}
        </p>
        <DemoRows t={t} connected={false} />
      </section>
      <section className="avatar-shot" data-shot="shapes">
        {AVATAR_GROUPS.map((group) => (
          <div key={group} className="avatar-shape-group">
            <h3>{t(AVATAR_GROUP_KEY[group])}</h3>
            <div className="avatar-shapes">
              {AVATAR_SHAPES.filter((shape) => shape.group === group).map((shape) => (
                <div key={shape.id} className="avatar-shape-card" data-shape={shape.id}>
                  <BotAvatar
                    profile={{
                      name: shape.id,
                      ui_meta: { "hermes-bots": { shape: shape.id, custom: true } },
                    }}
                    color="#4842b7"
                    label={t(shape.nameKey)}
                    visual="idle"
                    size={48}
                  />
                  <span>{t(shape.nameKey)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className="avatar-shot avatar-chat-shot" data-shot="chat">
        <div className="bubble user">Organize as notas da semana.</div>
        <div className="bubble assistant">Separei as notas em três grupos.</div>
        <LiveStatus
          t={t}
          slots={[{ actor: "", phase: "working", at: 0 }]}
          face={{
            profile: appearance(working),
            color: working.color,
            label: working.id,
          }}
          unified={{
            visual: "working",
            connected: true,
            description: working.description,
            locale: "pt-BR",
          }}
        />
      </section>
      <section className="avatar-shot avatar-chat-shot" data-shot="chat-tilt">
        <div className="bubble user">Organize as notas da semana.</div>
        <div className="bubble assistant">Separei as notas em três grupos.</div>
        <div className="avatar-tilt-row">
          <BotAvatar
            profile={appearance(working)}
            color={working.color}
            label={working.id}
            visual="working"
            size={72}
          />
          <span>{t("avatar.row.working")}</span>
        </div>
      </section>
      <section className="avatar-shot avatar-chat-shot" data-shot="chat-waiting">
        <div className="bubble user">Posso enviar o resumo?</div>
        <LiveStatus
          t={t}
          slots={[{ actor: "", phase: "waiting", at: 0 }]}
          face={{
            profile: appearance(DEMOS[2]),
            color: DEMOS[2].color,
            label: DEMOS[2].id,
          }}
          unified={{
            visual: "waiting",
            connected: true,
            description: DEMOS[2].description,
            locale: "pt-BR",
          }}
        />
      </section>
      <StatusCycle t={t} working={working} />
      <section className="avatar-shot avatar-chat-shot" data-shot="chat-background">
        <LiveStatus
          t={t}
          slots={[{ actor: "", phase: "working", at: 0 }]}
          face={{
            profile: appearance(DEMOS[3]),
            color: DEMOS[3].color,
            label: DEMOS[3].id,
          }}
          unified={{
            visual: "background",
            connected: true,
            description: DEMOS[3].description,
            locale: "pt-BR",
          }}
        />
      </section>
    </main>
  );
}
