import { useEffect, useRef, useState } from "react";
import type { AvatarVisual } from "../bots/avatar-state";
import { composeOutgoing, type QuoteDraft } from "../chat/quote";
import type { TimelineItem } from "../chat/reduce";
import type { MessageKey } from "../i18n";
import { bannerText, colorFor, labelFor } from "./app-shared";
import { Composer } from "./composer";
import { latestAssistantExcerpt } from "./document-panel";
import { DocumentPanel, LatestReply } from "./document-panel-view";
import { FindBar } from "./find-bar";
import { ChevronLeftIcon, MenuIcon, PanelIcon, SearchIcon } from "./icons";
import { ModelPicker } from "./model-picker";
import { RoomTranscript, Transcript } from "./transcript";
import type { Chat } from "./useChat";
import { lastAssistantMessage } from "./useVoiceConversation";

/** The open bot chat or room: its top bar, transcript, composer and open document. */
export function Conversation(props: {
  t: (key: MessageKey) => string;
  chat: Chat;
  title: string;
  subtitle: string;
  visuals: Record<string, AvatarVisual>;
  documentOpen: boolean;
  /** The bot list covers the conversation, as on a phone. */
  listCovers: boolean;
  transcriptItems: TimelineItem[];
  /** The list holds something new, such as an update. */
  notice: boolean;
  findOpen: boolean;
  setFindOpen: (next: boolean | ((open: boolean) => boolean)) => void;
  onPanel: () => void;
}) {
  const { t, chat, title, subtitle, visuals, documentOpen, listCovers, transcriptItems } = props;
  const { notice, findOpen, setFindOpen, onPanel } = props;
  const [quote, setQuote] = useState<QuoteDraft | null>(null);
  const jumpBot = useRef<() => void>(() => undefined);
  const jumpRoom = useRef<() => void>(() => undefined);
  const dropAttach = useRef<(files: File[]) => void>(() => undefined);
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    setQuote(null);
  }, [chat.profile, chat.roomId, chat.surface]);
  const activeProfile = chat.profiles.find((profile) => profile.name === chat.profile);
  const gatewayOnline = chat.status === "open";
  const disconnected = chat.status !== "open" && chat.status !== "idle";
  const latestReply = latestAssistantExcerpt(transcriptItems);
  const lastBotReply = chat.surface === "bot" ? lastAssistantMessage(chat.items) : null;

  return (
    <section
      className={["chat", dropping ? "dropping" : "", documentOpen ? "document-open" : ""]
        .filter(Boolean)
        .join(" ")}
      onDragOver={(event) => {
        if ([...event.dataTransfer.types].includes("Files")) {
          event.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return;
        event.preventDefault();
        setDropping(false);
        dropAttach.current([...event.dataTransfer.files]);
      }}
    >
      {dropping ? <p className="drop-overlay">{t("attach.drop")}</p> : null}
      <div className="chat-column" inert={documentOpen || listCovers ? true : undefined}>
        <header className="topbar" data-tauri-drag-region>
          <button
            className="ghost menu-button"
            data-testid="menu"
            aria-label={t(notice ? "update.menuNotice" : "nav.menu")}
            title={t(notice ? "update.menuNotice" : "nav.menu")}
            onClick={() => chat.setDrawerOpen(true)}
          >
            <MenuIcon />
            {/* The update card is in the list, which a phone keeps closed. */}
            {notice ? (
              <i className="menu-notice" data-testid="menu-notice" aria-hidden="true" />
            ) : null}
          </button>
          <div className="titles" data-tauri-drag-region>
            <strong data-tauri-drag-region>{title}</strong>
            <span data-tauri-drag-region>{subtitle}</span>
          </div>
          <div className="topbar-tools">
            <button
              type="button"
              className={findOpen ? "ghost find-open selected" : "ghost find-open"}
              data-testid="find-open"
              aria-label={t("find.open")}
              title={`${t("find.open")} (Ctrl+F)`}
              onClick={() => setFindOpen((open) => !open)}
            >
              <SearchIcon />
            </button>
            {chat.surface === "bot" ? (
              <ModelPicker
                t={t}
                label={chat.modelId || t("model.open")}
                reasoning={chat.reasoning}
                fast={chat.fastMode}
                models={chat.models}
                onOpen={() => void chat.loadModels()}
                onApply={(patch) => void chat.applyModel(patch)}
              />
            ) : null}
            <span
              className={`status status-${chat.status}`}
              data-testid="connection"
              title={t(`status.${chat.status}` as MessageKey)}
            >
              <i className="status-dot" aria-hidden="true" />
              <span className="status-label">{t(`status.${chat.status}` as MessageKey)}</span>
            </span>
            <button
              type="button"
              className={chat.tasksOpen ? "ghost panel-toggle selected" : "ghost panel-toggle"}
              data-testid="panel-toggle"
              aria-label={chat.tasksOpen ? t("panel.close") : t("panel.open")}
              aria-pressed={chat.tasksOpen}
              title={chat.tasksOpen ? t("panel.close") : t("panel.open")}
              onClick={onPanel}
            >
              <PanelIcon />
            </button>
          </div>
        </header>
        {findOpen ? (
          <FindBar
            t={t}
            revision={`${chat.items.length}:${chat.roomEvents.length}:${chat.profile}:${chat.roomId}`}
            onClose={() => setFindOpen(false)}
          />
        ) : null}
        {disconnected && chat.failure ? (
          <p className="banner" data-testid="banner">
            {bannerText(t, chat.failure.code, chat.failure.detail)}
          </p>
        ) : null}
        {chat.actionError ? <p className="notice">{chat.actionError}</p> : null}
        {chat.chatLookupFailed ? (
          <p className="banner" data-testid="history-retry">
            {t("history.lookupFailed")}
            <button type="button" onClick={() => void chat.retryChat()}>
              {t("history.retry")}
            </button>
          </p>
        ) : null}
        {chat.viewingStored ? (
          <p className="stored-bar" data-testid="history-back-bar">
            <button
              type="button"
              className="quiet"
              data-testid="history-back"
              onClick={() => void chat.backToBotChat()}
            >
              <ChevronLeftIcon />
              {t("history.back")}
            </button>
          </p>
        ) : null}
        {chat.surface === "room" ? (
          <RoomTranscript
            t={t}
            events={chat.roomEvents}
            pending={chat.historyPending}
            serverUrl={chat.serverUrl}
            cards={chat.cards}
            prompts={chat.prompts}
            faces={chat.profiles.map((profile) => ({
              profile,
              color: colorFor(profile, chat.serverUrl, chat.avatarColors),
              label: labelFor(profile),
            }))}
            face={
              activeProfile
                ? {
                    profile: activeProfile,
                    color: colorFor(activeProfile, chat.serverUrl, chat.avatarColors),
                    label: labelFor(activeProfile),
                  }
                : undefined
            }
            onAnswer={chat.answer}
            onAck={chat.ackPrompt}
            onReply={setQuote}
            visuals={visuals}
            connected={gatewayOnline}
            locale={chat.locale}
            bindJump={(jump) => {
              jumpRoom.current = jump;
            }}
          />
        ) : (
          <Transcript
            t={t}
            items={chat.items}
            pending={chat.historyPending}
            prompts={chat.prompts}
            slots={chat.live.slots}
            work={chat.live.work}
            meters={chat.live.meters}
            faces={chat.profiles.map((profile) => ({
              profile,
              color: colorFor(profile, chat.serverUrl, chat.avatarColors),
              label: labelFor(profile),
            }))}
            face={
              activeProfile
                ? {
                    profile: activeProfile,
                    color: colorFor(activeProfile, chat.serverUrl, chat.avatarColors),
                    label: labelFor(activeProfile),
                  }
                : undefined
            }
            onRetry={
              chat.live.slots.some((slot) => slot.retry) ? () => void chat.retryLive() : undefined
            }
            unified={{
              visual: visuals[chat.profile] ?? "idle",
              connected: gatewayOnline,
              description: activeProfile?.description || activeProfile?.model || chat.profile,
              locale: chat.locale,
            }}
            serverUrl={chat.serverUrl}
            profile={chat.profile}
            profileLabel={activeProfile ? labelFor(activeProfile) : chat.profile}
            onAnswer={chat.answer}
            onAck={chat.ackPrompt}
            onReply={setQuote}
            bindJump={(jump) => {
              jumpBot.current = jump;
            }}
          />
        )}
      </div>
      <div className="document-dock">
        {documentOpen ? <LatestReply text={latestReply} /> : null}
        <Composer
          t={t}
          streaming={chat.surface === "bot" && chat.streaming}
          disabled={
            chat.surface === "room"
              ? !chat.roomId || chat.status === "connecting"
              : !chat.sessionId || chat.status === "connecting"
          }
          placeholder={
            chat.surface === "room"
              ? t("room.placeholder")
              : t("chat.placeholder").replace(
                  "{name}",
                  activeProfile ? labelFor(activeProfile) : "Hermes",
                )
          }
          quote={quote}
          onCancelQuote={() => setQuote(null)}
          serverUrl={chat.serverUrl}
          profile={chat.surface === "room" ? chat.taskProfile || chat.profile : chat.profile}
          room={chat.surface === "room"}
          sessionId={chat.sessionId}
          onComplete={(word) => chat.completePath(word)}
          bindDrop={(add) => {
            dropAttach.current = add;
          }}
          queue={chat.queue}
          onEditQueue={chat.editQueue}
          onRemoveQueue={chat.removeQueue}
          onSlash={(query) => chat.completeSlash(query)}
          onSend={async (text, drafts, mode) => {
            const body = mode && mode !== "send" ? text : composeOutgoing(text, quote);
            const sent = await chat.send(body, drafts, mode);
            if (sent) {
              // A quote picked during the send belongs to the next message.
              setQuote((current) => (current === quote ? null : current));
              (chat.surface === "room" ? jumpRoom : jumpBot).current();
            }
            return sent;
          }}
          onStop={() => void chat.interrupt()}
          lastReply={lastBotReply}
        />
      </div>
      <DocumentPanel t={t} />
    </section>
  );
}
