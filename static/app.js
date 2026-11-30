/**
 * PolyRealms LAN — Main Client Application (ES Module)
 * Features:
 *  - 6 Original Realms & 24 Bespoke Heroes (4 unique Hero classes per Realm)
 *  - Separate Top Score Section, Dedicated Bottom Dock + Inspector, Lower-Right Chat/Logs Drawer
 *  - Continue Mode Saved Battles UX, Strict Mark Ready Lock & Strategic Map Topologies
 */

import { IsoRenderer } from "./renderer/IsoRenderer.js";

const DEFAULT_CLOUD_ORIGIN = "https://polyrealms.just-developer.online";
const STORAGE_TOKEN_KEY = "polyrealms_lan_token";
const STORAGE_ONLINE_TOKEN_KEY = "polyrealms_online_token";
const STORAGE_NAME_KEY = "polyrealms_lan_name";
const STORAGE_ROOM_KEY = "polyrealms_room_code";
const STORAGE_ONLINE_ROOM_KEY = "polyrealms_online_room_code";
const STORAGE_RECOVERY_KEY = "polyrealms_recovery_code";
const STORAGE_ONLINE_RECOVERY_KEY = "polyrealms_online_recovery_code";
const STORAGE_LAN_RECOVERY_KEY = "polyrealms_lan_recovery_code";
const STORAGE_LAN_VERIFIED_HOST_KEY = "polyrealms_lan_verified_host";

function isCloudHostname(hostname = window.location.hostname) {
  return (
    hostname === "polyrealms.just-developer.online" ||
    hostname.endsWith(".vercel.app") ||
    hostname.endsWith(".just-developer.online")
  );
}

function isLocalHostMachine(hostname = window.location.hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function cleanRoomStr(raw) {
  const cleaned = String(raw || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10);
  return cleaned || "ARENA1";
}

function readInitialRoomCode() {
  const q = new URLSearchParams(window.location.search).get("room");
  if (q) return cleanRoomStr(q);
  const storeKey = isCloudHostname() ? STORAGE_ONLINE_ROOM_KEY : STORAGE_ROOM_KEY;
  return cleanRoomStr(localStorage.getItem(storeKey) || localStorage.getItem(STORAGE_ROOM_KEY));
}

function parseLanAddressInput(rawInput) {
  let raw = String(rawInput || "").trim();
  if (!raw) return { hostPort: "", room: "" };
  let extractedRoom = "";
  try {
    const withProto = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
    const u = new URL(withProto);
    const host = u.hostname;
    const port = u.port || "8000";
    extractedRoom = u.searchParams.get("room") || "";
    if (!host) return { hostPort: "", room: "" };
    return {
      hostPort: `${host}:${port}`,
      room: extractedRoom.trim(),
    };
  } catch {
    raw = raw.replace(/^[a-z]+:\/\//i, "").split("/")[0].trim();
    if (!raw) return { hostPort: "", room: "" };
    const hostPort = raw.includes(":") ? raw : `${raw}:8000`;
    return { hostPort, room: "" };
  }
}

const initialUrlParams = new URLSearchParams(window.location.search);
if (initialUrlParams.get("name")) {
  const passedName = initialUrlParams.get("name").trim().slice(0, 20);
  if (passedName) localStorage.setItem(STORAGE_NAME_KEY, passedName);
}

const state = {
  transport: isCloudHostname() ? "online" : "lan_ws", // "lan_ws" | "online"
  onlineApiBase: isCloudHostname() ? "" : DEFAULT_CLOUD_ORIGIN,
  lanServerHost: "", // e.g. "192.168.100.150:8000" when connected to a LAN server
  hostServerAddress: "", // Real Wi-Fi IP:port reported by the LAN server for sharing
  isServerOwnerMachine: false,
  mainHostName: "",
  lanRole: initialUrlParams.get("role") === "host" ? "host" : "",
  pendingEstablishMainServer: initialUrlParams.get("role") === "host",
  lanAutoReconnect: false,
  pendingLanJoinQuery: initialUrlParams.get("join") || "",
  ws: null,
  rtSocket: null,
  rtHeartbeatTimer: null,
  onlineSyncTimer: null,
  onlineSyncInFlight: false,
  actionOutbox: [],
  savingOutbox: false,
  outboxFlushTimer: null,
  localMutationEpoch: 0,
  pauseSyncUntil: 0,
  lastServerSeq: 0,
  supabaseUrl: "",
  supabaseAnonKey: "",
  roomCode: readInitialRoomCode(),
  onlineRoomCode: cleanRoomStr(
    initialUrlParams.get("room") ||
      localStorage.getItem(STORAGE_ONLINE_ROOM_KEY) ||
      (isCloudHostname() ? localStorage.getItem(STORAGE_ROOM_KEY) : "") ||
      "ARENA1"
  ),
  lanRoomCode: cleanRoomStr(
    initialUrlParams.get("room") || localStorage.getItem(STORAGE_ROOM_KEY) || "ARENA1"
  ),
  onlineToken:
    localStorage.getItem(STORAGE_ONLINE_TOKEN_KEY) ||
    (isCloudHostname() ? localStorage.getItem(STORAGE_TOKEN_KEY) : "") ||
    "",
  lanToken:
    sessionStorage.getItem(STORAGE_TOKEN_KEY) ||
    (!isCloudHostname() ? localStorage.getItem(STORAGE_TOKEN_KEY) : "") ||
    "",
  onlineRecoveryCode:
    localStorage.getItem(STORAGE_ONLINE_RECOVERY_KEY) ||
    (isCloudHostname() ? localStorage.getItem(STORAGE_RECOVERY_KEY) : "") ||
    "",
  lanRecoveryCode:
    localStorage.getItem(STORAGE_LAN_RECOVERY_KEY) ||
    (!isCloudHostname() ? localStorage.getItem(STORAGE_RECOVERY_KEY) : "") ||
    "",
  recoveryCode: localStorage.getItem(STORAGE_RECOVERY_KEY) || "",
  connected: false,
  token:
    sessionStorage.getItem(STORAGE_TOKEN_KEY) ||
    localStorage.getItem(STORAGE_TOKEN_KEY) ||
    "",
  myFactionId: null,
  myName: localStorage.getItem(STORAGE_NAME_KEY) || "",
  myTribe: "solaris",
  isHost: false,
  isReady: false,
  spectator: false,
  lanUrl: window.location.origin,
  catalog: null,
  lobby: null,
  game: null,
  selection: null,
  centeredOnce: false,
  victoryDismissed: false,
  drawerOpen: false,
  activeDrawerTab: "chat", // "chat" | "logs"
  scoreExpanded: window.innerWidth > 860,
  lobbyTab: "new", // "new" | "saved"
  preferredSanctum: null, // [x, y] of selected Hero Sanctum establishment
  selectedSkillId: null,
  unreadChat: 0,
  currentChatScope: "Lobby Chat",
  seenChatIds: new Set(),
  seenBattleLogIds: new Set(),
};

const canvas = document.getElementById("gameCanvas");
const renderer = new IsoRenderer(canvas);

// Top-Left HUD & Top-Right Score Section
const elTopHud = document.getElementById("topHud");
const elMyColorDot = document.getElementById("myColorDot");
const elMyTribeLabel = document.getElementById("myTribeLabel");
const elHudStars = document.getElementById("hudStars");
const elHudIncome = document.getElementById("hudIncome");
const elIncomeBarFill = document.getElementById("incomeBarFill");
const elHudModeChip = document.getElementById("hudModeChip");
const elBtnReturnLobbyTop = document.getElementById("btnReturnLobbyTop");

const elScoreSection = document.getElementById("scoreSection");
const elBtnToggleScoreExpand = document.getElementById("btnToggleScoreExpand");
const elHudMyRank = document.getElementById("hudMyRank");
const elHudScore = document.getElementById("hudScore");
const elCycleCounter = document.getElementById("cycleCounter");
const elScoreCaret = document.getElementById("scoreCaret");
const elLeaderboardList = document.getElementById("leaderboardList");
const elHudLanUrl = document.getElementById("hudLanUrl");

// Bottom Screen Section (Inspector + Command Dock)
const elBottomDock = document.getElementById("bottomDock");
const elBottomInspector = document.getElementById("bottomInspector");
const elInspectorContent = document.getElementById("inspectorContent");
const elHeroCountBadge = document.getElementById("heroCountBadge");

// Lower-Right Chat / Battle Logs Drawer
const elRightSidebar = document.getElementById("rightSidebar");
const elMobileDrawerScrim = document.getElementById("mobileDrawerScrim");
const elBtnMobileDrawer = document.getElementById("btnMobileDrawer");
const elFeedBtnLabel = document.getElementById("feedBtnLabel");
const elMobileUnreadBadge = document.getElementById("mobileUnreadBadge");
const elTabBtnChat = document.getElementById("tabBtnChat");
const elTabBtnLogs = document.getElementById("tabBtnLogs");
const elChatTabPane = document.getElementById("chatTabPane");
const elLogsTabPane = document.getElementById("logsTabPane");
const elChatMessages = document.getElementById("chatMessages");
const elChatHeaderTitle = document.getElementById("chatHeaderTitle");
const elChatForm = document.getElementById("chatForm");
const elChatInput = document.getElementById("chatInput");
const elConnStatus = document.getElementById("connStatus");
const elBattleLogMessages = document.getElementById("battleLogMessages");
const elBattleLogCount = document.getElementById("battleLogCount");
let battleEventCount = 0;

// Lobby & Continue Mode Elements
const elLobbyOverlay = document.getElementById("lobbyOverlay");
const elLobbyLanUrl = document.getElementById("lobbyLanUrl");
const elArenaModeBadge = document.getElementById("arenaModeBadge");
const elShareUrlLabel = document.getElementById("shareUrlLabel");
const elBtnNetworkOnline = document.getElementById("btnNetworkOnline");
const elBtnNetworkOffline = document.getElementById("btnNetworkOffline");
const elOnlineActivePill = document.getElementById("onlineActivePill");
const elOfflineActivePill = document.getElementById("offlineActivePill");
const elLanServerConnectBar = document.getElementById("lanServerConnectBar");
const elLanRoleIdentityBadge = document.getElementById("lanRoleIdentityBadge");
const elLanConnStatusBadge = document.getElementById("lanConnStatusBadge");
const elBtnCopyHostIp = document.getElementById("btnCopyHostIp");
const elHostServerIpLabel = document.getElementById("hostServerIpLabel");
const elBtnGetHostIp = document.getElementById("btnGetHostIp");
const elBtnEstablishMainServerBar = document.getElementById("btnEstablishMainServerBar");
const elLanConnectHint = document.getElementById("lanConnectHint");
const elLanConnectForm = document.getElementById("lanConnectForm");
const elLanServerIpInput = document.getElementById("lanServerIpInput");
const elLanServerRoomInput = document.getElementById("lanServerRoomInput");
const elBtnConnectLanServer = document.getElementById("btnConnectLanServer");
const elBtnDisconnectLanServer = document.getElementById("btnDisconnectLanServer");
const elOfflineConnectGate = document.getElementById("offlineConnectGate");
const elGateDetectedHostIpLabel = document.getElementById("gateDetectedHostIpLabel");
const elBtnEstablishMainServerGate = document.getElementById("btnEstablishMainServerGate");
const elBtnDetectHostIpGate = document.getElementById("btnDetectHostIpGate");
const elGateConnectForm = document.getElementById("gateConnectForm");
const elGateLanIpInput = document.getElementById("gateLanIpInput");
const elBtnSwitchOnlineFromGate = document.getElementById("btnSwitchOnlineFromGate");
const elLobbyConnectedBody = document.getElementById("lobbyConnectedBody");
const elRoomControlCard = document.getElementById("roomControlCard");
const elActiveLobbyNameBadge = document.getElementById("activeLobbyNameBadge");
const elActiveRoomBadge = document.getElementById("activeRoomBadge");
const elActiveLobbyLockBadge = document.getElementById("activeLobbyLockBadge");
const elHostCrownBadge = document.getElementById("hostCrownBadge");
const elLobbyPasscodeHint = document.getElementById("lobbyPasscodeHint");
const elBtnOpenCreateLobby = document.getElementById("btnOpenCreateLobby");
const elBtnOpenJoinLobby = document.getElementById("btnOpenJoinLobby");
const elCreateLobbyModal = document.getElementById("createLobbyModal");
const elCreateLobbyForm = document.getElementById("createLobbyForm");
const elCreateLobbyNameInput = document.getElementById("createLobbyNameInput");
const elCreateLobbyPassInput = document.getElementById("createLobbyPassInput");
const elJoinLobbyModal = document.getElementById("joinLobbyModal");
const elJoinLobbyModalTitle = document.getElementById("joinLobbyModalTitle");
const elJoinLobbyModalSub = document.getElementById("joinLobbyModalSub");
const elAvailableLobbiesList = document.getElementById("availableLobbiesList");
const elJoinLobbyForm = document.getElementById("joinLobbyForm");
const elJoinLobbyQueryInput = document.getElementById("joinLobbyQueryInput");
const elJoinLobbyPassInput = document.getElementById("joinLobbyPassInput");
const elBtnCopyRecoveryCode = document.getElementById("btnCopyRecoveryCode");
const elMyRecoveryCodeLabel = document.getElementById("myRecoveryCodeLabel");
const elRestoreCodeInput = document.getElementById("restoreCodeInput");
const elBtnRestoreSession = document.getElementById("btnRestoreSession");
const elBtnViewNewBattle = document.getElementById("btnViewNewBattle");
const elBtnViewSavedMatches = document.getElementById("btnViewSavedMatches");
const elSavedGamesCount = document.getElementById("savedGamesCount");
const elQuickContinueBanner = document.getElementById("quickContinueBanner");
const elQcTitle = document.getElementById("qcTitle");
const elQcSub = document.getElementById("qcSub");
const elBtnQuickResumeLatest = document.getElementById("btnQuickResumeLatest");
const elBtnQuickViewAll = document.getElementById("btnQuickViewAll");
const elSavedGamesSection = document.getElementById("savedGamesSection");
const elBtnBackToNewSetup = document.getElementById("btnBackToNewSetup");
const elSavedGamesList = document.getElementById("savedGamesList");
const elNewBattleSetupWrap = document.getElementById("newBattleSetupWrap");

const elPlayerNameInput = document.getElementById("playerNameInput");
const elTribeSelectorGrid = document.getElementById("tribeSelectorGrid");
const elBtnToggleReady = document.getElementById("btnToggleReady");
const elLobbyPlayersList = document.getElementById("lobbyPlayersList");
const elReadyGateBanner = document.getElementById("readyGateBanner");
const elPlayerCountBadge = document.getElementById("playerCountBadge");
const elRosterHeading = document.getElementById("rosterHeading");
const elPvpNoticeBox = document.getElementById("pvpNoticeBox");
const elAiCountSettingWrap = document.getElementById("aiCountSettingWrap");
const elAiDiffSettingWrap = document.getElementById("aiDiffSettingWrap");
const elOptZeroAi = document.getElementById("optZeroAi");
const elBtnStartMatch = document.getElementById("btnStartMatch");
const elHostControlHint = document.getElementById("hostControlHint");
const elModeTabs = [...document.querySelectorAll("#lobbyModeTabs .mode-tab")];

const elSelMode = document.getElementById("selMode");
const elSelMapShape = document.getElementById("selMapShape");
const elSelMapSize = document.getElementById("selMapSize");
const elSelWin = document.getElementById("selWin");
const elSelAiCount = document.getElementById("selAiCount");
const elSelAiDiff = document.getElementById("selAiDiff");

// Modals
const elHeroModal = document.getElementById("heroModal");
const elHeroModalTitle = document.getElementById("heroModalTitle");
const elHeroModalStars = document.getElementById("heroModalStars");
const elHeroSanctumNotice = document.getElementById("heroSanctumNotice");
const elHeroCardsGrid = document.getElementById("heroCardsGrid");

const elTechModal = document.getElementById("techModal");
const elTechModalStars = document.getElementById("techModalStars");
const elTechUnlockedCount = document.getElementById("techUnlockedCount");
const elSkillTreeViewport = document.getElementById("skillTreeViewport");
const elSkillTreeSvg = document.getElementById("skillTreeSvg");
const elSkillTreeNodesLayer = document.getElementById("skillTreeNodesLayer");
const elSkillDetailBar = document.getElementById("skillDetailBar");

const elVictoryModal = document.getElementById("victoryModal");
const elVictoryTitle = document.getElementById("victoryTitle");
const elVictoryReason = document.getElementById("victoryReason");
const elVictoryScoreboard = document.getElementById("victoryScoreboard");
const elBtnVictoryLobby = document.getElementById("btnVictoryLobby");

// ---------------- Score Section Expand / Collapse ----------------
function syncScoreExpandedUI() {
  elScoreSection.classList.toggle("collapsed", !state.scoreExpanded);
  elScoreCaret.textContent = state.scoreExpanded ? "▴" : "▾";
}
syncScoreExpandedUI();

elBtnToggleScoreExpand.onclick = () => {
  state.scoreExpanded = !state.scoreExpanded;
  syncScoreExpandedUI();
};

// ---------------- Lower-Right Chat / Battle Logs Drawer ----------------
function isMobileViewport() {
  return window.innerWidth <= 860;
}

function setDrawerTab(tab) {
  state.activeDrawerTab = tab;
  const isChat = tab === "chat";
  elTabBtnChat.classList.toggle("active", isChat);
  elTabBtnLogs.classList.toggle("active", !isChat);
  elChatTabPane.classList.toggle("hidden", !isChat);
  elLogsTabPane.classList.toggle("hidden", isChat);
  if (isChat && state.drawerOpen) {
    state.unreadChat = 0;
    updateUnreadBadge();
  }
}

function setDrawerOpen(open) {
  state.drawerOpen = open;
  elRightSidebar.classList.toggle("hidden-drawer", !open);
  elMobileDrawerScrim.classList.toggle("hidden", !open || !isMobileViewport());
  elFeedBtnLabel.textContent = open
    ? "Hide"
    : state.game
    ? "Chat / Logs"
    : "Lobby Chat";

  if (open && state.activeDrawerTab === "chat") {
    state.unreadChat = 0;
    updateUnreadBadge();
  }
}

function updateUnreadBadge() {
  if (state.unreadChat > 0 && (!state.drawerOpen || state.activeDrawerTab !== "chat")) {
    elMobileUnreadBadge.textContent =
      state.unreadChat > 9 ? "9+" : String(state.unreadChat);
    elMobileUnreadBadge.classList.remove("hidden");
  } else {
    elMobileUnreadBadge.classList.add("hidden");
  }
}

elBtnMobileDrawer.onclick = () => setDrawerOpen(!state.drawerOpen);
document.getElementById("btnCloseDrawer").onclick = () => setDrawerOpen(false);
elMobileDrawerScrim.onclick = () => setDrawerOpen(false);
elTabBtnChat.onclick = () => setDrawerTab("chat");
elTabBtnLogs.onclick = () => setDrawerTab("logs");

window.addEventListener("resize", () => {
  if (!isMobileViewport()) {
    elMobileDrawerScrim.classList.add("hidden");
  }
  updateUnreadBadge();
  if (state.game) {
    updateTopHudAndDock();
    renderLeaderboard();
    if (elTechModal && !elTechModal.classList.contains("hidden")) {
      renderTechModal();
    }
  } else if (state.lobby) {
    renderLobbyState();
  }
});

// Start drawer closed so Lobby & Game Canvas are 100% unobstructed; Lower-Right button opens anytime
setDrawerOpen(false);

// ---------------- Lobby View Switcher (New Battle vs Saved Matches) ----------------
function setLobbyTab(tab) {
  state.lobbyTab = tab;
  const isSaved = tab === "saved";
  elBtnViewNewBattle.classList.toggle("active", !isSaved);
  elBtnViewSavedMatches.classList.toggle("active", isSaved);
  elNewBattleSetupWrap.classList.toggle("hidden", isSaved);
  elSavedGamesSection.classList.toggle("hidden", !isSaved);
  if (state.lobby) {
    renderQuickContinueBanner(state.lobby.saved_games || []);
  }
}

elBtnViewNewBattle.onclick = () => setLobbyTab("new");
elBtnViewSavedMatches.onclick = () => setLobbyTab("saved");
elBtnBackToNewSetup.onclick = () => setLobbyTab("new");
elBtnQuickViewAll.onclick = () => setLobbyTab("saved");

// ---------------- Toast Helper ----------------
function showToast(text, level = "info") {
  const container = document.getElementById("toastContainer");
  const div = document.createElement("div");
  div.className = `toast ${level}`;
  div.textContent = text;
  container.appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

// ---------------- Dual Transport: Local LAN WebSocket & Cloud Vercel + Supabase Realtime ----------------
function onlineEndpoint(path) {
  return `${state.onlineApiBase || ""}${path}`;
}

function stopOnlineTimersAndSocket() {
  if (state.onlineSyncTimer) {
    clearInterval(state.onlineSyncTimer);
    state.onlineSyncTimer = null;
  }
  if (state.outboxFlushTimer) {
    clearTimeout(state.outboxFlushTimer);
    state.outboxFlushTimer = null;
  }
  if (state.rtSocket) {
    try {
      state.rtSocket.onclose = null;
      state.rtSocket.close();
    } catch {}
    state.rtSocket = null;
  }
  if (state.rtHeartbeatTimer) {
    clearInterval(state.rtHeartbeatTimer);
    state.rtHeartbeatTimer = null;
  }
}

function closeLanSocket() {
  state.lanAutoReconnect = false;
  if (state.ws) {
    try {
      state.ws.onclose = null;
      state.ws.onerror = null;
      state.ws.close();
    } catch {}
    state.ws = null;
  }
}

function syncRoomUrlBar(roomCode) {
  try {
    const urlObj = new URL(window.location.href);
    if (roomCode && roomCode !== "ARENA1") {
      if (urlObj.searchParams.get("room") !== roomCode) {
        urlObj.searchParams.set("room", roomCode);
        window.history.replaceState({}, "", urlObj.toString());
      }
    } else if (urlObj.searchParams.has("room")) {
      urlObj.searchParams.delete("room");
      window.history.replaceState({}, "", urlObj.toString());
    }
  } catch {}
}

function syncTransportBadges() {
  const isOnline = state.transport === "online";
  const lanReady = !isOnline && Boolean(state.lanServerHost) && state.connected;
  const showLanGate = !isOnline && !state.lanServerHost;

  if (elBtnNetworkOnline) {
    elBtnNetworkOnline.classList.toggle("active", isOnline);
    elBtnNetworkOnline.classList.toggle("online-active", isOnline);
  }
  if (elBtnNetworkOffline) {
    elBtnNetworkOffline.classList.toggle("active", !isOnline);
    elBtnNetworkOffline.classList.toggle("offline-active", !isOnline);
  }
  if (elOnlineActivePill) {
    elOnlineActivePill.textContent = isOnline ? "ACTIVE" : "ANYTIME";
  }
  if (elOfflineActivePill) {
    elOfflineActivePill.textContent = !isOnline
      ? lanReady
        ? "CONNECTED"
        : "ENTER IP"
      : "SAME IP";
  }

  if (elLanServerConnectBar) {
    elLanServerConnectBar.classList.toggle("hidden", isOnline);
  }
  if (elOfflineConnectGate) {
    elOfflineConnectGate.classList.toggle("hidden", !showLanGate);
  }
  if (elLobbyConnectedBody) {
    elLobbyConnectedBody.classList.toggle("hidden", showLanGate);
  }

  const displayHostIp = state.hostServerAddress || state.lanServerHost || "";
  const isMainHost = !isOnline && lanReady && state.isHost;

  if (elLanRoleIdentityBadge) {
    if (isMainHost) {
      elLanRoleIdentityBadge.textContent = "👑 YOU ARE THE HOST • MAIN SERVER";
      elLanRoleIdentityBadge.className = "lan-role-pill host-main";
    } else if (lanReady) {
      elLanRoleIdentityBadge.textContent = "🔌 CONNECTOR • JOINED MAIN SERVER";
      elLanRoleIdentityBadge.className = "lan-role-pill connector";
    } else {
      elLanRoleIdentityBadge.textContent = "⚪ Choose Host or Connector";
      elLanRoleIdentityBadge.className = "lan-role-pill neutral";
    }
  }

  if (elLanConnStatusBadge) {
    if (isMainHost) {
      elLanConnStatusBadge.textContent = `🟢 Main Server Live (${displayHostIp || state.lanServerHost})`;
      elLanConnStatusBadge.className = "lan-conn-pill connected";
    } else if (lanReady) {
      elLanConnStatusBadge.textContent = `🟢 Connected to ${state.lanServerHost}`;
      elLanConnStatusBadge.className = "lan-conn-pill connected";
    } else if (!isOnline && state.lanServerHost) {
      elLanConnStatusBadge.textContent = `⏳ Connecting: ${state.lanServerHost}...`;
      elLanConnStatusBadge.className = "lan-conn-pill disconnected";
    } else {
      elLanConnStatusBadge.textContent = "🟠 Not Connected";
      elLanConnStatusBadge.className = "lan-conn-pill disconnected";
    }
  }

  if (elBtnCopyHostIp) {
    const showIpPill = !isOnline && Boolean(displayHostIp);
    elBtnCopyHostIp.classList.toggle("hidden", !showIpPill);
    if (elHostServerIpLabel && displayHostIp) {
      elHostServerIpLabel.textContent = displayHostIp;
    }
  }
  if (elGateDetectedHostIpLabel) {
    elGateDetectedHostIpLabel.textContent =
      displayHostIp || "Click 'Get Host IP' or 'Establish as Main Server'";
  }
  if (elBtnEstablishMainServerBar) {
    elBtnEstablishMainServerBar.classList.toggle("hidden", isOnline || isMainHost);
  }

  if (elLanConnectHint) {
    if (isMainHost && displayHostIp) {
      elLanConnectHint.innerHTML = `👑 <strong>You are established as the Main Server Host!</strong> Share Host IP <strong style="color:#fde047">${escapeHtml(
        displayHostIp
      )}</strong> with players on the same Wi-Fi so they can connect to your lobby.`;
    } else if (lanReady) {
      const hostInfo = state.mainHostName
        ? ` • Main Server Host: <strong style="color:#fde047">👑 ${escapeHtml(state.mainHostName)}</strong>`
        : "";
      elLanConnectHint.innerHTML = `Connected to Main Server <strong style="color:#6ee7b7">${escapeHtml(
        displayHostIp || state.lanServerHost
      )}</strong>${hostInfo}.`;
    } else {
      elLanConnectHint.textContent =
        "Click '👑 Establish as Main Server' if you are hosting, or enter the Host's IP address (e.g. 192.168.100.150:8000) to connect.";
    }
  }
  if (elBtnDisconnectLanServer) {
    elBtnDisconnectLanServer.classList.toggle("hidden", isOnline || !state.lanServerHost);
  }
  if (elBtnConnectLanServer) {
    elBtnConnectLanServer.textContent = state.lanServerHost ? "🔌 Switch Host IP" : "🔌 Connect to Host";
  }

  if (elArenaModeBadge) {
    elArenaModeBadge.textContent = isOnline
      ? "ONLINE CLOUD"
      : isMainHost
      ? "👑 MAIN SERVER HOST"
      : "OFFLINE LAN";
  }
  if (elShareUrlLabel) {
    elShareUrlLabel.textContent = isOnline
      ? "🌐 SHARE ONLINE LOBBY LINK"
      : isMainHost
      ? "👑 YOUR MAIN SERVER HOST IP"
      : "🖥️ MAIN SERVER HOST IP";
  }
  if (elLobbyLanUrl) {
    if (isOnline) {
      elLobbyLanUrl.textContent = state.lanUrl || `${DEFAULT_CLOUD_ORIGIN}/?room=${state.roomCode}`;
    } else {
      elLobbyLanUrl.textContent = displayHostIp || "Click 'Get Host IP' below";
    }
  }
  if (elHudLanUrl) {
    elHudLanUrl.textContent = isOnline
      ? state.lanUrl || DEFAULT_CLOUD_ORIGIN
      : displayHostIp || state.lanUrl;
  }

  if (elActiveLobbyNameBadge) {
    elActiveLobbyNameBadge.textContent =
      (state.lobby && state.lobby.lobby_name) ||
      (state.roomCode === "ARENA1" ? "Public Arena" : `Lobby ${state.roomCode}`);
  }
  if (elActiveRoomBadge) {
    elActiveRoomBadge.textContent = state.roomCode;
  }
  if (elActiveLobbyLockBadge) {
    const hasPass = Boolean(state.lobby && state.lobby.has_passcode);
    elActiveLobbyLockBadge.textContent = hasPass ? "🔒 Passcode" : "🌐 Open";
    elActiveLobbyLockBadge.className = `lock-mini-badge ${hasPass ? "locked" : "open"}`;
  }
  if (elHostCrownBadge) {
    elHostCrownBadge.classList.toggle("hidden", !state.isHost);
    elHostCrownBadge.textContent = isOnline ? "👑 Host" : "👑 Main Server Host";
  }
  if (elLobbyPasscodeHint) {
    if (state.isHost && state.lobby && state.lobby.passcode) {
      elLobbyPasscodeHint.innerHTML = `👑 <strong>${
        isOnline ? "You are Host" : "You are Main Server Host"
      }</strong> • Passcode: <strong style="color:#fde68a">${escapeHtml(
        state.lobby.passcode
      )}</strong>`;
    } else if (state.isHost) {
      elLobbyPasscodeHint.innerHTML = isOnline
        ? "👑 <strong>You are the Host</strong> of this Online Lobby — invite players or click + Create Lobby anytime"
        : `👑 <strong>You are the Main Server Host</strong>${
            displayHostIp ? ` • Host IP: <strong style="color:#6ee7b7">${escapeHtml(displayHostIp)}</strong>` : ""
          }`;
    } else {
      elLobbyPasscodeHint.textContent =
        "Create your own Lobby to become Host, or browse/join existing Lobbies";
    }
  }
  if (elMyRecoveryCodeLabel) {
    elMyRecoveryCodeLabel.textContent = state.recoveryCode || "PR-••••••";
  }
}

async function switchToOnlineLobby() {
  closeLanSocket();
  stopOnlineTimersAndSocket();

  state.transport = "online";
  state.game = null;
  state.lobby = null;
  state.selection = null;
  state.actionOutbox = [];
  state.lastServerSeq = 0;
  state.connected = false;
  state.token = state.onlineToken;
  state.roomCode = state.onlineRoomCode || "ARENA1";
  state.recoveryCode = state.onlineRecoveryCode || "";

  elLobbyOverlay.classList.remove("hidden");
  elTopHud.classList.add("hidden");
  elScoreSection.classList.add("hidden");
  elBottomDock.classList.add("hidden");
  syncTransportBadges();

  // Resolve Online Cloud API endpoint (same-origin on cloud, or global polyrealms.just-developer.online from local!)
  const candidates = isCloudHostname() ? [""] : [DEFAULT_CLOUD_ORIGIN, ""];
  let resolved = false;
  for (const base of candidates) {
    try {
      const ctrl = new AbortController();
      const tId = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(
        `${base}/api/config?room=${encodeURIComponent(state.roomCode)}`,
        { cache: "no-store", signal: ctrl.signal }
      );
      clearTimeout(tId);
      if (res.ok) {
        const cfg = await res.json();
        state.onlineApiBase = base;
        state.supabaseUrl = cfg.supabase_url || "";
        state.supabaseAnonKey = cfg.supabase_anon_key || "";
        if (cfg.share_url) {
          state.lanUrl = cfg.share_url;
        } else {
          state.lanUrl = `${DEFAULT_CLOUD_ORIGIN}/?room=${state.roomCode}`;
        }
        resolved = true;
        break;
      }
    } catch {}
  }

  if (!resolved) {
    state.onlineApiBase = isCloudHostname() ? "" : DEFAULT_CLOUD_ORIGIN;
    state.lanUrl = `${DEFAULT_CLOUD_ORIGIN}/?room=${state.roomCode}`;
  }

  syncTransportBadges();
  await connectOnline();
}

async function detectWebRtcLocalIp() {
  if (typeof RTCPeerConnection === "undefined") return "";
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ip) => {
      if (settled) return;
      settled = true;
      resolve(ip || "");
    };
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel("ip");
      pc.onicecandidate = (ev) => {
        const cand = ev?.candidate?.candidate || "";
        const m = cand.match(/\b((?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\.[0-9]{1,3}\.[0-9]{1,3})\b/);
        if (m && m[1]) {
          try {
            pc.close();
          } catch {}
          finish(m[1]);
        }
      };
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .catch(() => finish(""));
      setTimeout(() => {
        try {
          pc.close();
        } catch {}
        finish("");
      }, 1200);
    } catch {
      finish("");
    }
  });
}

