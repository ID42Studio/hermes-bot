import { useCallback, useEffect, useRef, useState } from "react";
import { disconnectTauri, isTauri, openBrowserGateway, openTauriGateway } from "../bridge/link";
import { planRetry, radioOnline, sleepUnlessStopped } from "../bridge/retry";
import {
  classifyDialFailure,
  connectFailure,
  dialStatus,
  phaseAfterDialFailure,
  reconnectLoop,
  type AppPhase,
  type LinkStatus,
} from "../chat/connection";
import { activeConnection, purgeConnection, setActiveConnection } from "../connection-scope";
import {
  EMPTY_BOOK,
  activateConnection,
  clearReturnTo,
  disconnectConnection,
  loadConnections,
  removeConnection,
  returnTarget,
  setReturnTo,
  updateConnection,
  type ConnectionBook,
} from "../connections";
import { logRequestFailure } from "../debug";
import { saveLeftMarks, takeLeftMarks, type GatewayMarks } from "../gateway-news";
import {
  carriedPreviewSignIn,
  carryPreviewSignIn,
  chooseGateway,
  findGateway,
  gatewayColor,
  loadHostGateways,
  previewGateway,
  restartApp,
  type HostGateways,
} from "../gateways";
import { ProtocolError } from "../protocol/auth";
import type { HermesClient } from "../protocol/client";
import type { Failure } from "../protocol/failure";
import { setRelayRoute } from "../protocol/relay";
import type { FrameSocket } from "../protocol/socket";
import { hostOf as hostOfUrl } from "./app-shared";

export interface Credentials {
  serverUrl: string;
  username: string;
  password: string;
}

/** What the link needs from the chat. Read at call time, so they may change on every render. */
export interface ConnectionDeps {
  /** A new client with the chat's event handlers on it. Called once, before the first socket. */
  createClient: () => HermesClient;
  /** Read what the chat shows once a socket is attached. */
  afterAttach: (client: HermesClient) => Promise<void>;
  /** The socket dropped on its own and a redial begins. */
  onLinkLost: () => void;
  /** A dial starts: reset what the chat shows as live. */
  onDial: () => void;
  /** Answer what must not stay waiting on a gateway that is being left. */
  beforeLeave: () => void;
  /** Drop what the chat holds of the gateway on sign-out, or for another account. */
  onLogout: () => void;
  /** Boot step after the saved scope is read and before anything dials. */
  prepareBoot: (cancelled: () => boolean) => Promise<void>;
  noteAction: (method: string, error: unknown) => void;
}

function normalizeThrown(error: unknown): unknown {
  if (typeof error === "string") return new Error(error);
  if (error && typeof error === "object" && !(error instanceof Error) && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string") return new Error(message);
  }
  return error;
}

async function readTauriStatus(): Promise<{
  server_url: string;
  username: string;
  has_password: boolean;
  auth?: string;
  has_session?: boolean;
  connection_id?: string;
  route?: string;
  name?: string;
  color?: string;
} | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("credentials_status");
}

/**
 * The link to the gateway: the client and its socket, sign-in, dialing and
 * redialing, the app phase, and the saved connections and host gateways it
 * can switch to. The chat's own state stays in useChat and comes in as deps.
 */