async function detectHostIpNow(opts = {}) {
  const probeUrls = [];
  if (window.location.protocol === "http:" && !isCloudHostname()) {
    probeUrls.push(`${window.location.origin}/api/info`);
  }
  if (state.lanServerHost) {
    probeUrls.push(`http://${state.lanServerHost}/api/info`);
  }
  probeUrls.push("http://127.0.0.1:8000/api/info");
  probeUrls.push("http://localhost:8000/api/info");

  const uniqueUrls = [...new Set(probeUrls)];
  for (const url of uniqueUrls) {
    try {
      const ctrl = new AbortController();
      const tId = setTimeout(() => ctrl.abort(), 2200);
      const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
      clearTimeout(tId);
      if (res.ok) {
        const info = await res.json();
        if (info && info.server_address) {
          state.hostServerAddress = info.server_address;
          if (typeof info.is_local_host_machine === "boolean") {
            state.isServerOwnerMachine = info.is_local_host_machine;
          }
          if (info.main_host_name) {
            state.mainHostName = info.main_host_name;
          }
          syncTransportBadges();
          if (!opts.silent) {
            navigator.clipboard?.writeText(info.server_address);
            showToast(`✓ Host IP Detected & Copied: ${info.server_address}`);
          }
          return info;
        }
      }
    } catch {}
  }

  // Fallback: attempt WebRTC local IP discovery if local server isn't probed yet
  const rtcIp = await detectWebRtcLocalIp();
  if (rtcIp) {
    state.hostServerAddress = `${rtcIp}:8000`;
    syncTransportBadges();
    if (!opts.silent) {
      navigator.clipboard?.writeText(state.hostServerAddress);
      showToast(`✓ Detected Device LAN IP: ${state.hostServerAddress}`);
    }
    return { lan_ip: rtcIp, port: 8000, server_address: state.hostServerAddress };
  }

  if (!opts.silent) {
    showToast(
      "Could not detect a running local Main Server on port 8000 — start 'python run.py --port 8000' on your Host PC/Mac!",
      "warn"
    );
  }
  return null;
}

async function establishAsMainServerHost() {
  state.lanRole = "host";
  state.pendingEstablishMainServer = true;

  // If already connected over LAN WebSocket, promote immediately!
  if (state.transport === "lan_ws" && state.ws && state.ws.readyState === WebSocket.OPEN) {
    await detectHostIpNow({ silent: true });
    sendWS({ type: "establish_main_server" });
    syncTransportBadges();
    return;
  }

  const info = await detectHostIpNow({ silent: true });
  const typedRaw = (elLanServerIpInput?.value || elGateLanIpInput?.value || "").trim();
  const parsedTyped = parseLanAddressInput(typedRaw);
  const targetHost =
    info?.server_address ||
    parsedTyped.hostPort ||
    (window.location.protocol === "http:" && !isCloudHostname() ? window.location.host : "");

  if (!targetHost) {
    showToast(
      "Start 'python run.py --port 8000' on your Host machine first (or type your Host IP) to establish as Main Server!",
      "warn"
    );
    return;
  }

  if (window.location.protocol === "https:") {
    const dest = new URL(`http://${targetHost}/`);
    dest.searchParams.set("network", "lan");
    dest.searchParams.set("role", "host");
    dest.searchParams.set("autoconnect", "1");
    dest.searchParams.set("server", targetHost);
    if (state.myName) dest.searchParams.set("name", state.myName);
    showToast(`👑 Establishing Main Server at ${targetHost}...`);
    window.location.href = dest.toString();
    return;
  }

  await connectToManualLanServer(targetHost, "", { silentToast: true, asHost: true });
}

async function switchToOfflineLanLobby(explicitHostPort = "") {
  stopOnlineTimersAndSocket();
  closeLanSocket();

  state.transport = "lan_ws";
  state.game = null;
  state.lobby = null;
  state.selection = null;
  state.actionOutbox = [];
  state.lastServerSeq = 0;
  state.connected = false;
  state.isHost = false;
  state.token = state.lanToken;
  state.roomCode = state.lanRoomCode || "ARENA1";
  state.recoveryCode = state.lanRecoveryCode || "";

  elLobbyOverlay.classList.remove("hidden");
  elTopHud.classList.add("hidden");
  elScoreSection.classList.add("hidden");
  elBottomDock.classList.add("hidden");
  syncTransportBadges();

  // Probe local /api/info so Host IP is immediately ready (and auto-establish if sitting on the Main Server machine!)
  const info = await detectHostIpNow({ silent: true });
  let targetHost = explicitHostPort;
  let autoAsHost = state.lanRole === "host";

  if (!targetHost && window.location.protocol === "http:" && !isCloudHostname()) {
    if (isLocalHostMachine() || info?.is_local_host_machine) {
      targetHost = window.location.host;
      autoAsHost = true;
    }
  }

  if (targetHost) {
    await connectToManualLanServer(targetHost, state.pendingLanJoinQuery, {
      silentToast: true,
      asHost: autoAsHost,
    });
    return;
  }

  // Connector mode: require entering the Host's Server IP address (or clicking Establish as Main Server)!
  state.lanServerHost = "";
  syncTransportBadges();
}

async function connectToManualLanServer(rawIp, rawJoinQuery = "", opts = {}) {
  const parsed = parseLanAddressInput(rawIp);
  const hostPort = parsed.hostPort;
  const joinQuery = String(rawJoinQuery || parsed.room || "").trim();
  const asHost = Boolean(opts.asHost || state.lanRole === "host");

  if (!hostPort) {
    showToast("Enter the Host's Server IP Address (e.g. 192.168.100.150:8000).", "warn");
    (elGateLanIpInput || elLanServerIpInput)?.focus();
    return;
  }

  // Save Commander name if edited before connecting
  const cleanName = (elPlayerNameInput?.value || state.myName || "").trim().slice(0, 20);
  if (cleanName) {
    state.myName = cleanName;
    localStorage.setItem(STORAGE_NAME_KEY, cleanName);
  }

  // Browser Mixed-Content Rule: HTTPS pages cannot open ws:// LAN sockets directly -> navigate cleanly to HTTP LAN server!
  if (window.location.protocol === "https:") {
    const dest = new URL(`http://${hostPort}/`);
    dest.searchParams.set("network", "lan");
    if (asHost) dest.searchParams.set("role", "host");
    dest.searchParams.set("autoconnect", "1");
    dest.searchParams.set("server", hostPort);
    if (state.myName) dest.searchParams.set("name", state.myName);
    if (joinQuery) dest.searchParams.set("join", joinQuery);
    showToast(`Connecting to Main Server ${hostPort}...`);
    window.location.href = dest.toString();
    return;
  }

  // Verify LAN server is reachable on the same Wi-Fi network before opening WebSocket
  try {
    const ctrl = new AbortController();
    const tId = setTimeout(() => ctrl.abort(), 3500);
    const infoRes = await fetch(`http://${hostPort}/api/info`, {
      cache: "no-store",
      signal: ctrl.signal,
    });
    clearTimeout(tId);
    if (!infoRes.ok) throw new Error("Unreachable");
    const info = await infoRes.json();
    state.hostServerAddress = info.server_address || hostPort;
    state.isServerOwnerMachine = Boolean(info.is_local_host_machine);
    if (info.main_host_name) state.mainHostName = info.main_host_name;
  } catch {
    state.connected = false;
    state.lanServerHost = "";
    syncTransportBadges();
    showToast(
      `Cannot reach Main Server at ${hostPort}. Ensure both devices are on the same Wi-Fi network and the Host IP is correct!`,
      "error"
    );
    return;
  }

  sessionStorage.setItem(STORAGE_LAN_VERIFIED_HOST_KEY, hostPort);
  state.lanServerHost = hostPort;
  if (asHost) {
    state.lanRole = "host";
    state.pendingEstablishMainServer = true;
  } else {
    state.lanRole = "connector";
  }
  if (elLanServerIpInput) {
    elLanServerIpInput.value = state.hostServerAddress || hostPort;
  }
  if (elGateLanIpInput) {
    elGateLanIpInput.value = state.hostServerAddress || hostPort;
  }
  if (joinQuery) {
    state.pendingLanJoinQuery = joinQuery;
  }
  syncTransportBadges();
  connectWS();
  if (!opts.silentToast) {
    showToast(
      asHost
        ? `👑 Established Main Server! Host IP: ${state.hostServerAddress || hostPort}`
        : `✓ Connected to Main Server ${hostPort}!`
    );
  }
}

function disconnectFromLanServer() {
  closeLanSocket();
  sessionStorage.removeItem(STORAGE_LAN_VERIFIED_HOST_KEY);
  state.lanServerHost = "";
  state.connected = false;
  state.lobby = null;
  state.game = null;
  elConnStatus.textContent = "Disconnected";
  elConnStatus.className = "conn-pill offline";
  syncTransportBadges();
  showToast("Disconnected from LAN server — enter a Server IP to connect.");
}

async function bootConnection() {
  const qParams = new URLSearchParams(window.location.search);
  const netParam = (qParams.get("network") || "").toLowerCase();
  const autoParam = qParams.get("autoconnect") === "1";
  const serverParam = qParams.get("server") || "";
  const verifiedHost = sessionStorage.getItem(STORAGE_LAN_VERIFIED_HOST_KEY) || "";

  syncTransportBadges();

  if (netParam === "online") {
    await switchToOnlineLobby();
    return;
  }

  if (netParam === "lan") {
    const initialTarget =
      (autoParam && (serverParam || window.location.host)) || verifiedHost || "";
    await switchToOfflineLanLobby(initialTarget);
    return;
  }

  if (isCloudHostname()) {
    await switchToOnlineLobby();
    return;
  }

  // Local server page: check /api/config first
  try {
    const res = await fetch(
      `/api/config?room=${encodeURIComponent(state.roomCode)}`,
      { cache: "no-store" }
    );
    if (res.ok) {
      const cfg = await res.json();
      if (cfg.transport === "online") {
        state.onlineApiBase = "";
        state.supabaseUrl = cfg.supabase_url || "";
        state.supabaseAnonKey = cfg.supabase_anon_key || "";
        await switchToOnlineLobby();
        return;
      }
    }
  } catch {}

  // Offline LAN mode on local network:
  // - Host on localhost auto-connects immediately
  // - Connector on another device enters Server IP manually (unless already verified in this tab)
  await switchToOfflineLanLobby(verifiedHost);
}

function connectWS() {
  closeLanSocket();
  if (!state.lanServerHost) {
    syncTransportBadges();
    return;
  }
  state.lanAutoReconnect = true;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams();
  if (state.token) params.set("token", state.token);
  if (state.myName) params.set("name", state.myName);
  if (state.roomCode) params.set("room", state.roomCode);
  if (state.lanRole === "host") params.set("role", "host");

  const ws = new WebSocket(`${proto}//${state.lanServerHost}/ws?${params.toString()}`);
  state.ws = ws;

  ws.onopen = () => {
    state.connected = true;
    elConnStatus.textContent = "LAN Live";
    elConnStatus.className = "conn-pill online";
    syncTransportBadges();
  };

  ws.onclose = () => {
    if (state.ws !== ws) return;
    state.connected = false;
    elConnStatus.textContent = "Reconnecting...";
    elConnStatus.className = "conn-pill offline";
    syncTransportBadges();
    if (state.transport === "lan_ws" && state.lanAutoReconnect && state.lanServerHost) {
      setTimeout(connectWS, 1800);
    }
  };

  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    handleServerMessage(msg);
  };
}

async function connectOnline() {
  state.onlineRoomCode = state.roomCode;
  localStorage.setItem(STORAGE_ONLINE_ROOM_KEY, state.roomCode);
  if (isCloudHostname()) {
    localStorage.setItem(STORAGE_ROOM_KEY, state.roomCode);
  }
  syncRoomUrlBar(state.roomCode);
  syncTransportBadges();

  try {
    const res = await fetch(onlineEndpoint("/api/online/connect"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        room_code: state.roomCode,
        token: state.token,
        name: state.myName,
      }),
    });
    const data = await res.json();
    state.connected = true;
    elConnStatus.textContent = "Cloud Live";
    elConnStatus.className = "conn-pill online";
    (data.events || []).forEach(handleServerMessage);
  } catch {
    state.connected = false;
    elConnStatus.textContent = "Reconnecting...";
    elConnStatus.className = "conn-pill offline";
  }

  startOnlineSyncLoop();
  connectSupabaseRealtimeWS();
}

function startOnlineSyncLoop() {
  if (state.onlineSyncTimer) clearInterval(state.onlineSyncTimer);
  state.onlineSyncTimer = setInterval(() => {
    if (!document.hidden) {
      syncOnlineNow();
    }
  }, 3800);
}

let rtSyncDebounce = null;
function scheduleImmediateOnlineSync() {
  if (rtSyncDebounce) return;
  rtSyncDebounce = setTimeout(() => {
    rtSyncDebounce = null;
    syncOnlineNow();
  }, 85);
}

function isAnyMenuModalOpen() {
  return Boolean(
    state.drawerOpen ||
      (elTechModal && !elTechModal.classList.contains("hidden")) ||
      (elHeroModal && !elHeroModal.classList.contains("hidden")) ||
      (elVictoryModal && !elVictoryModal.classList.contains("hidden")) ||
      (elCreateLobbyModal && !elCreateLobbyModal.classList.contains("hidden")) ||
      (elJoinLobbyModal && !elJoinLobbyModal.classList.contains("hidden"))
  );
}

function buildCurrentLocalLobbyProfile() {
  const cleanName = (elPlayerNameInput?.value || state.myName || "").trim().slice(0, 20);
  const out = {
    name: cleanName || state.myName || "Commander",
    tribe_id: state.myTribe || "solaris",
  };
  if (state.isHost && state.lobby?.settings) {
    out.settings = { ...state.lobby.settings };
  }
  return out;
}

async function syncOnlineNow() {
  // STRICT BATTLE-ONLY SYNC: Never auto-sync in the Lobby, and never sync while a menu/modal is open!
  if (
    state.transport !== "online" ||
    !state.token ||
    !state.game ||
    isAnyMenuModalOpen() ||
    state.onlineSyncInFlight ||
    state.savingOutbox ||
    state.actionOutbox.length > 0 ||
    performance.now() < state.pauseSyncUntil
  ) {
    return;
  }
  const syncEpoch = state.localMutationEpoch;
  state.onlineSyncInFlight = true;
  try {
    const res = await fetch(onlineEndpoint("/api/online/sync"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: state.token,
        room_code: state.roomCode,
        known_seq: state.lastServerSeq,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      // Discard stale sync if user performed any local offline-first move or opened a menu while in flight!
      if (
        syncEpoch !== state.localMutationEpoch ||
        !state.game ||
        state.savingOutbox ||
        state.actionOutbox.length > 0
      ) {
        return;
      }
      if (!state.connected) {
        state.connected = true;
        elConnStatus.textContent = "Cloud Live";
        elConnStatus.className = "conn-pill online";
      }
      (data.events || []).forEach((ev) => handleServerMessage(ev));
    }
  } catch {
    state.connected = false;
    elConnStatus.textContent = "Offline (Queued)";
    elConnStatus.className = "conn-pill offline";
  } finally {
    state.onlineSyncInFlight = false;
  }
}

async function refreshLobbyNow() {
  const localProfile = buildCurrentLocalLobbyProfile();
  if (state.transport === "online") {
    if (!state.token || state.onlineSyncInFlight) return;
    state.onlineSyncInFlight = true;
    try {
      const res = await fetch(onlineEndpoint("/api/online/sync"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: state.token,
          room_code: state.roomCode,
          force_lobby: true,
          local_profile: localProfile,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        state.connected = true;
        elConnStatus.textContent = "Cloud Live";
        elConnStatus.className = "conn-pill online";
        (data.events || []).forEach((ev) => handleServerMessage(ev));
        showToast("✓ Lobby & saved sessions refreshed!");
      }
    } catch {
      showToast("Could not refresh Lobby right now.", "warn");
    } finally {
      state.onlineSyncInFlight = false;
    }
    return;
  }

  sendWS({ type: "refresh_lobby", ...localProfile });
}

["btnRefreshLobby", "btnRefreshSavedGames", "btnRefreshRoster", "btnRefreshBrowseLobbies"].forEach(
  (id) => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.onclick = () => refreshLobbyNow();
    }
  }
);

function connectSupabaseRealtimeWS() {
  if (state.rtSocket) {
    try {
      state.rtSocket.onclose = null;
      state.rtSocket.close();
    } catch {}
    state.rtSocket = null;
  }
  if (state.rtHeartbeatTimer) {
    clearInterval(state.rtHeartbeatTimer);
    state.rtHeartbeatTimer = null;
  }
  if (!state.supabaseUrl || !state.supabaseAnonKey) return;

  let wsBase;
  try {
    const u = new URL(state.supabaseUrl);
    const proto = u.protocol === "http:" ? "ws:" : "wss:";
    wsBase = `${proto}//${u.host}/realtime/v1/websocket?apikey=${encodeURIComponent(
      state.supabaseAnonKey
    )}&vsn=1.0.0`;
  } catch {
    return;
  }

  const topic = `realtime:polyrealms_${state.roomCode}`;
  const rt = new WebSocket(wsBase);
  state.rtSocket = rt;

  rt.onopen = () => {
    rt.send(
      JSON.stringify({
        topic,
        event: "phx_join",
        payload: { config: { broadcast: { self: false } } },
        ref: "1",
      })
    );
    state.rtHeartbeatTimer = setInterval(() => {
      if (rt.readyState === WebSocket.OPEN) {
        rt.send(
          JSON.stringify({
            topic: "phoenix",
            event: "heartbeat",
            payload: {},
            ref: String(Date.now()),
          })
        );
      }
    }, 25000);
  };

  rt.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg && msg.event === "broadcast") {
        // Only auto-sync on Realtime broadcast when inside an active battle!
        if (!state.game || isAnyMenuModalOpen()) return;
        const inner = msg.payload?.payload || msg.payload || {};
        if (inner.sender_token && inner.sender_token === state.token) {
          return;
        }
        scheduleImmediateOnlineSync();
      }
    } catch {}
  };

  rt.onclose = () => {
    if (state.transport === "online") {
      setTimeout(connectSupabaseRealtimeWS, 3500);
    }
  };
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.transport === "online" && state.game) {
    if (state.actionOutbox.length > 0) {
      flushActionOutbox();
    } else if (!isAnyMenuModalOpen()) {
      syncOnlineNow();
    }
  }
});

// ---------------- Offline-First Optimistic Client Engine & Background Batch Saver ----------------
function revealAroundClient(gx, gy, radius = 1) {
  const g = state.game;
  if (!g || !g.tiles) return;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = gx + dx;
      const ny = gy + dy;
      if (nx >= 0 && ny >= 0 && nx < g.size && ny < g.size) {
        const cell = g.tiles[ny]?.[nx];
        if (cell && cell.t !== "void") {
          cell.v = true;
        }
      }
    }
  }
}

function recomputeClientRoadBorders(fid) {
  const g = state.game;
  if (!g || !g.tiles || !g.cities) return;
  const myCities = g.cities
    .filter((c) => c.owner === fid)
    .sort((a, b) => a.x - b.x || a.y - b.y);
  if (myCities.length < 2) return;

  const keyOf = (x, y) => `${x},${y}`;
  const parseKey = (k) => k.split(",").map(Number);
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < g.size && y < g.size;
  const neighbors8 = (x, y) => {
    const out = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (inBounds(nx, ny)) out.push([nx, ny]);
      }
    }
    return out;
  };

  const citySet = new Set(myCities.map((c) => keyOf(c.x, c.y)));
  const baseCityTiles = new Set();
  myCities.forEach((c) => {
    baseCityTiles.add(keyOf(c.x, c.y));
    neighbors8(c.x, c.y).forEach(([nx, ny]) => baseCityTiles.add(keyOf(nx, ny)));
  });

  const validNodes = new Set();
  for (let y = 0; y < g.size; y++) {
    for (let x = 0; x < g.size; x++) {
      const t = g.tiles[y]?.[x];
      if (!t || t.t === "void" || t.t === "chasm") continue;
      if (t.o && t.o !== fid) continue;
      const k = keyOf(x, y);
      const isOwnCity = citySet.has(k);
      const isRoad = Boolean(t.rd || t.t === "road");
      const isOwnPort = t.b === "port" && t.o === fid;
      if (isOwnCity || isRoad || isOwnPort) {
        validNodes.add(k);
      }
    }
  }

  const peeledNodes = new Set();
  const seenComp = new Set();
  for (const startKey of validNodes) {
    if (seenComp.has(startKey)) continue;
    const comp = new Set([startKey]);
    const q = [startKey];
    seenComp.add(startKey);
    while (q.length) {
      const curKey = q.shift();
      const [cx, cy] = parseKey(curKey);
      for (const [nx, ny] of neighbors8(cx, cy)) {
        const nk = keyOf(nx, ny);
        if (validNodes.has(nk) && !seenComp.has(nk)) {
          seenComp.add(nk);
          comp.add(nk);
          q.push(nk);
        }
      }
    }
    let cityCount = 0;
    for (const k of comp) {
      if (citySet.has(k)) cityCount += 1;
    }
    if (cityCount < 2) continue;

    const adj = new Map();
    for (const k of comp) {
      const [kx, ky] = parseKey(k);
      const nbs = new Set();
      for (const [nx, ny] of neighbors8(kx, ky)) {
        const nk = keyOf(nx, ny);
        if (comp.has(nk)) nbs.add(nk);
      }
      adj.set(k, nbs);
    }

    const leafQ = [];
    for (const [k, nbs] of adj.entries()) {
      if (!citySet.has(k) && nbs.size <= 1) leafQ.push(k);
    }
    const removed = new Set();
    while (leafQ.length) {
      const leaf = leafQ.shift();
      if (removed.has(leaf) || citySet.has(leaf)) continue;
      const nbs = adj.get(leaf);
      if (!nbs || nbs.size > 1) continue;
      removed.add(leaf);
      for (const nb of Array.from(nbs)) {
        adj.get(nb)?.delete(leaf);
        if (!citySet.has(nb) && !removed.has(nb) && (adj.get(nb)?.size || 0) <= 1) {
          leafQ.push(nb);
        }
      }
      nbs.clear();
    }
    for (const k of comp) {
      if (!removed.has(k)) peeledNodes.add(k);
    }
  }

  const activeCities = myCities.map((c) => keyOf(c.x, c.y)).filter((k) => peeledNodes.has(k));
  if (activeCities.length < 2) return;

  const distSteps = new Map();
  const parents = new Map();
  for (const srcKey of activeCities) {
    const best = new Map([[srcKey, [0, 0]]]);
    const par = new Map();
    const queue = [srcKey];
    while (queue.length) {
      queue.sort((ka, kb) => {
        const ca = best.get(ka);
        const cb = best.get(kb);
        return ca[0] - cb[0] || ca[1] - cb[1];
      });
      const curKey = queue.shift();
      const [stepsC, natC] = best.get(curKey);
      const [cx, cy] = parseKey(curKey);
      for (const [nx, ny] of neighbors8(cx, cy)) {
        const nk = keyOf(nx, ny);
        if (!peeledNodes.has(nk)) continue;
        const nt = g.tiles[ny]?.[nx];
        const natPen = nt && nt.t === "road" && !nt.c ? 1 : 0;
        const cand = [stepsC + 1, natC + natPen];
        const prev = best.get(nk);
        if (!prev || cand[0] < prev[0] || (cand[0] === prev[0] && cand[1] < prev[1])) {
          best.set(nk, cand);
          par.set(nk, curKey);
          if (!queue.includes(nk)) queue.push(nk);
        }
      }
    }
    const dMap = new Map();
    for (const [k, v] of best.entries()) dMap.set(k, v[0]);
    distSteps.set(srcKey, dMap);
    parents.set(srcKey, par);
  }

  const corridorNodes = new Set();
  for (let i = 0; i < activeCities.length; i++) {
    const cu = activeCities[i];
    const dCu = distSteps.get(cu);
    for (let j = i + 1; j < activeCities.length; j++) {
      const cv = activeCities[j];
      const dUv = dCu?.get(cv);
      if (dUv === undefined) continue;
      const relayed = activeCities.some(
        (cw) =>
          cw !== cu &&
          cw !== cv &&
          (dCu.get(cw) ?? 999999) + (distSteps.get(cw)?.get(cv) ?? 999999) <= dUv + 1
      );
      if (relayed) continue;

      let cur = cv;
      const parCu = parents.get(cu);
      while (cur && cur !== cu) {
        corridorNodes.add(cur);
        cur = parCu.get(cur);
      }
      corridorNodes.add(cu);

      const dCv = distSteps.get(cv);
      for (const ptKey of peeledNodes) {
        const [px, py] = parseKey(ptKey);
        const ptTile = g.tiles[py]?.[px];
        if (ptTile && ptTile.rd && ptTile.t !== "road") {
          if ((dCu.get(ptKey) ?? 999999) + (dCv?.get(ptKey) ?? 999999) <= dUv + 2) {
            corridorNodes.add(ptKey);
          }
        }
      }
    }
  }

  const newlyClaimed = [];
  const sortedCorridor = Array.from(corridorNodes)
    .map(parseKey)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  for (const [rx, ry] of sortedCorridor) {
    const rt = g.tiles[ry]?.[rx];
    if (rt && !rt.o) {
      rt.o = fid;
      if (!baseCityTiles.has(keyOf(rx, ry))) newlyClaimed.push([rx, ry]);
    }
    revealAroundClient(rx, ry, 1);
  }

  for (const [x1, y1] of sortedCorridor) {
    for (const [dx, dy] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      const x2 = x1 + dx;
      const y2 = y1 + dy;
      if (!corridorNodes.has(keyOf(x2, y2))) continue;
      if (x1 > x2 || (x1 === x2 && y1 >= y2)) continue;
      const c1 = [x2, y1];
      const c2 = [x1, y2];
      const t1 = g.tiles[c1[1]]?.[c1[0]];
      const t2 = g.tiles[c2[1]]?.[c2[0]];
      if ((t1 && t1.o === fid) || (t2 && t2.o === fid)) continue;

      const cands = [];
      [c1, c2].forEach(([cx, cy], idx) => {
        const ct = g.tiles[cy]?.[cx];
        if (!ct || ct.t === "void" || ct.t === "chasm" || ct.c || ct.o) return;
        const score =
          (ct.rd || ct.t === "road" ? 1000 : 0) +
          (ct.r ? 100 : 0) +
          (["field", "forest", "sand", "mountain", "swamp"].includes(ct.t) ? 10 : 0) -
          idx;
        cands.push({ score, cx, cy, ct });
      });
      if (cands.length) {
        cands.sort((a, b) => b.score - a.score);
        const bestCorner = cands[0];
        bestCorner.ct.o = fid;
        if (!baseCityTiles.has(keyOf(bestCorner.cx, bestCorner.cy))) {
          newlyClaimed.push([bestCorner.cx, bestCorner.cy]);
        }
        revealAroundClient(bestCorner.cx, bestCorner.cy, 1);
      }
    }
  }

  if (newlyClaimed.length > 0) {
    const color = g.me?.color || "#facc15";
    const resHits = newlyClaimed.filter(([x, y]) => g.tiles[y]?.[x]?.r);
    if (resHits.length > 0) {
      resHits.slice(0, 2).forEach(([rx, ry]) => {
        const rName = String(g.tiles[ry][rx].r).toUpperCase();
        renderer.ingestFX([{ type: "harvest", at: [rx, ry], color, text: `🚩 ${rName} YOURS!` }]);
      });
    } else {
      const mid = newlyClaimed[Math.floor(newlyClaimed.length / 2)];
      renderer.ingestFX([{ type: "harvest", at: mid, color, text: "🔗 BORDERS CONNECTED!" }]);
    }
  }
}