export function useConnection(deps: ConnectionDeps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const clientRef = useRef<HermesClient | null>(null);
  const socketRef = useRef<FrameSocket | null>(null);
  const credentialsRef = useRef<Credentials | null>(null);
  const stoppedRef = useRef(false);
  const connectingRef = useRef(false);
  /** Counts up when the user leaves; a dial begun before that must not finish. */
  const dialEpoch = useRef(0);
  /** The link dropped while a dial still held `connectingRef`. */
  const lostRef = useRef(false);
  const reconnectRef = useRef<() => Promise<void>>(async () => undefined);
  const [phase, setPhase] = useState<AppPhase>("boot");
  const phaseRef = useRef<AppPhase>("boot");
  phaseRef.current = phase;
  const [status, setStatus] = useState<LinkStatus>("idle");
  const [failure, setFailure] = useState<Failure | null>(null);
  // Empty until the user types a gateway URL, or a saved login is loaded.
  // The example address is a placeholder in the form, not this value.
  const [serverUrl, setServerUrl] = useState("");
  const [username, setUsername] = useState("");
  const [authMode, setAuthMode] = useState<"password" | "oauth">("password");
  /** Gateway on the host this mount works with; empty is the host's own. */
  const [gatewayRoute, setGatewayRoute] = useState("");
  const [hostGateways, setHostGateways] = useState<HostGateways | null>(null);
  /** Marks of the gateway as it was left, until the first previews are compared. */
  const pendingNews = useRef<Partial<GatewayMarks> | null>(null);
  /** The latest mark of each bot chat and room, written down when leaving. */
  const liveMarks = useRef<GatewayMarks>({ bots: {}, rooms: {} });
  /**
   * Point everything kept per gateway at the saved connection and the host
   * gateway in use: browser REST URLs, avatar colors and local preferences.
   */
  const applyScope = (connection: string, route: string) => {
    setRelayRoute(route);
    setGatewayRoute(route);
    const owner = connection || (route ? "preview" : "");
    setActiveConnection(route ? `${owner}@${route}` : owner);
    // Boot and a sign-in both set the scope; only the first finds the marks.
    const left = takeLeftMarks(activeConnection());
    if (left) pendingNews.current = { ...left };
  };
  /** Saved connections of the installed app (independent hosts). */
  const [connectionBook, setConnectionBook] = useState<ConnectionBook>(EMPTY_BOOK);
  /** The connection to go back to from the sign-in form, if any. */
  const [returnConnection, setReturnConnection] = useState("");
  const refreshConnections = useCallback(() => {
    void loadConnections()
      .then(setConnectionBook)
      .catch((error) => logRequestFailure("connections_list", error));
  }, []);

  /** The account the chat on screen belongs to; empty when none signed in yet. */
  const accountRef = useRef("");
  /** Forget the account on screen. Its client goes too: it holds replay cursors. */
  const dropAccount = useCallback(() => {
    accountRef.current = "";
    depsRef.current.onLogout();
    clientRef.current?.close();
    clientRef.current = null;
    socketRef.current?.close();
    socketRef.current = null;
  }, []);

  /** End the dial of `epoch`, and dial again if the link dropped before it ended. */
  const endDial = useCallback((epoch: number) => {
    if (epoch !== dialEpoch.current) return;
    connectingRef.current = false;
    if (!lostRef.current || stoppedRef.current) return;
    lostRef.current = false;
    setStatus("reconnecting");
    void reconnectRef.current();
  }, []);

  /** Stop the link, including a dial in flight, whose result is then dropped. */
  const abandonDial = useCallback(() => {
    dialEpoch.current += 1;
    stoppedRef.current = true;
    connectingRef.current = false;
    lostRef.current = false;
  }, []);

  const attachClient = useCallback(async (socket: FrameSocket, epoch: number) => {
    if (epoch !== dialEpoch.current) {
      socket.close();
      throw new ProtocolError("cancelled", "Signed out while connecting.");
    }
    let client = clientRef.current;
    if (!client) {
      client = depsRef.current.createClient();
      client.onClose(() => {
        if (stoppedRef.current) return;
        depsRef.current.onLinkLost();
        // Keep the last visual. The gateway is gone, so the rows stay frozen
        // until the link returns instead of dropping to idle or a stuck timer.
        setStatus("reconnecting");
        lostRef.current = connectingRef.current;
        void reconnectRef.current();
      });
      clientRef.current = client;
    }
    socketRef.current?.close();
    socketRef.current = socket;
    try {
      await client.attach(socket);
    } finally {
      // Up to here the dial itself fails and is retried by its caller.
      if (epoch === dialEpoch.current) lostRef.current = false;
    }
    setStatus("open");
    setFailure(null);
    setPhase("chat");
    await depsRef.current.afterAttach(client);
  }, []);

  const openSocket = useCallback(async (credentials?: Credentials) => {
    if (isTauri()) return openTauriGateway();
    const remembered = credentials ?? credentialsRef.current;
    if (!remembered) throw new ProtocolError("needs_login", "Sign in first.");
    return openBrowserGateway(remembered.serverUrl, remembered.username, remembered.password);
  }, []);

  const connectWith = useCallback(
    async (credentials?: Credentials, options?: { nested?: boolean }): Promise<Failure | null> => {
      if (connectingRef.current && !options?.nested) return null;
      const epoch = dialEpoch.current;
      connectingRef.current = true;
      stoppedRef.current = false;
      depsRef.current.onDial();
      if (credentials) {
        // An expired sign-in returns to the form without a sign-out.
        const account = `${credentials.serverUrl} ${credentials.username}`;
        if (accountRef.current && accountRef.current !== account) dropAccount();
        accountRef.current = account;
        credentialsRef.current = credentials;
        setServerUrl(credentials.serverUrl);
        setUsername(credentials.username);
        setAuthMode("password");
      }
      setStatus(dialStatus);
      setFailure(null);
      try {
        if (isTauri() && credentials) {
          const { invoke } = await import("@tauri-apps/api/core");
          const connection = await invoke<string>("credentials_save", {
            serverUrl: credentials.serverUrl,
            username: credentials.username,
            password: credentials.password,
          });
          const status = await readTauriStatus();
          applyScope(status?.connection_id ?? connection, status?.route ?? "");
        }
        const socket = await openSocket(credentials);
        await attachClient(socket, epoch);
        return null;
      } catch (error) {
        if (epoch !== dialEpoch.current) return null;
        logRequestFailure("connect", error);
        const outcome = classifyDialFailure(error, "connect");
        if (outcome.kind === "feature") {
          depsRef.current.noteAction(outcome.method, error);
          setStatus("open");
          setPhase("chat");
          setFailure(null);
          return outcome.failure;
        }
        setFailure(outcome.failure);
        setStatus("closed");
        setPhase((current) => phaseAfterDialFailure(current, outcome.auth));
        return outcome.failure;
      } finally {
        if (!options?.nested) endDial(epoch);
      }
    },
    [attachClient, endDial, openSocket],
  );

  const connectCloud = useCallback(
    async (serverUrl: string): Promise<"connected" | "cancelled" | Failure> => {
      if (!isTauri()) {
        const failure = { code: "cloud_desktop", detail: "" };
        setFailure(failure);
        setStatus("closed");
        setPhase("onboarding");
        return failure;
      }
      if (connectingRef.current) {
        return { code: "oauth", detail: "Sign-in is already running." };
      }
      const epoch = dialEpoch.current;
      connectingRef.current = true;
      stoppedRef.current = false;
      const wasChat = phaseRef.current === "chat";
      setStatus(wasChat ? "reconnecting" : "connecting");
      setFailure(null);
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const saved = await invoke<{ server_url: string; connection_id: string }>("cloud_sign_in", {
          serverUrl,
        });
        const status = await readTauriStatus();
        if (epoch !== dialEpoch.current) return "cancelled";
        // The browser sign-in does not say whose account it was.
        dropAccount();
        accountRef.current = `${saved.server_url} `;
        applyScope(status?.connection_id ?? saved.connection_id ?? "", status?.route ?? "");
        setAuthMode("oauth");
        setServerUrl(saved.server_url);
        setUsername("");
        const failure = await connectWith(undefined, { nested: true });
        if (failure) return failure;
        return "connected";
      } catch (error) {
        if (epoch !== dialEpoch.current) return "cancelled";
        const failure = connectFailure(normalizeThrown(error));
        if (failure.code === "cancelled") {
          setFailure(null);
          setStatus(wasChat ? "open" : "closed");
          return "cancelled";
        }
        if (wasChat) {
          setStatus("open");
          return failure;
        }
        setFailure(failure);
        setStatus("closed");
        setPhase("onboarding");
        return failure;
      } finally {
        endDial(epoch);
      }
    },
    [connectWith, endDial],
  );

  const reconnect = useCallback(async () => {
    if (stoppedRef.current || connectingRef.current) return;
    const epoch = dialEpoch.current;
    const stopped = () => stoppedRef.current || epoch !== dialEpoch.current;
    connectingRef.current = true;
    try {
      const end = await reconnectLoop({
        dial: async () => attachClient(await openSocket(), epoch),
        stopped,
        // A phone drops the link in a lift, a tunnel, a train. Wait with
        // backoff and jitter instead of dialing without pause, and stay off the
        // radio entirely while it reports no network: `online` will wake the
        // visibility handler and dial for real.
        wait: (attempt) => sleepUnlessStopped(planRetry(attempt, radioOnline()).delayMs, stopped),
        onError: (error) => logRequestFailure("reconnect", error),
        onRetry: (failure) => {
          if (stopped()) return;
          setFailure(failure);
          setStatus("reconnecting");
        },
      });
      if (stopped()) return;
      if (end.kind === "feature") {
        depsRef.current.noteAction(end.method, end.error);
        setStatus("open");
        setPhase("chat");
        setFailure(null);
      } else if (end.kind === "auth") {
        setFailure(end.failure);
        setPhase("onboarding");
        setStatus("closed");
      }
    } finally {
      endDial(epoch);
    }
  }, [attachClient, endDial, openSocket]);

  reconnectRef.current = reconnect;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const saved = await readTauriStatus();
      if (cancelled) return;
      applyScope(saved?.connection_id ?? "", isTauri() ? (saved?.route ?? "") : previewGateway());
      if (saved?.server_url) setServerUrl(saved.server_url);
      if (saved?.username) setUsername(saved.username);
      if (saved?.server_url) accountRef.current = `${saved.server_url} ${saved.username}`;
      if (saved?.auth === "oauth") setAuthMode("oauth");
      await depsRef.current.prepareBoot(() => cancelled);
      if (cancelled) return;
      refreshConnections();
      const back = returnTarget();
      if (back.id && back.id !== saved?.connection_id) setReturnConnection(back.id);
      else if (back.blankForm && back.id) setReturnConnection(back.id);
      if (back.blankForm) {
        // "New connection": start from an empty form, the active one untouched.
        setServerUrl("");
        setUsername("");
        setAuthMode("password");
        setPhase("onboarding");
        return;
      }
      const carried = isTauri() ? null : carriedPreviewSignIn();
      if (carried) {
        setServerUrl(carried.serverUrl);
        setUsername(carried.username);
        await connectWith(carried);
      } else if (saved?.has_session ?? saved?.has_password) {
        await connectWith();
      } else {
        setPhase("onboarding");
      }
    })();
    return () => {
      cancelled = true;
    };
    // Boot once. connectWith identity changes must not loop the effect.
  }, []);

  // Once a gateway opens, the way back is no longer needed, and the list may
  // hold a connection that was just made.
  useEffect(() => {
    if (status !== "open") return;
    clearReturnTo();
    setReturnConnection("");
    refreshConnections();
  }, [status, refreshConnections]);

  // The host's gateway list, read once the socket is up, or when another
  // gateway of the host failed to open, to name it and offer the way back.
  const listWanted = status === "open" || (status === "closed" && gatewayRoute !== "");
  useEffect(() => {
    if (!listWanted) return;
    let cancelled = false;
    void loadHostGateways(serverUrl, hostOfUrl(serverUrl))
      .then((list) => {
        if (!cancelled) setHostGateways(list);
      })
      .catch((error) => logRequestFailure("gateway-connections", error));
    return () => {
      cancelled = true;
    };
  }, [listWanted, serverUrl]);

  /**
   * Leave this gateway and start the app over on another one of the host.
   * An open vault or secret window is declined so the gateway is not left
   * waiting; a reply in progress goes on on the gateway.
   */
  /** Close everything on this gateway before the app starts over elsewhere. */
  const leaveGateway = useCallback(() => {
    depsRef.current.beforeLeave();
    abandonDial();
    saveLeftMarks(activeConnection(), liveMarks.current);
    if (!isTauri()) carryPreviewSignIn(credentialsRef.current);
    clientRef.current?.close();
    socketRef.current?.close();
  }, [abandonDial]);

  const switchGateway = useCallback(
    async (id: string) => {
      leaveGateway();
      try {
        await disconnectTauri();
        await chooseGateway(id);
      } finally {
        // On failure the app starts over on the gateway that is still chosen.
        restartApp();
      }
    },
    [leaveGateway],
  );

  /**
   * Start the app over on another saved connection: another host, with its
   * own sign-in. A connection without its secret opens the sign-in form,
   * with a way back to this one.
   */
  const switchConnection = useCallback(
    async (id: string) => {
      const from = activeConnection().split("@")[0];
      leaveGateway();
      try {
        await disconnectTauri();
        await activateConnection(id);
        setReturnTo(from);
      } finally {
        restartApp();
      }
    },
    [leaveGateway],
  );

  /** Open an empty sign-in form for another host; the active one stays saved. */
  const startNewConnection = useCallback(async () => {
    const from = activeConnection().split("@")[0];
    leaveGateway();
    try {
      await disconnectTauri();
    } finally {
      setReturnTo(from, { blankForm: true });
      restartApp();
    }
  }, [leaveGateway]);

  /** Leave the sign-in form for the connection the user came from. */
  const backToConnection = useCallback(async () => {
    const target = returnConnection;
    clearReturnTo();
    if (!target) return;
    try {
      await activateConnection(target);
    } finally {
      restartApp();
    }
  }, [returnConnection]);

  /** Rename a saved connection or change its color. */
  const editConnection = useCallback(
    async (id: string, name: string, color: string) => {
      await updateConnection(id, name, color);
      refreshConnections();
    },
    [refreshConnections],
  );

  /** Forget another connection's secret; it stays in the list. */
  const disconnectOther = useCallback(
    async (id: string) => {
      await disconnectConnection(id);
      refreshConnections();
    },
    [refreshConnections],
  );

  /** Remove another connection, its secret and what this device kept for it. */
  const forgetConnection = useCallback(
    async (id: string) => {
      await removeConnection(id);
      purgeConnection(id);
      refreshConnections();
    },
    [refreshConnections],
  );

  const logout = useCallback(async () => {
    abandonDial();
    credentialsRef.current = null;
    carryPreviewSignIn(null);
    setStatus("closed");
    setPhase("onboarding");
    dropAccount();
    if (isTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      // The socket first: a failure to clear must not leave it open.
      await disconnectTauri();
      await invoke("credentials_clear");
      refreshConnections();
    }
  }, [abandonDial, dropAccount, refreshConnections]);

  return {
    clientRef,
    credentialsRef,
    stoppedRef,
    pendingNews,
    liveMarks,
    phase,
    status,
    failure,
    serverUrl,
    setServerUrl,
    username,
    setUsername,
    authMode,
    connectWith,
    connectCloud,
    reconnect,
    logout,
    gatewayRoute,
    hostGateways,
    activeGateway: hostGateways ? findGateway(hostGateways, gatewayRoute) : null,
    gatewayColor: gatewayColor(gatewayRoute, hostGateways?.others ?? []),
    switchGateway,
    connectionBook,
    returnConnection:
      connectionBook.connections.find((item) => item.id === returnConnection) ?? null,
    switchConnection,
    startNewConnection,
    backToConnection,
    refreshConnections,
    editConnection,
    disconnectOther,
    forgetConnection,
  };
}