function applyOfflineFirstAction(payload) {
  const g = state.game;
  if (!g || !g.me || state.spectator) return;
  const act = payload.action;
  const myId = g.me.id;

  if (act === "move") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (!u || u.owner !== myId) return;
    const oldX = u.x;
    const oldY = u.y;
    const tx = Number(payload.x);
    const ty = Number(payload.y);
    const destTile = g.tiles[ty]?.[tx];
    u.x = tx;
    u.y = ty;
    if (destTile) {
      u.embarked = destTile.t === "water";
    }
    const spec = getUnitSpecClient(u);
    u.cd_rem = spec?.cooldown || 3.0;
    revealAroundClient(tx, ty, destTile?.t === "mountain" ? 2 : 1);
    renderer.ingestFX([{ type: "move", unit_id: u.id, from: [oldX, oldY], to: [tx, ty] }]);
    state.selection = { x: tx, y: ty, unitId: u.id, mode: "unit" };
  } else if (act === "attack") {
    const attacker = g.units.find((item) => item.id === payload.unit_id);
    const defender = g.units.find((item) => item.id === payload.target_id);
    if (!attacker || !defender) return;
    const aSpec = getUnitSpecClient(attacker);
    const dSpec = getUnitSpecClient(defender);
    const ax = attacker.x;
    const ay = attacker.y;
    const tx = defender.x;
    const ty = defender.y;
    const dist = Math.max(Math.abs(ax - tx), Math.abs(ay - ty));
    const isRanged = Boolean(attacker.embarked || (aSpec?.range || 1) > 1 || dist > 1);

    const aAtk = Number(attacker.atk ?? aSpec?.atk ?? 2);
    const dDef = Number(defender.def ?? dSpec?.def ?? 2);
    const atkForce = aAtk * (attacker.hp / Math.max(1, attacker.max_hp));
    const defForce = dDef * (defender.hp / Math.max(1, defender.max_hp));
    const dmg = Math.max(
      1,
      Math.round((atkForce / Math.max(0.1, atkForce + defForce)) * aAtk * 4.5)
    );
    defender.hp = Math.max(0, defender.hp - dmg);
    const killed = defender.hp <= 0;

    renderer.ingestFX([
      {
        type: "attack",
        attacker_id: attacker.id,
        defender_id: defender.id,
        unit_type: attacker.embarked ? "boat" : attacker.type,
        hero_id: attacker.hero_id,
        ranged: isRanged,
        from: [ax, ay],
        to: [tx, ty],
        dmg,
        retaliation: 0,
        killed,
        color: g.me.color || "#facc15",
      },
    ]);

    if (killed) {
      g.units = g.units.filter((item) => item.id !== defender.id);
      attacker.kills = (attacker.kills || 0) + 1;
      if (!isRanged && dist === 1) {
        attacker.x = tx;
        attacker.y = ty;
        const destTile = g.tiles[ty]?.[tx];
        if (destTile) attacker.embarked = destTile.t === "water";
        revealAroundClient(tx, ty, destTile?.t === "mountain" ? 2 : 1);
        renderer.ingestFX([{ type: "move", unit_id: attacker.id, from: [ax, ay], to: [tx, ty] }]);
        if (state.selection?.unitId === attacker.id) {
          state.selection.x = tx;
          state.selection.y = ty;
        }
      }
      if (attacker.type === "knight" && !attacker.embarked) {
        attacker.cd_rem = 0;
      } else {
        attacker.cd_rem = aSpec?.cooldown || 3.0;
      }
    } else {
      attacker.cd_rem = aSpec?.cooldown || 3.0;
    }
  } else if (act === "heal") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (!u) return;
    const spec = getUnitSpecClient(u);
    const tile = g.tiles[u.y]?.[u.x];
    const inFriendly = tile && tile.o === myId;
    const amt = inFriendly && u.hero_id ? 5 : inFriendly ? 4 : 2;
    u.hp = Math.min(u.max_hp, u.hp + amt);
    u.cd_rem = spec?.cooldown || 3.0;
    renderer.ingestFX([{ type: "heal", at: [u.x, u.y], amount: amt }]);
  } else if (act === "promote") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (u && !u.veteran) {
      u.veteran = true;
      u.max_hp += 5;
      u.hp = u.max_hp;
      renderer.ingestFX([{ type: "promote", at: [u.x, u.y], color: g.me.color, text: "VETERAN!" }]);
    }
  } else if (act === "capture") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (u) {
      const c = g.cities.find((item) => item.x === u.x && item.y === u.y);
      const spec = getUnitSpecClient(u);
      if (c) {
        c.owner = myId;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const cell = g.tiles[c.y + dy]?.[c.x + dx];
            if (cell && cell.t !== "void" && !cell.o) cell.o = myId;
          }
        }
        recomputeClientRoadBorders(myId);
        renderer.ingestFX([{ type: "capture", at: [c.x, c.y], color: g.me.color }]);
      }
      u.cd_rem = spec?.cooldown || 3.0;
    }
  } else if (act === "explore_ruin") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (u) {
      const cell = g.tiles[u.y]?.[u.x];
      if (cell) cell.ruin = false;
      const spec = getUnitSpecClient(u);
      u.cd_rem = spec?.cooldown || 3.0;
    }
  } else if (act === "build_road") {
    const rx = Number(payload.x);
    const ry = Number(payload.y);
    const cell = g.tiles[ry]?.[rx];
    if (cell && g.me.stars >= 2) {
      g.me.stars -= 2;
      cell.rd = true;
      recomputeClientRoadBorders(myId);
    }
  } else if (act === "harvest") {
    const hx = Number(payload.x);
    const hy = Number(payload.y);
    const cell = g.tiles[hy]?.[hx];
    const hSpec = state.catalog?.harvest_actions?.[payload.harvest_id];
    if (cell && hSpec && g.me.stars >= hSpec.cost) {
      g.me.stars -= hSpec.cost;
      if (hSpec.consumes_resource) cell.r = null;
      if (hSpec.building) {
        cell.b = hSpec.building;
        if (hSpec.building === "hero_sanctum") {
          g.me.sanctums = [...(g.me.sanctums || []), [hx, hy]];
        } else if (hSpec.building === "port") {
          recomputeClientRoadBorders(myId);
        }
      }
    }
  } else if (act === "train") {
    const c = g.cities.find((item) => item.id === payload.city_id);
    const uSpec = state.catalog?.units?.[payload.unit_type];
    if (c && uSpec && g.me.stars >= uSpec.cost) {
      g.me.stars -= uSpec.cost;
      c.unit_count = (c.unit_count || 0) + 1;
      g.units.push({
        id: `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: uSpec.id,
        owner: myId,
        x: c.x,
        y: c.y,
        hp: uSpec.hp,
        max_hp: uSpec.hp,
        atk: uSpec.atk,
        def: uSpec.def,
        cd_rem: uSpec.cooldown,
        ab_rem: 0,
        embarked: false,
        veteran: false,
        kills: 0,
      });
    }
  } else if (act === "disband") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (u) {
      const spec = getUnitSpecClient(u);
      const refund = Math.max(1, Math.floor((Number(spec?.cost || 2) + 1) / 2));
      g.me.stars += refund;
      g.units = g.units.filter((item) => item.id !== u.id);
    }
  } else if (act === "destroy_sanctum") {
    const sx = Number(payload.x);
    const sy = Number(payload.y);
    const cell = g.tiles[sy]?.[sx];
    if (cell && cell.b === "hero_sanctum") {
      cell.b = null;
      g.me.stars += 2;
      g.me.sanctums = (g.me.sanctums || []).filter(([x, y]) => x !== sx || y !== sy);
    }
  } else if (act === "research") {
    const tid = String(payload.tech_id || "");
    const cost = g.me.tech_costs?.[tid] ?? 5;
    if (tid && !g.me.techs.includes(tid) && g.me.stars >= cost) {
      g.me.stars -= cost;
      g.me.techs.push(tid);
      if (elTechModal && !elTechModal.classList.contains("hidden")) {
        renderTechModal();
      }
    }
  } else if (act === "use_ability") {
    const u = g.units.find((item) => item.id === payload.unit_id);
    if (u) {
      const spec = getUnitSpecClient(u);
      const hasAsc = new Set(g.me.techs || []).has("ascension");
      u.ab_rem = (spec?.ability_cd || 10.0) * (hasAsc ? 0.8 : 1.0);
    }
  }

  updateTopHudAndDock();
  refreshSelectionValidity();
  renderBottomInspector();
}

function scheduleOutboxFlush(delayMs = 90) {
  if (state.outboxFlushTimer) clearTimeout(state.outboxFlushTimer);
  state.outboxFlushTimer = setTimeout(() => {
    state.outboxFlushTimer = null;
    flushActionOutbox();
  }, delayMs);
}

async function flushActionOutbox() {
  if (state.transport !== "online" || state.savingOutbox || state.actionOutbox.length === 0) {
    return;
  }
  state.savingOutbox = true;
  state.pauseSyncUntil = performance.now() + 2600;
  const batch = state.actionOutbox.splice(0, state.actionOutbox.length);
  const saveEpoch = state.localMutationEpoch;
  elConnStatus.textContent = "Saving...";

  const sendPayload =
    batch.length === 1 ? batch[0] : { type: "action_batch", actions: batch };

  try {
    const res = await fetch(onlineEndpoint("/api/online/send"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: state.token,
        room_code: state.roomCode,
        payload: sendPayload,
      }),
    });
    if (!res.ok) throw new Error("Save failed");
    const data = await res.json();
    state.connected = true;

    for (const ev of data.events || []) {
      if (ev.type === "game_state") {
        if (ev.state_seq) {
          state.lastServerSeq = Math.max(state.lastServerSeq, ev.state_seq);
        }
        // Only reconcile game_state onto screen if user hasn't queued even newer local moves while saving!
        if (
          state.actionOutbox.length === 0 &&
          state.localMutationEpoch === saveEpoch
        ) {
          handleServerMessage(ev, { suppressFx: Boolean(data.ok) });
        }
      } else {
        handleServerMessage(ev);
      }
    }
  } catch {
    // Offline resilience: put unsaved moves back at the front of the outbox and retry automatically!
    state.actionOutbox.unshift(...batch);
    state.connected = false;
    elConnStatus.textContent = "Offline (Retrying...)";
    elConnStatus.className = "conn-pill offline";
    scheduleOutboxFlush(1400);
    state.savingOutbox = false;
    return;
  }

  state.savingOutbox = false;
  state.pauseSyncUntil = performance.now() + 1800;
  if (state.actionOutbox.length > 0) {
    flushActionOutbox();
  } else {
    elConnStatus.textContent = "Cloud Saved";
    elConnStatus.className = "conn-pill online";
  }
}

async function sendWS(payload) {
  if (state.transport === "online") {
    // OFFLINE-FIRST FAST PATH: Apply gameplay actions locally in 0ms, then batch-save in background!
    if (payload.type === "action" && state.game) {
      state.localMutationEpoch += 1;
      state.pauseSyncUntil = performance.now() + 2500;
      applyOfflineFirstAction(payload);
      state.actionOutbox.push(payload);
      scheduleOutboxFlush(90);
      return;
    }

    // Lobby / Chat / Match lifecycle commands run immediately
    state.localMutationEpoch += 1;
    try {
      const res = await fetch(onlineEndpoint("/api/online/send"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: state.token,
          room_code: state.roomCode,
          payload,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        (data.events || []).forEach((ev) => handleServerMessage(ev));
      }
    } catch {
      showToast("Network hiccup — retrying cloud sync...", "warn");
    }
    return;
  }

  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
  }
}

async function restoreSessionByKey(rawKey) {
  const key = String(rawKey || "").trim().toUpperCase();
  if (!key) {
    showToast("Enter your Commander Save Key (e.g. PR-8K4M2X).", "warn");
    return;
  }
  if (state.transport === "online") {
    try {
      const res = await fetch(onlineEndpoint("/api/online/restore"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recovery_code: key,
          room_code: state.roomCode,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        (data.events || []).forEach(handleServerMessage);
        if (elRestoreCodeInput) elRestoreCodeInput.value = "";
      }
    } catch {
      showToast("Could not reach Cloud Save service.", "error");
    }
    return;
  }

  sendWS({ type: "restore_session", recovery_code: key });
  if (elRestoreCodeInput) elRestoreCodeInput.value = "";
}

function renderAvailableLobbiesModal() {
  if (!elAvailableLobbiesList) return;
  const lobbies = (state.lobby && state.lobby.available_lobbies) || [];
  elAvailableLobbiesList.innerHTML = "";

  if (!lobbies.length) {
    elAvailableLobbiesList.innerHTML =
      '<div class="empty-feed-hint">No active lobbies yet — click + Create Lobby to host one!</div>';
    return;
  }

  lobbies.forEach((item) => {
    const isCurrent = item.room_code === state.roomCode;
    const row = document.createElement("div");
    row.className = `avail-lobby-row ${isCurrent ? "current" : ""}`;
    const lockBadge = item.has_passcode
      ? '<span class="lock-mini-badge locked">🔒 Passcode</span>'
      : '<span class="lock-mini-badge open">🌐 Open</span>';
    const creatorTag = item.is_creator
      ? '<span class="host-crown-mini">👑 Your Lobby</span>'
      : "";

    row.innerHTML = `
      <div class="avail-lobby-info">
        <div class="avail-lobby-title">
          <span>🏰 ${escapeHtml(item.lobby_name)}</span>
          <span class="room-code-mini">${escapeHtml(item.room_code)}</span>
          ${lockBadge}
          ${creatorTag}
        </div>
        <div class="avail-lobby-sub">
          Host: <strong>${escapeHtml(item.host_name)}</strong> • ${item.player_count} online • ${escapeHtml(
      String(item.mode || "coop").toUpperCase()
    )}
        </div>
      </div>
      <div>
        <button type="button" class="${
          isCurrent ? "secondary-btn" : "continue-btn"
        } compact-bar-btn" ${isCurrent ? "disabled" : ""}>
          ${isCurrent ? "✓ Inside" : item.has_passcode && !item.is_creator ? "🔒 Select" : "Join"}
        </button>
      </div>
    `;

    const btn = row.querySelector("button");
    if (btn && !isCurrent) {
      btn.onclick = () => {
        if (item.has_passcode && !item.is_creator) {
          elJoinLobbyQueryInput.value = item.room_code;
          elJoinLobbyPassInput.value = "";
          elJoinLobbyPassInput.focus();
          showToast(`Enter passcode for '${item.lobby_name}' below.`);
        } else {
          sendWS({ type: "join_lobby", query: item.room_code, passcode: "" });
          elJoinLobbyModal.classList.add("hidden");
        }
      };
    }
    elAvailableLobbiesList.appendChild(row);
  });
}

function openCreateLobbyModal() {
  if (!elCreateLobbyModal) return;
  const defaultName = state.myName ? `${state.myName}'s Lobby` : "Commander's Lobby";
  if (elCreateLobbyNameInput && !elCreateLobbyNameInput.value) {
    elCreateLobbyNameInput.value = defaultName;
  }
  if (elCreateLobbyPassInput) elCreateLobbyPassInput.value = "";
  elCreateLobbyModal.classList.remove("hidden");
  setTimeout(() => elCreateLobbyNameInput?.select(), 30);
}

function openJoinLobbyModal(prefillRoom = "", promptReason = "") {
  if (!elJoinLobbyModal) return;
  renderAvailableLobbiesModal();
  if (elJoinLobbyModalTitle) {
    elJoinLobbyModalTitle.textContent = promptReason
      ? "🔒 Lobby Passcode Required"
      : "🔎 Browse & Join Lobbies";
  }
  if (elJoinLobbyModalSub) {
    elJoinLobbyModalSub.textContent =
      promptReason ||
      "Pick an active Lobby below or enter a Lobby Name / Code & Passcode.";
  }
  if (elJoinLobbyQueryInput) {
    elJoinLobbyQueryInput.value = prefillRoom || "";
  }
  if (elJoinLobbyPassInput) {
    elJoinLobbyPassInput.value = "";
  }
  elJoinLobbyModal.classList.remove("hidden");
  setTimeout(() => {
    if (prefillRoom) {
      elJoinLobbyPassInput?.focus();
    } else {
      elJoinLobbyQueryInput?.focus();
    }
  }, 30);
}

if (elBtnOpenCreateLobby) {
  elBtnOpenCreateLobby.onclick = openCreateLobbyModal;
}
document.getElementById("btnCloseCreateLobby")?.addEventListener("click", () => {
  elCreateLobbyModal?.classList.add("hidden");
});
document.getElementById("btnCancelCreateLobby")?.addEventListener("click", () => {
  elCreateLobbyModal?.classList.add("hidden");
});
if (elCreateLobbyForm) {
  elCreateLobbyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const lobbyName = (elCreateLobbyNameInput?.value || "").trim();
    const passcode = (elCreateLobbyPassInput?.value || "").trim();
    sendWS({ type: "create_lobby", lobby_name: lobbyName, passcode });
    elCreateLobbyModal?.classList.add("hidden");
  });
}

if (elBtnOpenJoinLobby) {
  elBtnOpenJoinLobby.onclick = () => openJoinLobbyModal();
}
document.getElementById("btnCloseJoinLobby")?.addEventListener("click", () => {
  elJoinLobbyModal?.classList.add("hidden");
});
document.getElementById("btnCancelJoinLobby")?.addEventListener("click", () => {
  elJoinLobbyModal?.classList.add("hidden");
});
if (elJoinLobbyForm) {
  elJoinLobbyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const query = (elJoinLobbyQueryInput?.value || "").trim();
    const passcode = (elJoinLobbyPassInput?.value || "").trim();
    if (!query) {
      showToast("Enter a Lobby Name or Room Code.", "warn");
      return;
    }
    sendWS({ type: "join_lobby", query, passcode });
    elJoinLobbyModal?.classList.add("hidden");
  });
}

if (elBtnCopyRecoveryCode) {
  elBtnCopyRecoveryCode.onclick = () => {
    if (!state.recoveryCode) return;
    navigator.clipboard?.writeText(state.recoveryCode);
    showToast(`Copied Commander Save Key: ${state.recoveryCode}`);
  };
}
if (elBtnRestoreSession) {
  elBtnRestoreSession.onclick = () =>
    restoreSessionByKey(elRestoreCodeInput?.value);
}
if (elRestoreCodeInput) {
  elRestoreCodeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      restoreSessionByKey(elRestoreCodeInput.value);
    }
  });
}

function getUnitSpecClient(unit) {
  if (!state.catalog) return null;
  if (unit.hero_id && state.catalog.heroes && state.catalog.heroes[unit.hero_id]) {
    return state.catalog.heroes[unit.hero_id];
  }
  return state.catalog.units[unit.type] || null;
}

function handleServerMessage(msg, opts = {}) {
  if (msg.type === "welcome") {
    const prevRoom = state.roomCode;
    state.token = msg.token;
    if (state.transport === "online") {
      state.onlineToken = msg.token;
      localStorage.setItem(STORAGE_ONLINE_TOKEN_KEY, msg.token);
      if (isCloudHostname()) localStorage.setItem(STORAGE_TOKEN_KEY, msg.token);
    } else {
      state.lanToken = msg.token;
      sessionStorage.setItem(STORAGE_TOKEN_KEY, msg.token);
      if (!isCloudHostname()) localStorage.setItem(STORAGE_TOKEN_KEY, msg.token);
    }
    state.myFactionId = msg.faction_id;
    if (msg.recovery_code) {
      state.recoveryCode = msg.recovery_code;
      if (state.transport === "online") {
        state.onlineRecoveryCode = msg.recovery_code;
        localStorage.setItem(STORAGE_ONLINE_RECOVERY_KEY, msg.recovery_code);
        localStorage.setItem(STORAGE_RECOVERY_KEY, msg.recovery_code);
      } else {
        state.lanRecoveryCode = msg.recovery_code;
        localStorage.setItem(STORAGE_LAN_RECOVERY_KEY, msg.recovery_code);
      }
    }
    if (msg.room_code) {
      state.roomCode = msg.room_code;
      if (state.transport === "online") {
        state.onlineRoomCode = msg.room_code;
        localStorage.setItem(STORAGE_ONLINE_ROOM_KEY, msg.room_code);
      } else {
        state.lanRoomCode = msg.room_code;
        localStorage.setItem(STORAGE_ROOM_KEY, msg.room_code);
      }
      syncRoomUrlBar(msg.room_code);
      if (state.transport === "online" && msg.room_code !== prevRoom) {
        connectSupabaseRealtimeWS();
      }
    }
    if (msg.server_address && state.transport !== "online") {
      state.hostServerAddress = msg.server_address;
      if (typeof msg.is_server_owner === "boolean") {
        state.isServerOwnerMachine = msg.is_server_owner;
      }
      if (elLanServerIpInput && (!elLanServerIpInput.value || state.isHost)) {
        elLanServerIpInput.value = msg.server_address;
      }
    }
    state.myName = msg.name;
    localStorage.setItem(STORAGE_NAME_KEY, msg.name);
    state.myTribe = msg.tribe_id || "solaris";
    state.isHost = msg.is_host;
    state.spectator = msg.spectator;
    state.lanUrl = msg.lan_url;
    state.catalog = msg.catalog;
    renderer.setCatalog(msg.catalog);

    elPlayerNameInput.value = state.myName;
    syncTransportBadges();

    renderTribePicker();
    resetPlayerChat(msg.chat_history || [], msg.chat_scope || "Lobby Chat");
    resetBattleLogs(msg.battle_logs || []);

    if (state.transport !== "online" && state.pendingEstablishMainServer) {
      state.pendingEstablishMainServer = false;
      if (!msg.is_host) {
        sendWS({ type: "establish_main_server" });
      }
    }
    if (state.transport !== "online" && state.pendingLanJoinQuery) {
      const joinQ = state.pendingLanJoinQuery;
      state.pendingLanJoinQuery = "";
      if (joinQ.toUpperCase() !== String(msg.room_code || "").toUpperCase()) {
        sendWS({ type: "join_lobby", query: joinQ, passcode: "" });
      }
    }
  } else if (msg.type === "lobby_state") {
    state.lobby = msg;
    if (msg.server_address && state.transport !== "online") {
      state.hostServerAddress = msg.server_address;
    }
    if (msg.main_host_name !== undefined && state.transport !== "online") {
      state.mainHostName = msg.main_host_name || "";
    }
    if (msg.room_code && msg.room_code !== state.roomCode) {
      state.roomCode = msg.room_code;
      if (state.transport === "online") {
        state.onlineRoomCode = msg.room_code;
        localStorage.setItem(STORAGE_ONLINE_ROOM_KEY, msg.room_code);
      } else {
        state.lanRoomCode = msg.room_code;
        localStorage.setItem(STORAGE_ROOM_KEY, msg.room_code);
      }
      syncRoomUrlBar(msg.room_code);
      if (state.transport === "online") {
        connectSupabaseRealtimeWS();
      }
    }
    state.lanUrl = msg.lan_url || state.lanUrl;

    const meEntry = msg.players.find((p) => p.faction_id === state.myFactionId);
    if (meEntry) {
      state.isHost = meEntry.is_host;
      state.isReady = meEntry.ready;
      state.myTribe = meEntry.tribe_id;
      state.spectator = meEntry.spectator;
    }
    syncTransportBadges();
    if (elJoinLobbyModal && !elJoinLobbyModal.classList.contains("hidden")) {
      renderAvailableLobbiesModal();
    }

    if (!msg.in_game) {
      state.game = null;
      state.selection = null;
      state.actionOutbox = [];
      state.lastServerSeq = 0;
      state.centeredOnce = false;
      state.victoryDismissed = false;
      elLobbyOverlay.classList.remove("hidden");
      elTopHud.classList.add("hidden");
      elScoreSection.classList.add("hidden");
      elBottomDock.classList.add("hidden");
      elTabBtnLogs.classList.add("hidden");
      if (state.activeDrawerTab === "logs") {
        setDrawerTab("chat");
      }
      elVictoryModal.classList.add("hidden");
      elTechModal.classList.add("hidden");
      elHeroModal.classList.add("hidden");
      setDrawerOpen(state.drawerOpen);
      renderLobbyState();
    } else {
      elLobbyOverlay.classList.add("hidden");
    }
  } else if (msg.type === "game_state") {
    const prevStars = state.game && state.game.me ? state.game.me.stars : null;
    const prevGameId = state.game ? state.game.game_id : null;
    if (msg.game_id && msg.game_id !== prevGameId) {
      state.centeredOnce = false;
      state.selection = null;
      state.victoryDismissed = false;
      state.lastServerSeq = 0;
      state.actionOutbox = [];
    } else if (
      state.transport === "online" &&
      !msg.from_action_save &&
      msg.state_seq &&
      msg.state_seq < state.lastServerSeq
    ) {
      return; // Never overwrite newer state with an older out-of-order sync!
    }
    if (msg.state_seq) {
      state.lastServerSeq = Math.max(state.lastServerSeq, msg.state_seq);
    }
    state.game = msg;
    elLobbyOverlay.classList.add("hidden");
    elTopHud.classList.remove("hidden");
    elScoreSection.classList.remove("hidden");
    elBottomDock.classList.remove("hidden");
    elTabBtnLogs.classList.remove("hidden");
    setDrawerOpen(state.drawerOpen);

    if (!opts.suppressFx && msg.fx && msg.fx.length) {
      renderer.ingestFX(msg.fx);
    }

    if (!state.centeredOnce) {
      centerOnCapital();
      state.centeredOnce = true;
    }

    updateTopHudAndDock();
    renderLeaderboard();
    refreshSelectionValidity();
    renderBottomInspector();

    if (!elTechModal.classList.contains("hidden") && prevStars !== (msg.me && msg.me.stars)) {
      renderTechModal();
    }
    if (!elHeroModal.classList.contains("hidden")) {
      renderHeroModal();
    }

    if (msg.status === "ended" && msg.winner && !state.victoryDismissed) {
      renderVictoryModal(msg.winner, msg.leaderboard);
    }
  } else if (msg.type === "sync_chat_snapshot") {
    const nextScope = msg.chat_scope || "Lobby Chat";
    const incomingChat = msg.chat_history || [];
    if (nextScope !== state.currentChatScope) {
      resetPlayerChat(incomingChat, nextScope);
    } else {
      for (const m of incomingChat) {
        if (m && m.id && !state.seenChatIds.has(m.id)) {
          appendChatMessage(m, true);
        }
      }
    }
    const incomingLogs = msg.battle_logs || [];
    for (const entry of incomingLogs) {
      if (entry && entry.id && !state.seenBattleLogIds.has(entry.id)) {
        appendBattleLog(entry);
      }
    }
  } else if (msg.type === "chat_message") {
    appendChatMessage(msg.message, true);
  } else if (msg.type === "chat_reset") {
    resetPlayerChat(msg.messages || [], msg.scope || "Lobby Chat");
  } else if (msg.type === "battle_log") {
    appendBattleLog(msg.entry);
  } else if (msg.type === "battle_logs_reset") {
    resetBattleLogs(msg.logs || []);
  } else if (msg.type === "passcode_required") {
    showToast(msg.text || "Passcode required to join this Lobby.", "warn");
    openJoinLobbyModal(msg.room_code || "", msg.text || "");
  } else if (msg.type === "toast") {
    showToast(msg.text, msg.level || "info");
  }
}

// ---------------- Lobby Rendering, Continue Mode & Strict Ready ----------------
function starterUnitKeyForTribe(tribeId) {
  if (tribeId === "dunewind") return "rider";
  if (tribeId === "obsidian") return "swordsman";
  return "warrior";
}

function renderTribePicker() {
  if (!state.catalog) return;
  elTribeSelectorGrid.innerHTML = "";
  Object.values(state.catalog.tribes).forEach((tribe) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tribe-option ${state.myTribe === tribe.id ? "selected" : ""}`;
    const starterUnit = starterUnitKeyForTribe(tribe.id);
    btn.innerHTML = `
      <div class="tribe-art-showcase">
        <img class="tribe-thumb" src="/static/assets/tribes/${tribe.id}/city.png" alt="${escapeHtml(tribe.name)}" />
        <img class="tribe-unit-mini" src="/static/assets/tribes/${tribe.id}/units/${starterUnit}.png" alt="" />
      </div>
      <div>
        <div class="tribe-opt-head">
          <span class="dot" style="background:${tribe.color};color:${tribe.color}"></span>
          <span>${escapeHtml(tribe.name)}</span>
        </div>
        <div class="tribe-opt-sub">${escapeHtml(tribe.title || "")}</div>
        <div class="tribe-opt-desc">${escapeHtml(tribe.desc)}</div>
      </div>
    `;
    btn.onclick = () => {
      state.myTribe = tribe.id;
      if (state.lobby?.players) {
        const me = state.lobby.players.find((p) => p.faction_id === state.myFactionId);
        if (me) {
          me.tribe_id = tribe.id;
          me.tribe_name = tribe.name;
          me.color = tribe.color;
        }
      }
      // Pure local menu selection in online mode (no sync triggered on menu click!)
      if (state.transport !== "online") {
        sendWS({
          type: "update_profile",
          name: elPlayerNameInput.value.trim(),
          tribe_id: tribe.id,
        });
      }
      renderLobbyState();
    };
    elTribeSelectorGrid.appendChild(btn);
  });
}

function renderQuickContinueBanner(savedGames) {
  const myActive = (savedGames || []).filter((g) => g.status !== "ended" && g.is_participant);
  const targetList = myActive.length ? myActive : savedGames || [];
  if (!targetList.length || state.lobbyTab === "saved") {
    elQuickContinueBanner.classList.add("hidden");
    return;
  }

  const latest = targetList[0];
  elQuickContinueBanner.classList.remove("hidden");
  elQcTitle.textContent = latest.is_participant
    ? `Match #${latest.number} (${latest.mode_label}) is saved in Continue Mode!`
    : `${savedGames.length} active LAN match${savedGames.length === 1 ? "" : "es"} available to Spectate!`;
  elQcSub.textContent = `${latest.my_tribe ? `${latest.my_tribe} • ` : ""}Cycle ${latest.cycle} • ${
    latest.map_shape_name || latest.map_shape
  } (${latest.paused ? "Paused — ready to resume" : `${latest.active_players} playing now`})`;
  elBtnQuickResumeLatest.textContent = latest.is_participant
    ? `▶ Resume Match #${latest.number}`
    : `👁 Spectate Match #${latest.number}`;
  elBtnQuickResumeLatest.onclick = () =>
    sendWS({ type: "continue_game", game_id: latest.id });
}

function renderSavedGames(savedGames) {
  const list = savedGames || [];
  elSavedGamesCount.textContent = String(list.length);
  renderQuickContinueBanner(list);

  elSavedGamesList.innerHTML = "";
  if (!list.length) {
    elSavedGamesList.innerHTML = `
      <div class="saved-empty-box">
        <strong style="font-size:1rem;color:#e2e8f0">No Saved Battles Yet</strong>
        <p style="margin-top:6px;font-size:0.86rem">Start a battle and click <strong>⏸️ Save &amp; Lobby</strong> anytime in-game to keep it on standby here while creating or joining another match!</p>
      </div>
    `;
    return;
  }

  list.forEach((g) => {
    const card = document.createElement("div");
    card.className = "saved-game-card";

    let statusClass = "paused";
    let statusLabel = "⏸️ Paused • Ready to Resume";
    if (g.status === "ended") {
      statusClass = "ended";
      statusLabel = "🏆 Finished";
    } else if (!g.paused) {
      statusClass = "live";
      statusLabel = `🟢 ${g.active_players} Playing Live`;
    }

    const artTribe = g.my_tribe_id || "solaris";
    const mySummary = g.is_participant
      ? `<strong style="color:${g.my_color || "#93c5fd"}">${escapeHtml(
          g.my_tribe || ""
        )} • ${(g.my_score || 0).toLocaleString()} PTS</strong>`
      : `<span style="color:#94a3b8">Spectator View</span>`;

    const aiInfo = g.mode === "pvp" ? "Pure PvP" : `${g.ai_count} AI`;
    const continueLabel = g.is_participant
      ? `▶ Resume Match #${g.number}`
      : `👁 Spectate Match #${g.number}`;
    const playersLine = (g.human_names || []).length
      ? `Commanders: ${g.human_names.map(escapeHtml).join(", ")}`
      : "";

    card.innerHTML = `
      <div class="saved-card-top">
        <img class="saved-realm-art" src="/static/assets/tribes/${escapeHtml(artTribe)}/city.png" alt="" />
        <div class="saved-game-info">
          <div class="saved-game-title">
            <span>Match #${g.number} • ${escapeHtml(g.mode_label)}</span>
            <span class="saved-status-pill ${statusClass}">${statusLabel}</span>
          </div>
          <div class="saved-game-meta">
            ${mySummary} • Cycle ${g.cycle}<br/>
            🗺️ ${escapeHtml(g.map_shape_name || g.map_shape || "Continents")} (${escapeHtml(g.map_size.toUpperCase())}, ${aiInfo})
            ${playersLine ? `<br/>👥 ${playersLine}` : ""}
          </div>
        </div>
      </div>
      <div class="saved-game-actions">
        <button type="button" class="continue-btn" data-continue="${escapeHtml(g.id)}">${continueLabel}</button>
        ${
          g.can_delete
            ? `<button type="button" class="delete-match-btn" title="End & Remove Saved Match" data-delete="${escapeHtml(g.id)}">✕</button>`
            : ""
        }
      </div>
    `;

    card.querySelector("[data-continue]").onclick = () =>
      sendWS({ type: "continue_game", game_id: g.id });
    const delBtn = card.querySelector("[data-delete]");
    if (delBtn) {
      delBtn.onclick = () => sendWS({ type: "delete_game", game_id: g.id });
    }

    elSavedGamesList.appendChild(card);
  });
}

function renderLobbyState() {
  if (!state.lobby) return;
  renderTribePicker();
  renderSavedGames(state.lobby.saved_games || []);

  const s = state.lobby.settings;
  const isPvp = s.mode === "pvp";
  const allPlayers = state.lobby.players;
  const lobbyOnlyPlayers = allPlayers.filter((p) => !p.in_match_number);
  const lobbyPlayerCount = lobbyOnlyPlayers.length;
  const unreadyGuests = lobbyOnlyPlayers.filter((p) => !p.is_host && !p.ready);

  elBtnToggleReady.textContent = state.isReady
    ? "✓ READY FOR BATTLE (Tap to Unready)"
    : "⚡ CLICK TO MARK READY FOR BATTLE";
  elBtnToggleReady.classList.toggle("is-ready", state.isReady);

  elPlayerCountBadge.textContent = `${lobbyPlayerCount} in Lobby (${allPlayers.length} Online)`;
  elRosterHeading.textContent = isPvp
    ? "2. PvP Challengers & Map Topology"
    : "2. LAN Roster & Map Topology";

  elSelMode.value = s.mode;
  elModeTabs.forEach((tab) => {
    const active = tab.dataset.mode === s.mode;
    tab.classList.toggle("active", active);
    tab.disabled = !state.isHost;
  });

  // Render Connected Players with explicit Ready / Not Ready status pills
  const compactMobile = isMobileViewport();
  elLobbyPlayersList.innerHTML = "";
  allPlayers.forEach((p) => {
    const row = document.createElement("div");
    row.className = "lobby-player-row";
    let statusRight = "";
    if (p.in_match_number) {
      statusRight = `<span class="ready-pill ok" style="color:#38bdf8">🎮 #${p.in_match_number}</span>`;
    } else if (p.ready) {
      statusRight = `<span class="ready-pill ok">${compactMobile ? "✓" : "✓ READY"}</span>`;
    } else if (p.is_host && lobbyPlayerCount === 1) {
      statusRight = `<span class="ready-pill ok">${compactMobile ? "👑 READY" : "👑 SOLO READY"}</span>`;
    } else {
      statusRight = `<span class="ready-pill wait">${compactMobile ? "⏳" : "⏳ NOT READY"}</span>`;
    }

    const hostLabelText =
      state.transport === "online"
        ? compactMobile
          ? "👑"
          : "👑 HOST"
        : compactMobile
        ? "👑 MAIN"
        : "👑 MAIN SERVER HOST";
    const hostTag = p.is_host
      ? `<span class="ai-tag" style="background:#eab30833;border-color:#eab308;color:#fde047">${hostLabelText}</span>`
      : "";

    row.innerHTML = `
      <div class="lobby-player-left">
        <span class="dot" style="background:${p.color};color:${p.color}"></span>
        <span class="lobby-player-name">${escapeHtml(p.name)}</span>
        ${hostTag}
      </div>
      <div class="lobby-player-right">
        <span class="lobby-player-tribe">${escapeHtml(p.tribe_name)}</span>
        ${statusRight}
      </div>
    `;
    elLobbyPlayersList.appendChild(row);
  });

  if (isPvp && lobbyPlayerCount < 2) {
    const emptySlot = document.createElement("div");
    emptySlot.className = "lobby-player-row empty-slot";
    emptySlot.textContent =
      state.transport === "online"
        ? `⏳ Waiting for Challenger #2 — Share ${state.lanUrl} & tap 🔄 Refresh when they join`
        : `⏳ Waiting for Challenger #2 — Share ${state.lanUrl} on Wi-Fi`;
    elLobbyPlayersList.appendChild(emptySlot);
  }

  // Strict Ready Gate Banner
  if (lobbyPlayerCount >= 2 && unreadyGuests.length > 0) {
    const names = unreadyGuests.map((u) => u.name).join(", ");
    elReadyGateBanner.classList.remove("hidden");
    elReadyGateBanner.textContent = `⚠️ Waiting for ${names} to click "Mark Ready" before battle can start!`;
  } else {
    elReadyGateBanner.classList.add("hidden");
  }

  elPvpNoticeBox.classList.toggle("hidden", !isPvp);
  elAiCountSettingWrap.classList.toggle("hidden", isPvp);
  elAiDiffSettingWrap.classList.toggle("hidden", isPvp || Number(s.ai_count) === 0);

  if (elOptZeroAi) {
    elOptZeroAi.disabled = s.mode === "coop";
  }

  elSelMapShape.value = s.map_shape || "continents";
  elSelWin.value = s.win_condition;
  elSelMapSize.value = s.map_size;
  elSelAiCount.value = String(s.ai_count);
  elSelAiDiff.value = s.ai_difficulty;

  const disableSettings = !state.isHost;
  [elSelMapShape, elSelWin, elSelMapSize, elSelAiCount, elSelAiDiff].forEach((el) => {
    el.disabled = disableSettings;
  });

  elHostControlHint.textContent = state.isHost
    ? "👑 You Control Lobby Rules"
    : "Host Configures Rules";

  const pvpNeedsMorePlayers = (isPvp || Number(s.ai_count) === 0) && lobbyPlayerCount < 2;
  const blockedByUnready = lobbyPlayerCount >= 2 && unreadyGuests.length > 0;

  elBtnStartMatch.disabled = !state.isHost || pvpNeedsMorePlayers || blockedByUnready;
  if (!state.isHost) {
    elBtnStartMatch.textContent = state.isReady
      ? "✓ Ready! Waiting for Host to Launch..."
      : "⚡ Click 'Mark Ready' on the Left First!";
  } else if (pvpNeedsMorePlayers) {
    elBtnStartMatch.textContent = "⏳ Waiting for 2nd Player in Lobby...";
  } else if (blockedByUnready) {
    elBtnStartMatch.textContent = `⏳ Waiting for ${unreadyGuests[0].name} to Mark Ready...`;
  } else if (isPvp) {
    elBtnStartMatch.textContent = `⚔️ Launch ${lobbyPlayerCount}-Player PvP Battle`;
  } else {
    elBtnStartMatch.textContent = "⚔️ Create & Launch Battle";
  }
}

function pushLobbySettings(overrideMode = null) {
  if (!state.isHost || !state.lobby) return;
  const chosenMode = overrideMode || elSelMode.value;
  elSelMode.value = chosenMode;

  let aiVal = parseInt(elSelAiCount.value, 10);
  if (isNaN(aiVal)) aiVal = 3;
  if (chosenMode === "pvp") {
    aiVal = 0;
  } else if (chosenMode === "coop" && aiVal === 0) {
    aiVal = 3;
  }

  // Update Lobby settings locally in 0ms without triggering network sync on menu click!
  state.lobby.settings = {
    ...state.lobby.settings,
    mode: chosenMode,
    map_shape: elSelMapShape.value,
    win_condition: elSelWin.value,
    map_size: elSelMapSize.value,
    ai_count: aiVal,
    ai_difficulty: elSelAiDiff.value,
  };
  renderLobbyState();

  if (state.transport !== "online") {
    sendWS({
      type: "update_settings",
      ...state.lobby.settings,
    });
  }
}

elModeTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    if (!state.isHost) return;
    pushLobbySettings(tab.dataset.mode);
  });
});

[elSelMapShape, elSelWin, elSelMapSize, elSelAiCount, elSelAiDiff].forEach((el) => {
  el.addEventListener("change", () => pushLobbySettings());
});

document.getElementById("btnSaveName").onclick = () => {
  const clean = elPlayerNameInput.value.trim();
  if (clean) {
    state.myName = clean;
    localStorage.setItem(STORAGE_NAME_KEY, clean);
    sendWS({ type: "update_profile", name: clean, tribe_id: state.myTribe });
    showToast("Commander name saved!");
  }
};

elPlayerNameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("btnSaveName").click();
});

elBtnToggleReady.onclick = () => {
  const clean = elPlayerNameInput.value.trim();
  if (clean) {
    state.myName = clean;
    localStorage.setItem(STORAGE_NAME_KEY, clean);
  }
  sendWS({
    type: "update_profile",
    name: state.myName || "Commander",
    tribe_id: state.myTribe,
    ready: !state.isReady,
  });
};

elBtnStartMatch.onclick = () =>
  sendWS({
    type: "start_game",
    ...buildCurrentLocalLobbyProfile(),
  });
elBtnReturnLobbyTop.onclick = () => {
  const num = state.game?.match_number;
  sendWS({ type: "leave_to_lobby" });
  if (num) {
    showToast(`Match #${num} saved in Continue Mode — resume anytime!`);
  }
};
elBtnVictoryLobby.onclick = () => sendWS({ type: "leave_to_lobby" });
document.getElementById("btnDismissVictory").onclick = () => {
  state.victoryDismissed = true;
  elVictoryModal.classList.add("hidden");
};

function copyLanUrl() {
  if (state.transport === "online") {
    const shareTarget = state.lanUrl || `${DEFAULT_CLOUD_ORIGIN}/?room=${state.roomCode}`;
    navigator.clipboard?.writeText(shareTarget);
    showToast(`Copied Online Invite Link: ${shareTarget}`);
  } else {
    const ipToCopy = state.hostServerAddress || state.lanServerHost;
    if (!ipToCopy) {
      elLanServerIpInput?.focus();
      showToast("Enter the Host's Server IP Address below to connect!", "warn");
      return;
    }
    navigator.clipboard?.writeText(ipToCopy);
    showToast(`Copied Server IP for Same-Network Connectors: ${ipToCopy}`);
  }
  const hint = document.getElementById("copyHintText");
  if (hint) {
    hint.textContent = "✓ Copied to Clipboard!";
    setTimeout(() => (hint.textContent = "Tap to Copy"), 1800);
  }
}
document.getElementById("btnCopyLanLobby").onclick = copyLanUrl;

if (elBtnNetworkOnline) {
  elBtnNetworkOnline.onclick = () => {
    if (state.transport !== "online" || !state.connected) {
      switchToOnlineLobby();
    }
  };
}
if (elBtnNetworkOffline) {
  elBtnNetworkOffline.onclick = () => {
    if (state.transport !== "lan_ws") {
      const verified = sessionStorage.getItem(STORAGE_LAN_VERIFIED_HOST_KEY) || "";
      switchToOfflineLanLobby(verified);
    }
  };
}
if (elBtnSwitchOnlineFromGate) {
  elBtnSwitchOnlineFromGate.onclick = () => switchToOnlineLobby();
}
if (elBtnEstablishMainServerBar) {
  elBtnEstablishMainServerBar.onclick = () => establishAsMainServerHost();
}
if (elBtnEstablishMainServerGate) {
  elBtnEstablishMainServerGate.onclick = () => establishAsMainServerHost();
}
if (elBtnGetHostIp) {
  elBtnGetHostIp.onclick = () => detectHostIpNow({ silent: false });
}
if (elBtnDetectHostIpGate) {
  elBtnDetectHostIpGate.onclick = () => detectHostIpNow({ silent: false });
}
if (elGateConnectForm) {
  elGateConnectForm.addEventListener("submit", (e) => {
    e.preventDefault();
    state.lanRole = "connector";
    const entered = elGateLanIpInput?.value || "";
    if (elLanServerIpInput) elLanServerIpInput.value = entered;
    connectToManualLanServer(entered, elLanServerRoomInput?.value || "");
  });
}
if (elBtnCopyHostIp) {
  elBtnCopyHostIp.onclick = () => {
    const ip = state.hostServerAddress || state.lanServerHost;
    if (ip) {
      navigator.clipboard?.writeText(ip);
      showToast(`Copied Main Server Host IP: ${ip}`);
    }
  };
}
if (elLanConnectForm) {
  elLanConnectForm.addEventListener("submit", (e) => {
    e.preventDefault();
    state.lanRole = "connector";
    connectToManualLanServer(
      elLanServerIpInput?.value || "",
      elLanServerRoomInput?.value || ""
    );
  });
}
if (elBtnDisconnectLanServer) {
  elBtnDisconnectLanServer.onclick = () => {
    state.lanRole = "";
    disconnectFromLanServer();
  };
}
document.getElementById("btnCopyLanHud").onclick = copyLanUrl;

// ---------------- Separated Player Chat & Battle Logs ----------------
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function resetPlayerChat(history, scopeLabel = "Lobby Chat") {
  state.currentChatScope = scopeLabel;
  state.seenChatIds.clear();
  elChatHeaderTitle.textContent = scopeLabel;
  elChatMessages.innerHTML = "";
  if (!history.length) {
    elChatMessages.innerHTML = `<div id="emptyChatHint" class="empty-feed-hint">No messages in ${escapeHtml(
      scopeLabel
    )} yet!</div>`;
    return;
  }
  history.forEach((m) => appendChatMessage(m, false));
}

function appendChatMessage(m, isLive = false) {
  if (!m) return;
  if (m.id) {
    if (state.seenChatIds.has(m.id)) return;
    state.seenChatIds.add(m.id);
  }
  const hint = document.getElementById("emptyChatHint");
  if (hint) hint.remove();

  const div = document.createElement("div");
  div.className = "chat-item";
  const tribeBadge = m.tribe
    ? `<span class="ai-tag" style="margin-right:5px">${escapeHtml(m.tribe)}</span>`
    : "";
  div.innerHTML = `
    <span class="chat-time">${escapeHtml(m.ts)}</span>
    ${tribeBadge}<span class="chat-sender" style="color:${m.color || "#60a5fa"}">${escapeHtml(m.sender)}:</span>
    <span>${escapeHtml(m.text)}</span>
  `;
  elChatMessages.appendChild(div);
  elChatMessages.scrollTop = elChatMessages.scrollHeight;

  if (isLive && (!state.drawerOpen || state.activeDrawerTab !== "chat")) {
    state.unreadChat += 1;
    updateUnreadBadge();
  }
}

function resetBattleLogs(logs) {
  state.seenBattleLogIds.clear();
  elBattleLogMessages.innerHTML = "";
  battleEventCount = 0;
  if (!logs.length) {
    elBattleLogMessages.innerHTML =
      '<div id="emptyBattleHint" class="empty-feed-hint">Battle events will appear here...</div>';
    elBattleLogCount.textContent = "0";
    return;
  }
  logs.forEach(appendBattleLog);
}

function appendBattleLog(entry) {
  if (!entry) return;
  if (entry.id) {
    if (state.seenBattleLogIds.has(entry.id)) return;
    state.seenBattleLogIds.add(entry.id);
  }
  const hint = document.getElementById("emptyBattleHint");
  if (hint) hint.remove();

  battleEventCount += 1;
  elBattleLogCount.textContent = String(battleEventCount);

  const div = document.createElement("div");
  div.className = "battle-log-item";
  div.innerHTML = `<span class="chat-time">${escapeHtml(entry.ts)}</span> ${escapeHtml(entry.text)}`;
  elBattleLogMessages.appendChild(div);
  elBattleLogMessages.scrollTop = elBattleLogMessages.scrollHeight;
}

elChatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const txt = elChatInput.value.trim();
  if (!txt) return;
  sendWS({ type: "chat", text: txt });
  elChatInput.value = "";
});

// ---------------- Top HUD, Separate Score Section & Bottom Dock ----------------
function updateTopHudAndDock() {
  const g = state.game;
  if (!g) return;

  if (g.me) {
    const tribeName = state.catalog?.tribes[g.me.tribe_id]?.name || g.me.name;
    elMyColorDot.style.background = g.me.color;
    elMyColorDot.style.color = g.me.color;
    elMyTribeLabel.textContent = isMobileViewport()
      ? tribeName
      : `${g.me.name} (${tribeName})`;
    elHudStars.textContent = g.me.stars;
    elHudIncome.textContent = `+${g.me.income}`;
    elHudScore.textContent = g.me.score.toLocaleString();

    const myRankIdx = (g.leaderboard || []).findIndex((e) => e.id === g.me.id);
    elHudMyRank.textContent = myRankIdx >= 0 ? `#${myRankIdx + 1}` : "#—";

    const activeCount = (g.me.active_heroes || []).length;
    elHeroCountBadge.textContent = `${activeCount}/4`;
  } else {
    elMyColorDot.style.background = "#94a3b8";
    elMyTribeLabel.textContent = "Spectating";
    elHudStars.textContent = "—";
    elHudIncome.textContent = "";
    elHudScore.textContent = "—";
    elHudMyRank.textContent = "👁";
    elHeroCountBadge.textContent = "0/4";
  }

  elIncomeBarFill.style.width = `${Math.min(100, Math.round(g.income_progress * 100))}%`;
  const matchTag = g.match_number ? `#${g.match_number} • ` : "";
  const shapeShort = state.catalog?.map_shapes?.[g.map_shape]?.name || g.map_shape || "";
  elHudModeChip.textContent =
    matchTag +
    (g.mode === "pvp" ? "⚔️ PvP" : g.mode === "coop" ? "🤝 Co-op" : "👑 FFA") +
    (shapeShort ? ` • ${shapeShort}` : "");
}

function renderLeaderboard() {
  const g = state.game;
  if (!g) return;
  elCycleCounter.textContent = isMobileViewport()
    ? `🔄 ${g.cycle}`
    : `Cycle ${g.cycle}`;
  elLeaderboardList.innerHTML = "";

  g.leaderboard.forEach((entry, idx) => {
    const row = document.createElement("div");
    const isMe = g.me && entry.id === g.me.id;
    row.className = `lb-row ${isMe ? "me" : ""} ${!entry.alive ? "dead" : ""}`;
    const b = entry.breakdown || {};
    row.title = `Cities: ${b.cities || 0} | Territory: ${b.territory || 0} | Military: ${b.military || 0} | Science: ${b.science || 0} | Combat: ${b.combat || 0}`;
    row.innerHTML = `
      <span class="lb-rank">#${idx + 1}</span>
      <span class="dot" style="background:${entry.color};color:${entry.color}"></span>
      <div class="lb-info">
        <div class="lb-name">
          <span>${escapeHtml(entry.name)}</span>
          ${entry.is_ai ? '<span class="ai-tag">AI</span>' : ""}
        </div>
        <div class="lb-meta">${escapeHtml(entry.tribe_name)} • 🏰 ${entry.cities} • ⚔️ ${entry.kills}</div>
      </div>
      <div class="lb-score">${entry.score.toLocaleString()}</div>
    `;
    elLeaderboardList.appendChild(row);
  });
}

function renderVictoryModal(winner, leaderboard) {
  elVictoryModal.classList.remove("hidden");
  elVictoryTitle.textContent = winner.title;
  elVictoryReason.textContent = winner.reason;
  elVictoryScoreboard.innerHTML = "";

  leaderboard.forEach((entry, idx) => {
    const row = document.createElement("div");
    row.className = "lb-row";
    row.innerHTML = `
      <span class="lb-rank">#${idx + 1}</span>
      <span class="dot" style="background:${entry.color};color:${entry.color}"></span>
      <div class="lb-info">
        <div class="lb-name">${escapeHtml(entry.name)} <span style="color:#94a3b8;font-weight:500">(${escapeHtml(entry.tribe_name)})</span></div>
      </div>
      <div class="lb-score">${entry.score.toLocaleString()} pts</div>
    `;
    elVictoryScoreboard.appendChild(row);
  });
}

// ---------------- Client-Side Reachability & Target Preview ----------------
function areAlliedClient(fidA, fidB) {
  if (!fidA || !fidB || !state.game) return false;
  if (fidA === fidB) return true;
  if (state.game.mode === "coop") {
    const fa = state.game.factions[fidA];
    const fb = state.game.factions[fidB];
    if (fa && fb) return fa.is_ai === fb.is_ai;
  }
  return false;
}

function unitAtClient(gx, gy) {
  if (!state.game) return null;
  return state.game.units.find((u) => u.x === gx && u.y === gy) || null;
}

function cityAtClient(gx, gy) {
  if (!state.game) return null;
  return state.game.cities.find((c) => c.x === gx && c.y === gy) || null;
}

function computeValidMovesClient(unit) {
  const res = new Set();
  const g = state.game;
  if (!g || !g.me || unit.owner !== g.me.id || unit.cd_rem > 0.05) return res;

  const spec = getUnitSpecClient(unit);
  if (!spec) return res;

  const isFlying = Boolean(spec.flying) && !unit.embarked;
  const maxMp = unit.embarked ? 2.0 : Number(spec.move);
  const techs = new Set(g.me.techs);
  const hasClimbing = techs.has("climbing") || isFlying;
  const hasSailing = techs.has("sailing");

  const bestRem = new Map([[`${unit.x},${unit.y}`, maxMp]]);
  const queue = [[unit.x, unit.y, maxMp]];

  while (queue.length > 0) {
    const [cx, cy, rem] = queue.shift();
    if (rem <= 0.01) continue;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= g.size || ny >= g.size) continue;

        const tile = g.tiles[ny][nx];
        if (!tile || tile.t === "void" || tile.t === "chasm") continue;

        const occ = unitAtClient(nx, ny);
        if (occ && !areAlliedClient(unit.owner, occ.owner)) continue;

        if (tile.t === "mountain" && !hasClimbing) continue;
        if (tile.t === "water" && !hasSailing) continue;

        const fromTile = g.tiles[cy][cx];
        const fromWater = fromTile?.t === "water";
        const toWater = tile.t === "water";
        const stepOnRoad =
          (tile.rd || tile.t === "road" || tile.c) &&
          (fromTile?.rd || fromTile?.t === "road" || fromTile?.c);

        let newRem = rem - 1.0;
        if (fromWater !== toWater) {
          newRem = 0.0;
        } else if (stepOnRoad && !toWater) {
          newRem = rem - 0.5;
        } else if (
          (tile.t === "mountain" || tile.t === "forest" || tile.t === "swamp") &&
          !toWater &&
          !isFlying
        ) {
          newRem = 0.0;
        }

        let nearEnemy = false;
        for (let ey = ny - 1; ey <= ny + 1; ey++) {
          for (let ex = nx - 1; ex <= nx + 1; ex++) {
            const eu = unitAtClient(ex, ey);
            if (eu && !areAlliedClient(unit.owner, eu.owner)) nearEnemy = true;
          }
        }
        if (nearEnemy) newRem = 0.0;

        const key = `${nx},${ny}`;
        if (!bestRem.has(key) || newRem > bestRem.get(key) + 0.01) {
          bestRem.set(key, Math.max(0, newRem));
          if (!occ) res.add(key);
          if (newRem > 0.01) queue.push([nx, ny, newRem]);
        }
      }
    }
  }
  return res;
}

function computeValidTargetsClient(unit) {
  const g = state.game;
  if (!g || !g.me || unit.owner !== g.me.id || unit.cd_rem > 0.05) return [];
  const spec = getUnitSpecClient(unit);
  if (!spec) return [];
  const rng = unit.embarked ? 2 : spec.range;
  return g.units.filter((other) => {
    if (areAlliedClient(unit.owner, other.owner)) return false;
    const dist = Math.max(Math.abs(unit.x - other.x), Math.abs(unit.y - other.y));
    return dist <= rng;
  });
}

// ---------------- Selection & Bottom Action Strip ----------------
function refreshSelectionValidity() {
  if (!state.selection || !state.game) return;
  if (state.selection.unitId) {
    const u = state.game.units.find((item) => item.id === state.selection.unitId);
    if (u) {
      state.selection.x = u.x;
      state.selection.y = u.y;
    } else if (String(state.selection.unitId).startsWith("opt_")) {
      const replacement = unitAtClient(state.selection.x, state.selection.y);
      if (replacement) {
        state.selection.unitId = replacement.id;
      } else {
        state.selection.unitId = null;
        state.selection.mode = "tile";
      }
    } else {
      state.selection.unitId = null;
      state.selection.mode = "tile";
    }
  }
}

function renderBottomInspector() {
  const sel = state.selection;
  const g = state.game;
  if (!sel || !g || !g.tiles[sel.y] || !g.tiles[sel.y][sel.x] || g.tiles[sel.y][sel.x].t === "void") {
    elBottomInspector.classList.add("hidden");
    return;
  }

  const tile = g.tiles[sel.y][sel.x];
  const city = cityAtClient(sel.x, sel.y);
  const unit = sel.unitId
    ? g.units.find((u) => u.id === sel.unitId)
    : unitAtClient(sel.x, sel.y);

  elBottomInspector.classList.remove("hidden");
  elInspectorContent.innerHTML = "";

  const myId = g.me ? g.me.id : null;
  const myTribeId = g.me ? g.me.tribe_id : "solaris";
  const myStars = g.me ? g.me.stars : 0;
  const myTechs = new Set(g.me ? g.me.techs : []);

  // 1. UNIT / HERO MODE
  if (sel.mode === "unit" && unit) {
    const spec = getUnitSpecClient(unit);
    if (!spec) return;
    const ownerFac = g.factions[unit.owner];
    const unitTribeId = ownerFac ? ownerFac.tribe_id : "solaris";
    const isMine = unit.owner === myId;
    const ready = unit.cd_rem <= 0.05;
    const isHero = Boolean(unit.hero_id);
    const thumbSrc = unit.embarked
      ? `/static/assets/tribes/${unitTribeId}/units/boat.png`
      : isHero
      ? `/static/assets/heroes/${unit.hero_id}.png`
      : `/static/assets/tribes/${unitTribeId}/units/${unit.type}.png`;

    const titleText = isHero
      ? `🦸 ${spec.name} • ${spec.class_name}`
      : `${unit.veteran ? "★ " : ""}${spec.name}${unit.embarked ? " (Boat)" : ""}`;

    const liveAtk = unit.atk !== undefined ? unit.atk : spec.atk;
    const liveDef = unit.def !== undefined ? unit.def : spec.def;
    const baseAtk = unit.embarked ? 2.5 : spec.atk;
    const baseDef = unit.embarked ? 2.0 : spec.def;
    const atkBuffed = liveAtk > baseAtk + 0.01;
    const defBuffed = liveDef > baseDef + 0.01;

    const headerWrap = document.createElement("div");
    headerWrap.className = "insp-header-wrap";
    headerWrap.innerHTML = `
      <img class="insp-thumb" src="${thumbSrc}" alt="" />
      <div>
        <div class="insp-title">
          <span class="dot" style="background:${ownerFac?.color || "#fff"}"></span>
          <span>${escapeHtml(titleText)}</span>
          ${spec.flying && !unit.embarked ? '<span class="flying-badge">🕊️ FLY</span>' : ""}
        </div>
        <div class="insp-sub">
          ❤️ ${unit.hp}/${unit.max_hp} •
          ⚔️ <strong style="color:${atkBuffed ? "#4ade80" : "inherit"}">${liveAtk}</strong> •
          🛡️ <strong style="color:${defBuffed ? "#38bdf8" : "inherit"}">${liveDef}</strong> • ${
            ready ? '<strong style="color:#4ade80">⚡ Ready</strong>' : `⏳ ${unit.cd_rem.toFixed(1)}s`
          }
        </div>
      </div>
    `;
    elInspectorContent.appendChild(headerWrap);

    const actionsDiv = document.createElement("div");
    actionsDiv.className = "insp-actions";

    if (isMine) {
      // Hero Active Ability Button!
      if (isHero) {
        const abReady = (unit.ab_rem || 0) <= 0.05;
        const abSub = abReady
          ? "✨ Cast Now!"
          : `⏳ ${(unit.ab_rem || 0).toFixed(1)}s CD`;
        const abBtn = makeActionBtn(
          `✨ ${spec.ability_name}`,
          abSub,
          !abReady,
          false,
          null,
          () => {
            sendWS({ type: "action", action: "use_ability", unit_id: unit.id });
          },
          "ability-card"
        );
        abBtn.title = spec.ability_desc || "";
        actionsDiv.appendChild(abBtn);
      }

      if (city && !areAlliedClient(myId, city.owner)) {
        actionsDiv.appendChild(
          makeActionBtn("🏴 Capture City", "+Stars & Territory", !ready, true, null, () => {
            sendWS({ type: "action", action: "capture", unit_id: unit.id });
          })
        );
      }

      if (tile.ruin) {
        actionsDiv.appendChild(
          makeActionBtn("🏛️ Explore Ruin", "Ancient Reward", !ready, true, null, () => {
            sendWS({ type: "action", action: "explore_ruin", unit_id: unit.id });
          })
        );
      }

      if (unit.kills >= 3 && !unit.veteran) {
        actionsDiv.appendChild(
          makeActionBtn("⭐ Veteran", "+5 Max HP & Full Heal", false, true, null, () => {
            sendWS({ type: "action", action: "promote", unit_id: unit.id });
          })
        );
      }

      if (unit.hp < unit.max_hp) {
        const inFriendly = areAlliedClient(myId, tile.o);
        const healAmt = inFriendly && isHero ? 5 : inFriendly ? 4 : 2;
        actionsDiv.appendChild(
          makeActionBtn(`💚 Heal (+${healAmt} HP)`, "Uses Cooldown", !ready, false, null, () => {
            sendWS({ type: "action", action: "heal", unit_id: unit.id });
          })
        );
      }

      // Spirit Recycling (Disband character -> convert to Stars!)
      if (myTechs.has("free_spirit")) {
        const refund = Math.max(1, Math.floor((Number(spec.cost) + 1) / 2));
        actionsDiv.appendChild(
          makeActionBtn(
            "♻️ Convert to Stars",
            `Remove for +${refund}★`,
            false,
            false,
            null,
            () => {
              sendWS({ type: "action", action: "disband", unit_id: unit.id });
              state.selection = null;
            },
            "disband-card"
          )
        );
      }
    }

    if (city && city.owner === myId) {
      actionsDiv.appendChild(
        makeActionBtn(`🏰 ${city.name}`, `Lv.${city.level} City`, false, false, null, () => {
          state.selection = { x: city.x, y: city.y, unitId: null, mode: "city" };
          renderBottomInspector();
        })
      );
    } else if (tile.b === "hero_sanctum" && tile.o === myId) {
      actionsDiv.appendChild(
        makeActionBtn("🏛️ Hero Sanctum", "Summon Heroes", false, false, null, () => {
          state.selection = { x: sel.x, y: sel.y, unitId: null, mode: "tile" };
          renderBottomInspector();
        })
      );
    }

    elInspectorContent.appendChild(actionsDiv);
    return;
  }

  // 2. CITY MODE (Trains Regular Military Units Only — Heroes use separate Hero Sanctum!)
  if (city && (sel.mode === "city" || !unit)) {
    const isMyCity = city.owner === myId;
    const ownerFac = city.owner ? g.factions[city.owner] : null;
    const ownerName = ownerFac ? ownerFac.name : "Neutral Village";
    const cityImgUrl = ownerFac
      ? `/static/assets/tribes/${ownerFac.tribe_id}/city.png`
      : "/static/assets/props/village.png";
    const occupied = Boolean(unitAtClient(city.x, city.y));
    const linkInfo =
      !city.is_capital && city.connected
        ? ' • <strong style="color:#facc15">🔗 Linked (+1★/cycle)</strong>'
        : "";

    const headerWrap = document.createElement("div");
    headerWrap.className = "insp-header-wrap";
    headerWrap.innerHTML = `
      <img class="insp-thumb" src="${cityImgUrl}" alt="" />
      <div>
        <div class="insp-title">${city.is_capital ? "👑" : "🏰"} ${escapeHtml(city.name)} (Lv.${city.level})</div>
        <div class="insp-sub">${escapeHtml(ownerName)} • Pop ${city.pop}/${city.pop_needed} • Units ${city.unit_count}/${city.unit_cap}${linkInfo}</div>
      </div>
    `;
    elInspectorContent.appendChild(headerWrap);

    const actionsDiv = document.createElement("div");
    actionsDiv.className = "insp-actions";

    if (unit) {
      const uSpec = getUnitSpecClient(unit);
      actionsDiv.appendChild(
        makeActionBtn("🗡️ Select Unit", uSpec ? uSpec.name : "Unit", false, false, null, () => {
          state.selection = { x: unit.x, y: unit.y, unitId: unit.id, mode: "unit" };
          renderBottomInspector();
        })
      );
    }

    if (isMyCity && state.catalog) {
      Object.values(state.catalog.units)
        .filter((u) => u.trainable)
        .forEach((uSpec) => {
          const unlocked = !uSpec.req_tech || myTechs.has(uSpec.req_tech);
          if (!unlocked) return;
          const canTrain =
            !occupied && city.unit_count < city.unit_cap && myStars >= uSpec.cost;
          let subLabel = `★ ${uSpec.cost} • ${uSpec.atk}/${uSpec.def}`;
          if (occupied) subLabel = `★ ${uSpec.cost} (Occupied)`;
          else if (city.unit_count >= city.unit_cap) subLabel = "Cap Full";

          const iconSrc = `/static/assets/tribes/${myTribeId}/units/${uSpec.id}.png`;
          actionsDiv.appendChild(
            makeActionBtn(uSpec.name, subLabel, !canTrain, false, iconSrc, () => {
              sendWS({
                type: "action",
                action: "train",
                city_id: city.id,
                unit_type: uSpec.id,
              });
            })
          );
        });
    }

    elInspectorContent.appendChild(actionsDiv);
    return;
  }

  // 3A. DEDICATED HERO SANCTUM ESTABLISHMENT MODE
  if (tile.b === "hero_sanctum") {
    const isMySanctum = tile.o === myId;
    if (isMySanctum) {
      state.preferredSanctum = [sel.x, sel.y];
    }
    const ownerFac = tile.o ? g.factions[tile.o] : null;
    const headerWrap = document.createElement("div");
    headerWrap.className = "insp-header-wrap";
    headerWrap.innerHTML = `
      <div>
        <div class="insp-title">🏛️ Hero Sanctum Establishment</div>
        <div class="insp-sub">${escapeHtml(ownerFac ? ownerFac.name : "Realm")} • Produces 4 Unique Realm Heroes • (${sel.x}, ${sel.y})</div>
      </div>
    `;
    elInspectorContent.appendChild(headerWrap);

    const actionsDiv = document.createElement("div");
    actionsDiv.className = "insp-actions";

    if (unit) {
      const uSpec = getUnitSpecClient(unit);
      actionsDiv.appendChild(
        makeActionBtn("🗡️ Select Unit", uSpec ? uSpec.name : "Unit", false, false, null, () => {
          state.selection = { x: unit.x, y: unit.y, unitId: unit.id, mode: "unit" };
          renderBottomInspector();
        })
      );
    }

    if (isMySanctum && state.catalog) {
      const heroIds = state.catalog.tribes[myTribeId]?.heroes || [];
      const activeSet = new Set(g.me?.active_heroes || []);
      heroIds.forEach((hid) => {
        const h = state.catalog.heroes[hid];
        if (!h) return;
        const isActive = activeSet.has(hid);
        const canSummon = !isActive && myStars >= h.cost;
        const portrait = `/static/assets/heroes/${h.id}.png`;
        actionsDiv.appendChild(
          makeActionBtn(
            h.name,
            isActive ? "🟢 Active" : `★ ${h.cost} • ${h.class_name}`,
            isActive ? false : !canSummon,
            canSummon,
            portrait,
            () => {
              if (isActive) {
                const liveHero = g.units.find((u) => u.hero_id === hid && u.owner === myId);
                if (liveHero) {
                  renderer.centerOnGrid(liveHero.x, liveHero.y);
                  state.selection = {
                    x: liveHero.x,
                    y: liveHero.y,
                    unitId: liveHero.id,
                    mode: "unit",
                  };
                  renderBottomInspector();
                }
              } else {
                sendWS({
                  type: "action",
                  action: "summon_hero",
                  hero_id: h.id,
                  x: sel.x,
                  y: sel.y,
                });
              }
            },
            isActive ? "" : "ability-card"
          )
        );
      });

      actionsDiv.appendChild(
        makeActionBtn("📜 Pantheon Details", "Abilities & Lore", false, false, null, () =>
          openHeroModal([sel.x, sel.y])
        )
      );

      actionsDiv.appendChild(
        makeActionBtn(
          "💥 Destroy Sanctum",
          "Relocate (+2★)",
          false,
          false,
          null,
          () => {
            sendWS({
              type: "action",
              action: "destroy_sanctum",
              x: sel.x,
              y: sel.y,
            });
          },
          "disband-card"
        )
      );
    }

    elInspectorContent.appendChild(actionsDiv);
    return;
  }

  // 3B. TERRAIN / RESOURCE HARVEST / ROAD PAVING MODE
  const terrainNames = {
    field: "Grassland Field",
    forest: "Forest (+25% DEF)",
    mountain: "Mountain (+50% DEF)",
    water: "Coastal Waters",
    sand: "Sunscorched Dunes",
    swamp: "Mire Marsh (+15% DEF)",
    road: "Imperial Causeway (Fast Move)",
    chasm: "Magma Rift (Impassable)",
  };
  const resLabel = tile.b
    ? `Building: ${tile.b.replace("_", " ")}${tile.rd ? " • 🛤️ Road" : ""}`
    : tile.r
    ? `Resource: ${tile.r.toUpperCase()}${tile.rd ? " • 🛤️ Road" : ""}`
    : tile.ruin
    ? "Ancient Ruins"
    : tile.rd
    ? "🛤️ Imperial Road (2× Move)"
    : "Open Tile";
  const ownerNote = tile.o === myId ? " • Your Territory" : "";

  const headerWrap = document.createElement("div");
  headerWrap.className = "insp-header-wrap";
  headerWrap.innerHTML = `
    <div>
      <div class="insp-title">${terrainNames[tile.t] || tile.t}</div>
      <div class="insp-sub">${resLabel}${ownerNote} • (${sel.x}, ${sel.y})</div>
    </div>
  `;
  elInspectorContent.appendChild(headerWrap);

  const actionsDiv = document.createElement("div");
  actionsDiv.className = "insp-actions";

  // Build Imperial Road on passable land (connects Cities, merges borders & claims path resources!)
  const canPaveTerrain =
    (["field", "forest", "sand", "swamp"].includes(tile.t) ||
      (tile.t === "mountain" && myTechs.has("climbing"))) &&
    !tile.rd &&
    !tile.c &&
    (!tile.o || areAlliedClient(myId, tile.o));

  if (canPaveTerrain && g.me) {
    if (myTechs.has("roads")) {
      const affordRoad = myStars >= 2;
      actionsDiv.appendChild(
        makeActionBtn(
          "🛤️ Pave Road",
          "★ 2 • Merge Borders & Claim Path",
          !affordRoad,
          affordRoad,
          null,
          () => {
            sendWS({
              type: "action",
              action: "build_road",
              x: sel.x,
              y: sel.y,
            });
          }
        )
      );
    } else if (tile.o === myId) {
      actionsDiv.appendChild(
        makeActionBtn(
          "🔒 Pave Road",
          "Needs Imperial Roads",
          false,
          false,
          null,
          () => openTechModal("roads")
        )
      );
    }
  }

  if (tile.o === myId && !tile.b && !tile.ruin && state.catalog) {
    const landTerrains = ["field", "forest", "sand", "mountain", "swamp", "road"];
    Object.values(state.catalog.harvest_actions).forEach((act) => {
      if (act.req_resource && tile.r !== act.req_resource) return;
      if (act.req_terrain === "land") {
        if (!landTerrains.includes(tile.t)) return;
      } else if (act.req_terrain && tile.t !== act.req_terrain) {
        return;
      }

      const hasTech = myTechs.has(act.req_tech);
      const canAfford = myStars >= act.cost;
      const reqTechName = state.catalog.techs[act.req_tech]?.name || act.req_tech;
      const isSanctumAct = act.id === "build_sanctum";
      const mySanctums = g.me?.sanctums || [];

      if (isSanctumAct && hasTech && mySanctums.length >= 1) {
        const [sx, sy] = mySanctums[0];
        actionsDiv.appendChild(
          makeActionBtn(
            "🏛️ Sanctum (1/1 Max)",
            `Destroy (${sx},${sy}) first`,
            false,
            false,
            null,
            () => {
              renderer.centerOnGrid(sx, sy);
              state.selection = { x: sx, y: sy, unitId: null, mode: "tile" };
              renderBottomInspector();
              showToast("Destroy your existing Hero Sanctum first to place a new one!");
            }
          )
        );
        return;
      }

      const label = isSanctumAct ? "🏛️ Build Hero Sanctum" : act.name;
      const sub = isSanctumAct
        ? `★ ${act.cost} • Limit 1/1`
        : `★ ${act.cost} • +${act.pop} Pop`;

      if (hasTech) {
        actionsDiv.appendChild(
          makeActionBtn(
            label,
            sub,
            !canAfford,
            canAfford && !isSanctumAct,
            null,
            () => {
              sendWS({
                type: "action",
                action: "harvest",
                x: sel.x,
                y: sel.y,
                harvest_id: act.id,
              });
            },
            isSanctumAct ? "ability-card" : ""
          )
        );
      } else {
        actionsDiv.appendChild(
          makeActionBtn(
            `🔒 ${act.name}`,
            `Needs ${reqTechName}`,
            false,
            false,
            null,
            () => openTechModal(act.req_tech)
          )
        );
      }
    });
  }

  elInspectorContent.appendChild(actionsDiv);
}

function makeActionBtn(
  title,
  sub,
  disabled,
  highlight,
  iconUrl,
  onClick,
  extraClass = ""
) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `act-card ${highlight ? "highlight" : ""} ${extraClass}`.trim();
  btn.disabled = disabled;
  btn.innerHTML = `
    ${iconUrl ? `<img class="act-card-icon" src="${iconUrl}" alt="" />` : ""}
    <div class="act-card-text">
      <span class="act-name">${escapeHtml(title)}</span>
      <span class="act-cost">${escapeHtml(sub)}</span>
    </div>
  `;
  btn.onclick = onClick;
  return btn;
}

// ---------------- 4 Unique Realm Heroes Modal (Produced at Hero Sanctum!) ----------------
function pickSanctumForMe() {
  const g = state.game;
  if (!g || !g.me) return null;
  const sanctums = g.me.sanctums || [];
  if (!sanctums.length) return null;

  if (state.preferredSanctum) {
    const [px, py] = state.preferredSanctum;
    const match = sanctums.find(([sx, sy]) => sx === px && sy === py);
    if (match) return match;
  }
  return sanctums[0];
}

function openHeroModal(sanctumCoords = null) {
  if (!state.game || !state.catalog) return;
  if (sanctumCoords) state.preferredSanctum = sanctumCoords;
  elHeroModal.classList.remove("hidden");
  renderHeroModal();
}

function renderHeroModal() {
  const g = state.game;
  if (!g || !state.catalog) return;

  const myTribeId = g.me ? g.me.tribe_id : state.myTribe || "solaris";
  const tribeSpec = state.catalog.tribes[myTribeId];
  const heroIds = tribeSpec?.heroes || [];
  const activeSet = new Set(g.me ? g.me.active_heroes || [] : []);
  const myTechs = new Set(g.me ? g.me.techs || [] : []);
  const myStars = g.me ? g.me.stars : 0;
  const targetSanctum = pickSanctumForMe();
  const hasAscension = myTechs.has("ascension");
  const hasAtkBuff = myTechs.has("battlecraft");
  const hasDefBuff = myTechs.has("fortification");

  elHeroModalTitle.textContent = `🦸 ${tribeSpec?.name || "Realm"} Pantheon (4 Unique Heroes)`;
  elHeroModalStars.textContent = `${myStars}★`;

  // Hero Sanctum Status Banner
  if (g.me) {
    elHeroSanctumNotice.classList.remove("hidden");
    if (!myTechs.has("hero_sanctum") && !targetSanctum) {
      elHeroSanctumNotice.innerHTML = `
        <div>
          <strong style="color:#fde047">🔒 Hall of Legends Required</strong><br/>
          <span>Heroes are produced at a separate <strong>🏛️ Hero Sanctum</strong> establishment (not at Cities or Capitals). Unlock <strong>Hall of Legends</strong> in the Skill Tree first!</span>
        </div>
        <button id="btnJumpSanctumTech" type="button" class="secondary-btn">✨ Open Skill Tree</button>
      `;
      document.getElementById("btnJumpSanctumTech").onclick = () => {
        elHeroModal.classList.add("hidden");
        openTechModal("hero_sanctum");
      };
    } else if (!targetSanctum) {
      elHeroSanctumNotice.innerHTML = `
        <div>
          <strong style="color:#c084fc">🏗️ Build Your Hero Sanctum Establishment</strong><br/>
          <span><strong>Hall of Legends</strong> is unlocked! Tap any open land tile inside your territory to construct a <strong>🏛️ Hero Sanctum (★5)</strong>.</span>
        </div>
      `;
    } else {
      elHeroSanctumNotice.innerHTML = `
        <div>
          <strong style="color:#4ade80">🏛️ Hero Sanctum (1/1) Active at (${targetSanctum[0]}, ${targetSanctum[1]})</strong><br/>
          <span>Only 1 Sanctum can exist at a time. Destroy it first if you want to relocate it.</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="btnFocusSanctumTile" type="button" class="secondary-btn">📍 Locate</button>
          <button id="btnDestroySanctumModal" type="button" class="secondary-btn" style="border-color:#f87171;color:#fecaca">💥 Destroy (+2★)</button>
        </div>
      `;
      document.getElementById("btnFocusSanctumTile").onclick = () => {
        elHeroModal.classList.add("hidden");
        renderer.centerOnGrid(targetSanctum[0], targetSanctum[1]);
        state.selection = {
          x: targetSanctum[0],
          y: targetSanctum[1],
          unitId: null,
          mode: "tile",
        };
        renderBottomInspector();
      };
      document.getElementById("btnDestroySanctumModal").onclick = () => {
        sendWS({
          type: "action",
          action: "destroy_sanctum",
          x: targetSanctum[0],
          y: targetSanctum[1],
        });
      };
    }
  } else {
    elHeroSanctumNotice.classList.add("hidden");
  }

  elHeroCardsGrid.innerHTML = "";

  heroIds.forEach((hid) => {
    const h = state.catalog.heroes[hid];
    if (!h) return;
    const isActive = activeSet.has(hid);
    const liveUnit = isActive
      ? g.units.find((u) => u.hero_id === hid && u.owner === g.me?.id)
      : null;

    const shownHp = h.hp + (hasAscension ? 5 : 0);
    const shownAtk = Number((h.atk + (hasAtkBuff ? 0.6 : 0)).toFixed(1));
    const shownDef = Number((h.def + (hasDefBuff ? 0.6 : 0)).toFixed(1));
    const shownCd = Number((h.ability_cd * (hasAscension ? 0.8 : 1.0)).toFixed(1));

    const card = document.createElement("div");
    card.className = `hero-card ${isActive ? "active-on-map" : ""}`;
    card.innerHTML = `
      <div class="hero-card-top">
        <div class="hero-portrait-box" style="border-color:${h.aura}">
          <img src="/static/assets/heroes/${escapeHtml(h.id)}.png" alt="${escapeHtml(h.name)}" />
        </div>
        <div class="hero-meta">
          <div class="hero-name-row">
            <strong>${escapeHtml(h.name)}</strong>
            <span class="hero-class-badge">${escapeHtml(h.class_name)}</span>
            ${h.flying ? '<span class="flying-badge">🕊️ FLYING</span>' : ""}
          </div>
          <div class="hero-stats-line">
            ❤️ ${shownHp} HP • ⚔️ ${shownAtk} • 🛡️ ${shownDef} • 🥾 Move ${h.move} • 🎯 Rng ${h.range}
          </div>
        </div>
      </div>
      <div class="hero-ability-box">
        <strong>✨ ${escapeHtml(h.ability_name)} (${shownCd}s CD)</strong>
        <span>${escapeHtml(h.ability_desc)}</span>
      </div>
    `;

    const actionBtn = document.createElement("button");
    actionBtn.type = "button";

    if (!g.me) {
      actionBtn.className = "hero-summon-btn";
      actionBtn.disabled = true;
      actionBtn.textContent = "Spectating Match";
    } else if (isActive) {
      actionBtn.className = "hero-summon-btn locate-btn";
      actionBtn.textContent = `🟢 Active on Battlefield — Locate ${h.name}`;
      actionBtn.onclick = () => {
        elHeroModal.classList.add("hidden");
        if (liveUnit) {
          renderer.centerOnGrid(liveUnit.x, liveUnit.y);
          state.selection = {
            x: liveUnit.x,
            y: liveUnit.y,
            unitId: liveUnit.id,
            mode: "unit",
          };
          renderBottomInspector();
        }
      };
    } else if (!targetSanctum) {
      actionBtn.className = "hero-summon-btn";
      actionBtn.disabled = true;
      actionBtn.textContent = myTechs.has("hero_sanctum")
        ? `🏛️ Build Hero Sanctum First (Hero Cost: ★ ${h.cost})`
        : `🔒 Unlock Hall of Legends & Build Sanctum (★ ${h.cost})`;
    } else {
      const canAfford = myStars >= h.cost;
      actionBtn.className = "hero-summon-btn";
      actionBtn.disabled = !canAfford;
      actionBtn.textContent = canAfford
        ? `⚡ Summon at Hero Sanctum (★ ${h.cost})`
        : `Need ★ ${h.cost} Stars to Summon`;
      actionBtn.onclick = () => {
        sendWS({
          type: "action",
          action: "summon_hero",
          hero_id: h.id,
          x: targetSanctum[0],
          y: targetSanctum[1],
        });
        elHeroModal.classList.add("hidden");
      };
    }

    card.appendChild(actionBtn);
    elHeroCardsGrid.appendChild(card);
  });
}

document.getElementById("btnHeroesModal").onclick = () => openHeroModal();
document.getElementById("btnCloseHeroes").onclick = () => elHeroModal.classList.add("hidden");
elHeroModal.addEventListener("click", (e) => {
  if (e.target === elHeroModal) elHeroModal.classList.add("hidden");
});

// ---------------- Radial Constellation Skill Tree Modal ----------------
const SKILL_STAGE_W = 960;
const SKILL_STAGE_H = 620;
const SKILL_CX = 480;
const SKILL_CY = 310;
const TIER_ELLIPSE = {
  1: { rx: 142, ry: 96 },
  2: { rx: 258, ry: 178 },
  3: { rx: 374, ry: 256 },
};
const TIER_ELLIPSE_MOBILE = {
  1: { rx: 148, ry: 96 },
  2: { rx: 282, ry: 184 },
  3: { rx: 416, ry: 272 },
};

function getBranchAngleDeg(branchId) {
  const meta = state.catalog?.tech_branches?.[branchId];
  if (meta && typeof meta.angle === "number") return meta.angle;
  const fallback = {
    economy: -90,
    forest: -30,
    mobility: 30,
    mountain: 90,
    naval: 150,
    legends: 210,
  };
  return fallback[branchId] ?? 0;
}

function getSkillCoords(tech) {
  const deg = getBranchAngleDeg(tech.branch);
  const rad = (deg * Math.PI) / 180;
  const table = isMobileViewport() ? TIER_ELLIPSE_MOBILE : TIER_ELLIPSE;
  const radii = table[tech.tier] || table[1];
  return {
    x: SKILL_CX + Math.cos(rad) * radii.rx,
    y: SKILL_CY + Math.sin(rad) * radii.ry,
  };
}

function openTechModal(focusTechId = null) {
  if (!state.game || !state.catalog) return;
  if (focusTechId && state.catalog.techs[focusTechId]) {
    state.selectedSkillId = focusTechId;
  } else if (!state.selectedSkillId) {
    // Default selection: first available skill, or starting tech
    const myTechs = new Set(state.game.me?.techs || []);
    const firstAvail = Object.values(state.catalog.techs).find(
      (t) => !myTechs.has(t.id) && (!t.parent || myTechs.has(t.parent))
    );
    state.selectedSkillId = firstAvail ? firstAvail.id : "organization";
  }

  elTechModal.classList.remove("hidden");
  renderTechModal();

  // Center viewport on mobile screens
  requestAnimationFrame(() => {
    if (elSkillTreeViewport.scrollWidth > elSkillTreeViewport.clientWidth) {
      elSkillTreeViewport.scrollLeft =
        (elSkillTreeViewport.scrollWidth - elSkillTreeViewport.clientWidth) / 2;
    }
    if (elSkillTreeViewport.scrollHeight > elSkillTreeViewport.clientHeight) {
      elSkillTreeViewport.scrollTop =
        (elSkillTreeViewport.scrollHeight - elSkillTreeViewport.clientHeight) / 2;
    }
  });
}

function renderTechModal() {
  const g = state.game;
  if (!g || !state.catalog) return;

  const allTechs = Object.values(state.catalog.techs);
  const myTechs = new Set(g.me ? g.me.techs : []);
  const myStars = g.me ? g.me.stars : 0;
  const myTribeId = g.me ? g.me.tribe_id : state.myTribe || "solaris";
  const tribeName = state.catalog.tribes[myTribeId]?.name || "Realm";

  elTechModalStars.textContent = `${myStars}★`;
  elTechUnlockedCount.textContent = `${myTechs.size}/${allTechs.length}`;

  // 1. Build SVG Orbital Rings & Skill-Tree Connector Lines
  const posMap = new Map();
  allTechs.forEach((t) => posMap.set(t.id, getSkillCoords(t)));

  const ellipseTable = isMobileViewport() ? TIER_ELLIPSE_MOBILE : TIER_ELLIPSE;
  let svgHtml = "";
  [1, 2, 3].forEach((tier) => {
    const { rx, ry } = ellipseTable[tier];
    svgHtml += `<ellipse cx="${SKILL_CX}" cy="${SKILL_CY}" rx="${rx}" ry="${ry}" fill="none" stroke="rgba(148,163,184,0.12)" stroke-width="1.5" stroke-dasharray="5 6" />`;
  });

  allTechs.forEach((t) => {
    const to = posMap.get(t.id);
    const from = t.parent ? posMap.get(t.parent) : { x: SKILL_CX, y: SKILL_CY };
    const unlocked = myTechs.has(t.id);
    const parentMet = !t.parent || myTechs.has(t.parent);
    const branchColor = state.catalog.tech_branches?.[t.branch]?.color || "#60a5fa";

    let stroke = "rgba(71, 85, 105, 0.55)";
    let width = "2.5";
    let dash = 'stroke-dasharray="6 5"';
    if (unlocked) {
      stroke = branchColor;
      width = "4.5";
      dash = "";
    } else if (parentMet) {
      stroke = "#38bdf8";
      width = "3.4";
      dash = "";
    }

    svgHtml += `<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" ${dash} />`;
  });
  elSkillTreeSvg.innerHTML = svgHtml;

  // 2. Build Central Realm Core Hub + 18 Skill Nodes
  elSkillTreeNodesLayer.innerHTML = "";

  const core = document.createElement("div");
  core.className = "skill-core-hub";
  core.innerHTML = `
    <img src="/static/assets/tribes/${escapeHtml(myTribeId)}/city.png" alt="" />
    <span>${escapeHtml(tribeName)}</span>
  `;
  elSkillTreeNodesLayer.appendChild(core);

  allTechs.forEach((t) => {
    const coords = posMap.get(t.id);
    const unlocked = myTechs.has(t.id);
    const parentMet = !t.parent || myTechs.has(t.parent);
    const cost = g.me?.tech_costs?.[t.id] || 4 + t.tier;
    const affordable = parentMet && !unlocked && myStars >= cost;
    const isSelected = state.selectedSkillId === t.id;

    const node = document.createElement("button");
    node.type = "button";
    node.className = [
      "skill-node",
      unlocked ? "unlocked" : parentMet ? "available" : "locked",
      affordable ? "affordable" : "",
      isSelected ? "selected-node" : "",
    ]
      .filter(Boolean)
      .join(" ");

    node.style.left = `${((coords.x / SKILL_STAGE_W) * 100).toFixed(2)}%`;
    node.style.top = `${((coords.y / SKILL_STAGE_H) * 100).toFixed(2)}%`;

    const badgeText = unlocked ? "✓" : parentMet ? `★${cost}` : `🔒${cost}`;
    node.innerHTML = `
      <div class="skill-node-icon-row">
        <span class="skill-node-icon">${t.icon || "🔬"}</span>
        <span class="skill-node-cost">${badgeText}</span>
      </div>
      <div class="skill-node-title">${escapeHtml(t.name)}</div>
    `;

    node.onclick = () => {
      // If already selected and unlockable, second click unlocks immediately!
      if (state.selectedSkillId === t.id && !unlocked && parentMet && g.me) {
        if (myStars < cost) {
          showToast(`Need ${cost}★ Stars to unlock ${t.name}.`, "warn");
          return;
        }
        sendWS({ type: "action", action: "research", tech_id: t.id });
        return;
      }
      state.selectedSkillId = t.id;
      renderTechModal();
    };

    elSkillTreeNodesLayer.appendChild(node);
  });

  renderSkillDetailBar();
}

function renderSkillDetailBar() {
  const g = state.game;
  if (!g || !state.catalog) return;
  const tech =
    state.catalog.techs[state.selectedSkillId] ||
    Object.values(state.catalog.techs)[0];
  if (!tech) return;

  const myTechs = new Set(g.me ? g.me.techs : []);
  const myStars = g.me ? g.me.stars : 0;
  const unlocked = myTechs.has(tech.id);
  const parentMet = !tech.parent || myTechs.has(tech.parent);
  const parentName = tech.parent ? state.catalog.techs[tech.parent]?.name : null;
  const cost = g.me?.tech_costs?.[tech.id] || 4 + tech.tier;
  const branchMeta = state.catalog.tech_branches?.[tech.branch];

  const unlockPills = (tech.unlocks || [])
    .map((u) => `<span class="skill-unlock-pill">${escapeHtml(u)}</span>`)
    .join("");

  elSkillDetailBar.innerHTML = `
    <div class="skill-detail-info">
      <div class="skill-detail-emblem" style="border-color:${branchMeta?.color || "#60a5fa"}">
        ${tech.icon || "✨"}
      </div>
      <div>
        <div class="skill-detail-title">
          <span>${escapeHtml(tech.name)}</span>
          <span class="subtle-badge">Tier ${tech.tier} • ${escapeHtml(branchMeta?.name || tech.branch)}</span>
        </div>
        <div class="skill-detail-desc">${escapeHtml(tech.desc)}</div>
        <div class="skill-unlock-pills">${unlockPills}</div>
      </div>
    </div>
    <button id="btnResearchSelectedSkill" type="button" class="skill-research-cta ${unlocked ? "owned" : ""}"></button>
  `;

  const cta = document.getElementById("btnResearchSelectedSkill");
  if (!g.me) {
    cta.disabled = true;
    cta.textContent = "Spectating";
  } else if (unlocked) {
    cta.disabled = true;
    cta.textContent = "✓ Skill Unlocked";
  } else if (!parentMet) {
    cta.disabled = false;
    cta.textContent = `🔒 Select Prereq: ${parentName}`;
    cta.onclick = () => {
      state.selectedSkillId = tech.parent;
      renderTechModal();
    };
  } else if (myStars < cost) {
    cta.disabled = true;
    cta.textContent = `Need ★ ${cost} Stars (${myStars}★)`;
  } else {
    cta.disabled = false;
    cta.textContent = `⚡ Unlock Skill (★ ${cost})`;
    cta.onclick = () => {
      sendWS({ type: "action", action: "research", tech_id: tech.id });
    };
  }
}

document.getElementById("btnTechTree").onclick = () => openTechModal();
document.getElementById("btnCloseTech").onclick = () => elTechModal.classList.add("hidden");
elTechModal.addEventListener("click", (e) => {
  if (e.target === elTechModal) elTechModal.classList.add("hidden");
});

// ---------------- Camera, Multi-Touch Pinch-to-Zoom & Pan ----------------
function centerOnCapital() {
  const g = state.game;
  if (!g) return;
  let targetCity = null;
  if (g.me) {
    targetCity =
      g.cities.find((c) => c.owner === g.me.id && c.is_capital) ||
      g.cities.find((c) => c.owner === g.me.id);
  }
  if (!targetCity && g.cities.length) {
    targetCity = g.cities[0];
  }
  if (targetCity) {
    renderer.centerOnGrid(targetCity.x, targetCity.y);
  } else {
    renderer.centerOnGrid(Math.floor(g.size / 2), Math.floor(g.size / 2));
  }
}

document.getElementById("btnCenterHome").onclick = centerOnCapital;
document.getElementById("btnZoomIn").onclick = () => {
  renderer.zoom = Math.min(2.25, renderer.zoom * 1.18);
};
document.getElementById("btnZoomOut").onclick = () => {
  renderer.zoom = Math.max(0.4, renderer.zoom / 1.18);
};

const activePointers = new Map();
let gestureMoved = false;
let dragAnchorX = 0;
let dragAnchorY = 0;
let camAnchorX = 0;
let camAnchorY = 0;
let pinchStartDist = 0;
let pinchStartZoom = 1;

canvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  canvas.setPointerCapture?.(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 1) {
    gestureMoved = false;
    dragAnchorX = e.clientX;
    dragAnchorY = e.clientY;
    camAnchorX = renderer.camX;
    camAnchorY = renderer.camY;
  } else if (activePointers.size === 2) {
    gestureMoved = true;
    const pts = [...activePointers.values()];
    pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    pinchStartZoom = renderer.zoom;
  }
});

window.addEventListener("pointermove", (e) => {
  const g = state.game;
  if (g && e.pointerType === "mouse") {
    const { gx, gy } = renderer.screenToGrid(e.clientX, e.clientY);
    if (gx >= 0 && gy >= 0 && gx < g.size && gy < g.size) {
      renderer.hoveredTile = { gx, gy };
    } else {
      renderer.hoveredTile = null;
    }
  }

  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    if (pinchStartDist > 12) {
      const ratio = dist / pinchStartDist;
      renderer.zoom = Math.min(2.25, Math.max(0.38, pinchStartZoom * ratio));
    }
    return;
  }

  if (activePointers.size === 1) {
    const dx = e.clientX - dragAnchorX;
    const dy = e.clientY - dragAnchorY;
    const threshold = e.pointerType === "touch" ? 9 : 6;
    if (Math.hypot(dx, dy) > threshold) {
      gestureMoved = true;
      renderer.camX = camAnchorX - dx / renderer.zoom;
      renderer.camY = camAnchorY - dy / renderer.zoom;
    }
  }
});

function handlePointerEnd(e) {
  if (!activePointers.has(e.pointerId)) return;
  const wasSingleTap = activePointers.size === 1 && !gestureMoved;
  activePointers.delete(e.pointerId);

  if (activePointers.size === 1) {
    const rem = [...activePointers.values()][0];
    dragAnchorX = rem.x;
    dragAnchorY = rem.y;
    camAnchorX = renderer.camX;
    camAnchorY = renderer.camY;
  }

  if (wasSingleTap && e.target === canvas) {
    handleCanvasClick(e.clientX, e.clientY);
  }
}

window.addEventListener("pointerup", handlePointerEnd);
window.addEventListener("pointercancel", handlePointerEnd);

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    renderer.zoom = Math.min(2.25, Math.max(0.38, renderer.zoom * factor));
  },
  { passive: false }
);

function handleCanvasClick(clientX, clientY) {
  const g = state.game;
  if (!g) return;

  const { gx, gy } = renderer.screenToGrid(clientX, clientY);
  if (gx < 0 || gy < 0 || gx >= g.size || gy >= g.size) {
    state.selection = null;
    renderBottomInspector();
    return;
  }

  const tile = g.tiles[gy][gx];
  if (!tile || tile.t === "void") {
    state.selection = null;
    renderBottomInspector();
    return;
  }

  const myId = g.me ? g.me.id : null;
  const activeUnit =
    state.selection && state.selection.mode === "unit" && state.selection.unitId
      ? g.units.find((u) => u.id === state.selection.unitId)
      : null;

  if (activeUnit && activeUnit.owner === myId && activeUnit.cd_rem <= 0.05) {
    const clickedEnemy = unitAtClient(gx, gy);
    if (clickedEnemy && !areAlliedClient(myId, clickedEnemy.owner)) {
      const targets = computeValidTargetsClient(activeUnit);
      if (targets.some((t) => t.id === clickedEnemy.id)) {
        sendWS({
          type: "action",
          action: "attack",
          unit_id: activeUnit.id,
          target_id: clickedEnemy.id,
        });
        return;
      }
    }

    const validMoves = computeValidMovesClient(activeUnit);
    if (validMoves.has(`${gx},${gy}`)) {
      sendWS({
        type: "action",
        action: "move",
        unit_id: activeUnit.id,
        x: gx,
        y: gy,
      });
      return;
    }
  }

  const clickedUnit = unitAtClient(gx, gy);
  const clickedCity = cityAtClient(gx, gy);

  if (
    state.selection &&
    state.selection.x === gx &&
    state.selection.y === gy &&
    clickedUnit &&
    clickedCity
  ) {
    if (state.selection.mode === "unit") {
      state.selection = { x: gx, y: gy, unitId: null, mode: "city" };
    } else {
      state.selection = { x: gx, y: gy, unitId: clickedUnit.id, mode: "unit" };
    }
    renderBottomInspector();
    return;
  }

  if (clickedUnit) {
    state.selection = { x: gx, y: gy, unitId: clickedUnit.id, mode: "unit" };
  } else if (clickedCity) {
    state.selection = { x: gx, y: gy, unitId: null, mode: "city" };
  } else {
    state.selection = { x: gx, y: gy, unitId: null, mode: "tile" };
  }
  renderBottomInspector();
}

// Keyboard shortcuts
const keysDown = new Set();
window.addEventListener("keydown", (e) => {
  if (
    document.activeElement &&
    ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)
  ) {
    if (e.key === "Escape") document.activeElement.blur();
    return;
  }

  if (e.key === "t" || e.key === "T") {
    if (elTechModal.classList.contains("hidden")) openTechModal();
    else elTechModal.classList.add("hidden");
  } else if (e.key === "h" || e.key === "H") {
    if (elHeroModal.classList.contains("hidden")) openHeroModal();
    else elHeroModal.classList.add("hidden");
  } else if (e.key === "c" || e.key === "C" || e.key === " ") {
    centerOnCapital();
  } else if (e.key === "Escape") {
    elTechModal.classList.add("hidden");
    elHeroModal.classList.add("hidden");
    setDrawerOpen(false);
    state.selection = null;
    renderBottomInspector();
  } else if (e.key === "Enter" && state.game && !isMobileViewport()) {
    setDrawerTab("chat");
    setDrawerOpen(true);
    elChatInput.focus();
  } else {
    keysDown.add(e.key.toLowerCase());
  }
});

window.addEventListener("keyup", (e) => {
  keysDown.delete(e.key.toLowerCase());
});

// ---------------- Main 60 FPS Render Loop ----------------
let lastFrame = performance.now();
let inspectorTimerAccum = 0;

function loop(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  const panSpeed = (440 * dt) / renderer.zoom;
  if (keysDown.has("w") || keysDown.has("arrowup")) renderer.camY -= panSpeed;
  if (keysDown.has("s") || keysDown.has("arrowdown")) renderer.camY += panSpeed;
  if (keysDown.has("a") || keysDown.has("arrowleft")) renderer.camX -= panSpeed;
  if (keysDown.has("d") || keysDown.has("arrowright")) renderer.camX += panSpeed;

  let validMoves = null;
  let validTargets = null;
  if (state.game) {
    if (state.transport === "online" && state.game.status === "playing") {
      const interval = state.game.income_interval || 8.0;
      state.game.income_progress = Math.min(
        0.99,
        (state.game.income_progress || 0) + dt / interval
      );
      elIncomeBarFill.style.width = `${Math.round(state.game.income_progress * 100)}%`;
    }
    let selectedStateChanged = false;
    const selId = state.selection && state.selection.unitId;
    for (const u of state.game.units) {
      if (u.cd_rem > 0) {
        const prev = u.cd_rem;
        u.cd_rem = Math.max(0, u.cd_rem - dt);
        if (u.id === selId && prev > 0.05 && u.cd_rem <= 0.05) {
          selectedStateChanged = true;
        }
      }
      if (u.ab_rem > 0) {
        const prevAb = u.ab_rem;
        u.ab_rem = Math.max(0, u.ab_rem - dt);
        if (u.id === selId && prevAb > 0.05 && u.ab_rem <= 0.05) {
          selectedStateChanged = true;
        }
      }
    }

    inspectorTimerAccum += dt;
    if (
      selectedStateChanged ||
      (selId && inspectorTimerAccum >= 0.25 && state.selection?.mode === "unit")
    ) {
      inspectorTimerAccum = 0;
      renderBottomInspector();
    }

    if (state.selection && state.selection.mode === "unit" && state.selection.unitId) {
      const selU = state.game.units.find((u) => u.id === state.selection.unitId);
      if (selU) {
        validMoves = computeValidMovesClient(selU);
        validTargets = computeValidTargetsClient(selU);
      }
    }
  }

  renderer.render(dt, state.game, state.selection, validMoves, validTargets);
  requestAnimationFrame(loop);
}

bootConnection();
requestAnimationFrame(loop);
