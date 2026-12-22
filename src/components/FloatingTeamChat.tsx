import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  MessageSquare,
  Send,
  X,
  Building2,
  Briefcase,
  Mail,
  Clock,
  LogIn,
  ChevronDown,
  ChevronLeft,
  User as UserIcon,
  Pencil,
  Trash2,
  Check,
  Ban,
  Maximize2,
  Minimize2,
  Users,
  Lock,
  Search,
  Plus,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ChatSenderProfile, TeamChatMessage } from "../types";
import {
  GENERAL_CONVERSATION_ID,
  MAX_CHAT_TEXT_LENGTH,
  canEditChatMessage,
  deleteChatMessageForEveryoneWithFallback,
  deleteChatMessageForMeWithFallback,
  editTeamChatMessageWithFallback,
  fetchTeamChatWithFallback,
  getDeletedForEveryoneText,
  getDmConversationId,
  getDmPeerEmail,
  getMessageConversationId,
  getMessageCreatedMs,
  getRemainingEditMs,
  isDirectMessage,
  readLocalHiddenIds,
  sendTeamChatMessageWithFallback,
  subscribeToTeamChatLive,
} from "../utils/chatStore";
import { getAvatarColorHex, getInitials } from "../utils/avatar";

interface AvatarButtonProps {
  name: string;
  nickname?: string;
  picture?: string;
  email: string;
  sizeClass?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  title?: string;
}

const ChatAvatar: React.FC<AvatarButtonProps> = ({
  name,
  nickname,
  picture,
  email,
  sizeClass = "w-7 h-7",
  onClick,
  active = false,
  title,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [picture]);

  const label = nickname || name || email || "Employee";
  const showImage = Boolean(picture && picture.trim() && !imgFailed);
  const bgHex = getAvatarColorHex(email || name);

  const inner = showImage ? (
    <img
      src={picture}
      alt={label}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className="w-full h-full object-cover"
    />
  ) : (
    <span
      className="w-full h-full flex items-center justify-center text-[10px] font-bold select-none"
      style={{ backgroundColor: bgHex, color: "#ffffff" }}
    >
      {getInitials(name || nickname || email)}
    </span>
  );

  if (!onClick) {
    return (
      <div
        className={`${sizeClass} rounded-sm overflow-hidden border border-slate-700 shrink-0 flex items-center justify-center bg-slate-800`}
      >
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title={title || `View sender info for ${label}`}
      aria-label={`View sender info for ${label}`}
      className={`${sizeClass} rounded-sm overflow-hidden border shrink-0 flex items-center justify-center bg-slate-800 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active
          ? "border-sky-400 ring-2 ring-sky-500/40 scale-105"
          : "border-slate-700 hover:border-sky-400 hover:scale-105"
      }`}
    >
      {inner}
    </button>
  );
};

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatFullTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatRemainingWindow(ms: number): string {
  if (ms <= 0) return "Expired";
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 1) return `${mins}m left`;
  return `${secs}s left`;
}

interface ContextMenuState {
  messageId: string;
  x: number;
  y: number;
}

interface ConversationSummary {
  conversationId: string;
  peerEmail: string;
  profile: ChatSenderProfile;
  lastMessage: TeamChatMessage;
  unread: number;
}

export const FloatingTeamChat: React.FC = () => {
  const { user, firebaseUser, openSignInModal } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ChatSenderProfile>>({});
  const [hiddenIds, setHiddenIds] = useState<string[]>(() =>
    readLocalHiddenIds(user?.email)
  );
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  // Conversation routing state
  const [activeConvId, setActiveConvId] = useState<string>(GENERAL_CONVERSATION_ID);
  const [activePeerEmail, setActivePeerEmail] = useState<string | null>(null);
  const [compactTab, setCompactTab] = useState<"general" | "direct">("general");
  const [showNewDmPicker, setShowNewDmPicker] = useState(false);
  const [dmSearch, setDmSearch] = useState("");
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [unreadByConv, setUnreadByConv] = useState<Record<string, number>>({});

  // Sender popover, right-click context menu, edit & delete dialog states
  const [selectedSenderMsgId, setSelectedSenderMsgId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string>("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [deleteTargetMsgId, setDeleteTargetMsgId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef<boolean>(false);

  const isOpenRef = useRef<boolean>(isOpen);
  isOpenRef.current = isOpen;
  const activeConvIdRef = useRef<string>(activeConvId);
  activeConvIdRef.current = activeConvId;
  const compactTabRef = useRef<"general" | "direct">(compactTab);
  compactTabRef.current = compactTab;
  const isExpandedRef = useRef<boolean>(isExpanded);
  isExpandedRef.current = isExpanded;
  const userEmailRef = useRef<string>(user?.email?.toLowerCase() || "");

  const isFirebaseAuthenticated = Boolean(firebaseUser);
  const userEmail = user?.email?.toLowerCase() || "";
  userEmailRef.current = userEmail;

  const hiddenIdSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);

  const allVisibleMessages = useMemo(
    () => messages.filter((m) => !hiddenIdSet.has(m.id)),
    [messages, hiddenIdSet]
  );

  // Reset private DM view and per-user states when signed-in account changes
  useEffect(() => {
    setHiddenIds(readLocalHiddenIds(userEmail));
    setContextMenu(null);
    setEditingMsgId(null);
    setDeleteTargetMsgId(null);
    setSelectedSenderMsgId(null);
    setUnreadByConv({});
    setShowNewDmPicker(false);
    setDmSearch("");
    if (!userEmail) {
      setActiveConvId(GENERAL_CONVERSATION_ID);
      setActivePeerEmail(null);
      setCompactTab("general");
    } else if (activePeerEmail && activePeerEmail.toLowerCase() === userEmail) {
      setActiveConvId(GENERAL_CONVERSATION_ID);
      setActivePeerEmail(null);
      setCompactTab("general");
    }
    initializedRef.current = false;
  }, [userEmail]);

  const resolveProfileByEmail = (email: string, fallbackMsg?: TeamChatMessage): ChatSenderProfile => {
    const key = email.trim().toLowerCase();
    const live = profiles[key];
    const isSelf = Boolean(user && userEmail === key);

    const name =
      (isSelf ? user?.name : live?.name) ||
      (fallbackMsg?.senderEmail.toLowerCase() === key ? fallbackMsg.senderName : "") ||
      key.split("@")[0] ||
      "Employee";
    const nickname = isSelf
      ? user?.nickname || ""
      : live?.nickname ||
        (fallbackMsg?.senderEmail.toLowerCase() === key ? fallbackMsg.senderNickname || "" : "");
    const picture =
      (isSelf ? user?.picture : live?.picture) ||
      (fallbackMsg?.senderEmail.toLowerCase() === key ? fallbackMsg.senderPicture || "" : "");
    const branchName =
      (isSelf ? user?.branchName : live?.branchName) ||
      (fallbackMsg?.senderEmail.toLowerCase() === key ? fallbackMsg.senderBranchName : "") ||
      "GELV INC Advertising";
    const branchCode =
      (isSelf ? user?.branchCode : live?.branchCode) ||
      (fallbackMsg?.senderEmail.toLowerCase() === key ? fallbackMsg.senderBranchCode : "") ||
      "GELV-01";
    const role =
      (isSelf ? user?.role : live?.role) ||
      (fallbackMsg?.senderEmail.toLowerCase() === key ? fallbackMsg.senderRole : "") ||
      "Employee";

    return {
      email: key,
      name,
      ...(nickname ? { nickname } : {}),
      ...(picture ? { picture } : {}),
      branchName,
      branchCode,
      role,
      updatedAt: live?.updatedAt || fallbackMsg?.createdAt || "",
    };
  };

  // Resolve latest sender profile info for a message
  const resolveSender = (msg: TeamChatMessage) => {
    const emailKey = (msg.senderEmail || "").toLowerCase();
    const profile = resolveProfileByEmail(emailKey, msg);
    const isSelf = Boolean(user && emailKey && userEmail === emailKey);
    const nickname = (profile.nickname || "").trim();
    return {
      isSelf,
      name: profile.name,
      nickname,
      picture: profile.picture || "",
      email: msg.senderEmail,
      branchName: profile.branchName || "GELV INC Advertising",
      branchCode: profile.branchCode || "GELV-01",
      role: profile.role || "Employee",
      displayLabel: nickname || profile.name,
    };
  };

  // General chat last message
  const lastGeneralMessage = useMemo(() => {
    const gens = allVisibleMessages.filter((m) => !isDirectMessage(m));
    return gens.length > 0 ? gens[gens.length - 1] : null;
  }, [allVisibleMessages]);

  // Direct message conversation summaries
  const dmConversations = useMemo<ConversationSummary[]>(() => {
    if (!userEmail) return [];
    const byConv = new Map<string, { peerEmail: string; lastMessage: TeamChatMessage }>();

    for (const msg of allVisibleMessages) {
      if (!isDirectMessage(msg)) continue;
      const peerEmail = getDmPeerEmail(msg, userEmail);
      if (!peerEmail || peerEmail === userEmail) continue;
      const convId = getMessageConversationId(msg);
      const prev = byConv.get(convId);
      if (!prev || getMessageCreatedMs(msg) >= getMessageCreatedMs(prev.lastMessage)) {
        byConv.set(convId, { peerEmail, lastMessage: msg });
      }
    }

    const list: ConversationSummary[] = [];
    for (const [conversationId, info] of byConv.entries()) {
      list.push({
        conversationId,
        peerEmail: info.peerEmail,
        profile: resolveProfileByEmail(info.peerEmail, info.lastMessage),
        lastMessage: info.lastMessage,
        unread: unreadByConv[conversationId] || 0,
      });
    }

    return list.sort(
      (a, b) => getMessageCreatedMs(b.lastMessage) - getMessageCreatedMs(a.lastMessage)
    );
  }, [allVisibleMessages, userEmail, profiles, unreadByConv, user]);

  // Colleagues available to start a new DM with
  const availableColleagues = useMemo(() => {
    if (!userEmail) return [];
    const q = dmSearch.trim().toLowerCase();
    const list: ChatSenderProfile[] = [];
    for (const [key, prof] of Object.entries(profiles)) {
      const email = key.toLowerCase();
      if (!email || email === userEmail) continue;
      const resolved = resolveProfileByEmail(email);
      if (q) {
        const hay = `${resolved.name} ${resolved.nickname || ""} ${resolved.email} ${resolved.branchName || ""} ${resolved.branchCode || ""} ${resolved.role || ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      list.push(resolved);
    }
    return list.sort((a, b) => (a.nickname || a.name).localeCompare(b.nickname || b.name));
  }, [profiles, userEmail, dmSearch, user]);

  // Active conversation messages
  const visibleMessages = useMemo(() => {
    if (activeConvId === GENERAL_CONVERSATION_ID) {
      return allVisibleMessages.filter((m) => !isDirectMessage(m));
    }
    return allVisibleMessages.filter((m) => getMessageConversationId(m) === activeConvId);
  }, [allVisibleMessages, activeConvId]);

  const activePeerProfile = useMemo(() => {
    if (activeConvId === GENERAL_CONVERSATION_ID || !activePeerEmail) return null;
    return resolveProfileByEmail(activePeerEmail);
  }, [activeConvId, activePeerEmail, profiles, user]);

  const generalUnread = unreadByConv[GENERAL_CONVERSATION_ID] || 0;
  const totalDmUnread = useMemo(() => {
    let sum = 0;
    for (const [convId, count] of Object.entries(unreadByConv)) {
      if (convId !== GENERAL_CONVERSATION_ID) sum += Number(count) || 0;
    }
    return sum;
  }, [unreadByConv]);
  const totalUnreadCount = generalUnread + totalDmUnread;

  // Load initial chat messages & subscribe to live updates
  useEffect(() => {
    let active = true;

    fetchTeamChatWithFallback(userEmail || null).then(
      ({ messages: initialMsgs, profiles: initialProfiles, hiddenIds: initialHidden }) => {
        if (!active) return;
        setMessages(initialMsgs);
        setProfiles(initialProfiles);
        if (userEmail) {
          setHiddenIds((prev) => Array.from(new Set([...prev, ...initialHidden])));
        }
        seenIdsRef.current = new Set(initialMsgs.map((m) => m.id));
        initializedRef.current = true;
      }
    );

    const unsubscribe = subscribeToTeamChatLive({
      isFirebaseAuthenticated,
      userEmail: userEmail || null,
      onConnectionChange: (connected) => {
        if (active) setIsConnected(connected);
      },
      onUpdate: ({ messages: nextMsgs, profiles: nextProfiles }) => {
        if (!active) return;
        setMessages(nextMsgs);
        setProfiles(nextProfiles);

        if (!initializedRef.current) {
          seenIdsRef.current = new Set(nextMsgs.map((m) => m.id));
          initializedRef.current = true;
          return;
        }

        const currentEmail = userEmailRef.current;
        const currentHidden = new Set(readLocalHiddenIds(currentEmail));
        const newCounts: Record<string, number> = {};

        for (const m of nextMsgs) {
          if (seenIdsRef.current.has(m.id)) continue;
          seenIdsRef.current.add(m.id);
          if (currentHidden.has(m.id)) continue;
          if (currentEmail && (m.senderEmail || "").toLowerCase() === currentEmail) continue;

          const convId = getMessageConversationId(m);
          const isViewingThisConv =
            isOpenRef.current &&
            activeConvIdRef.current === convId &&
            (isExpandedRef.current ||
              (convId === GENERAL_CONVERSATION_ID
                ? compactTabRef.current === "general"
                : compactTabRef.current === "direct"));

          if (!isViewingThisConv) {
            newCounts[convId] = (newCounts[convId] || 0) + 1;
          }
        }

        if (Object.keys(newCounts).length > 0) {
          setUnreadByConv((prev) => {
            const next = { ...prev };
            for (const [cid, inc] of Object.entries(newCounts)) {
              next[cid] = (next[cid] || 0) + inc;
            }
            return next;
          });
        }
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isFirebaseAuthenticated, userEmail]);

  // Clear unread count for active conversation and scroll to bottom when opened or switched
  useEffect(() => {
    if (isOpen) {
      const viewingThread =
        isExpanded ||
        (activeConvId === GENERAL_CONVERSATION_ID
          ? compactTab === "general"
          : compactTab === "direct" && Boolean(activePeerEmail));

      if (viewingThread) {
        setUnreadByConv((prev) => {
          if (!prev[activeConvId]) return prev;
          const next = { ...prev };
          delete next[activeConvId];
          return next;
        });
        requestAnimationFrame(() => {
          listEndRef.current?.scrollIntoView({ behavior: "auto" });
        });
        if (user) {
          setTimeout(() => inputRef.current?.focus(), 60);
        }
      }
    } else {
      setSelectedSenderMsgId(null);
      setContextMenu(null);
      setDeleteTargetMsgId(null);
      setEditingMsgId(null);
      setShowNewDmPicker(false);
    }
  }, [isOpen, isExpanded, activeConvId, activePeerEmail, compactTab, user]);

  // Auto-scroll when new messages arrive in active conversation
  useEffect(() => {
    if (!isOpen || editingMsgId) return;
    const container = listContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceFromBottom < 140) {
      listEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [visibleMessages.length, isOpen, editingMsgId]);

  // Focus inline edit input when entering edit mode
  useEffect(() => {
    if (editingMsgId) {
      setTimeout(() => editInputRef.current?.focus(), 40);
    }
  }, [editingMsgId]);

  // Close menus/cards/modals/fullscreen on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (contextMenu) {
          setContextMenu(null);
        } else if (deleteTargetMsgId) {
          setDeleteTargetMsgId(null);
        } else if (editingMsgId) {
          setEditingMsgId(null);
          setEditingText("");
        } else if (selectedSenderMsgId) {
          setSelectedSenderMsgId(null);
        } else if (showNewDmPicker) {
          setShowNewDmPicker(false);
          setDmSearch("");
        } else if (isExpanded) {
          setIsExpanded(false);
        } else {
          setIsOpen(false);
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, isExpanded, contextMenu, deleteTargetMsgId, editingMsgId, selectedSenderMsgId, showNewDmPicker]);

  const openGeneralChat = () => {
    setActiveConvId(GENERAL_CONVERSATION_ID);
    setActivePeerEmail(null);
    setCompactTab("general");
    setShowNewDmPicker(false);
    setSelectedSenderMsgId(null);
    setContextMenu(null);
    setEditingMsgId(null);
    setErrorMsg(null);
    setMobileShowThread(true);
    setUnreadByConv((prev) => {
      if (!prev[GENERAL_CONVERSATION_ID]) return prev;
      const next = { ...prev };
      delete next[GENERAL_CONVERSATION_ID];
      return next;
    });
  };

  const openDirectChat = (peerEmail: string) => {
    const cleanPeer = peerEmail.trim().toLowerCase();
    if (!userEmail || !cleanPeer || cleanPeer === userEmail) return;
    const convId = getDmConversationId(userEmail, cleanPeer);
    setActiveConvId(convId);
    setActivePeerEmail(cleanPeer);
    setCompactTab("direct");
    setShowNewDmPicker(false);
    setDmSearch("");
    setSelectedSenderMsgId(null);
    setContextMenu(null);
    setEditingMsgId(null);
    setErrorMsg(null);
    setMobileShowThread(true);
    setUnreadByConv((prev) => {
      if (!prev[convId]) return prev;
      const next = { ...prev };
      delete next[convId];
      return next;
    });
  };

  const selectedSenderData = useMemo(() => {
    if (!selectedSenderMsgId) return null;
    const found = visibleMessages.find((m) => m.id === selectedSenderMsgId);
    if (!found) return null;
    return {
      msg: found,
      sender: resolveSender(found),
    };
  }, [selectedSenderMsgId, visibleMessages, profiles, user]);

  const contextMenuMsg = useMemo(() => {
    if (!contextMenu) return null;
    return visibleMessages.find((m) => m.id === contextMenu.messageId) || null;
  }, [contextMenu, visibleMessages]);

  const deleteTargetMsg = useMemo(() => {
    if (!deleteTargetMsgId) return null;
    return visibleMessages.find((m) => m.id === deleteTargetMsgId) || null;
  }, [deleteTargetMsgId, visibleMessages]);

  const handleOpenContextMenu = (e: React.MouseEvent, msg: TeamChatMessage) => {
    if (!user) return;
    e.preventDefault();
    e.stopPropagation();

    const panelRect = panelRef.current?.getBoundingClientRect();
    const menuWidth = 178;
    const menuHeight = 104;

    let x = 16;
    let y = 80;
    if (panelRect) {
      x = e.clientX - panelRect.left;
      y = e.clientY - panelRect.top;
      if (x + menuWidth > panelRect.width - 8) {
        x = Math.max(8, panelRect.width - menuWidth - 8);
      }
      if (y + menuHeight > panelRect.height - 8) {
        y = Math.max(52, panelRect.height - menuHeight - 8);
      }
    }

    setSelectedSenderMsgId(null);
    setDeleteTargetMsgId(null);
    setContextMenu({ messageId: msg.id, x, y });
  };

  const handleStartEdit = (msg: TeamChatMessage) => {
    setContextMenu(null);
    setErrorMsg(null);
    if (!canEditChatMessage(msg, user)) {
      setErrorMsg("Messages can only be edited within the first 10 minutes after sending.");
      return;
    }
    setEditingMsgId(msg.id);
    setEditingText(msg.text);
  };

  const handleSaveEdit = async (msg: TeamChatMessage) => {
    if (!user || isSavingEdit) return;
    const nextText = editingText.trim();
    if (!nextText) {
      setErrorMsg("Message cannot be empty.");
      return;
    }
    if (nextText === msg.text) {
      setEditingMsgId(null);
      setEditingText("");
      return;
    }
    setErrorMsg(null);
    setIsSavingEdit(true);
    try {
      await editTeamChatMessageWithFallback(msg, nextText, user);
      setEditingMsgId(null);
      setEditingText("");
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not edit message.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleOpenDeleteChoice = (msg: TeamChatMessage) => {
    setContextMenu(null);
    setErrorMsg(null);
    setDeleteTargetMsgId(msg.id);
  };

  const handleDeleteForMe = async (msg: TeamChatMessage) => {
    if (!user || isDeleting) return;
    setErrorMsg(null);
    setIsDeleting(true);
    try {
      setHiddenIds((prev) => Array.from(new Set([...prev, msg.id])));
      if (selectedSenderMsgId === msg.id) setSelectedSenderMsgId(null);
      if (editingMsgId === msg.id) {
        setEditingMsgId(null);
        setEditingText("");
      }
      setDeleteTargetMsgId(null);
      const updatedHidden = await deleteChatMessageForMeWithFallback(msg.id, user);
      setHiddenIds(updatedHidden);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not remove message.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteForEveryone = async (msg: TeamChatMessage) => {
    if (!user || isDeleting) return;
    setErrorMsg(null);
    setIsDeleting(true);
    try {
      await deleteChatMessageForEveryoneWithFallback(msg, user);
      if (editingMsgId === msg.id) {
        setEditingMsgId(null);
        setEditingText("");
      }
      setDeleteTargetMsgId(null);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not delete message for everyone.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || isSending) return;
    const text = draft.trim();
    if (!text) return;

    const isDm = activeConvId !== GENERAL_CONVERSATION_ID && Boolean(activePeerEmail);
    setErrorMsg(null);
    setIsSending(true);
    setDraft("");

    try {
      const sent = await sendTeamChatMessageWithFallback(text, user, {
        recipientEmail: isDm ? activePeerEmail : null,
      });
      seenIdsRef.current.add(sent.id);
      requestAnimationFrame(() => {
        listEndRef.current?.scrollIntoView({ behavior: "smooth" });
      });
    } catch (err: any) {
      setDraft(text);
      setErrorMsg(err?.message || "Could not send message. Please try again.");
    } finally {
      setIsSending(false);
      inputRef.current?.focus();
    }
  };

  const showCompactDmList =
    !isExpanded && compactTab === "direct" && (!activePeerEmail || showNewDmPicker);

  const activeIsDirect = activeConvId !== GENERAL_CONVERSATION_ID && Boolean(activePeerProfile);

  const formatPreviewText = (msg: TeamChatMessage | null) => {
    if (!msg) return "No messages yet";
    if (msg.deletedForEveryone) return "Deleted message";
    const prefix = userEmail && msg.senderEmail.toLowerCase() === userEmail ? "You: " : "";
    return `${prefix}${msg.text}`;
  };

  const renderDmDirectoryList = (compactMode: boolean) => (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Search Employees */}
      <div className="p-2.5 border-b border-slate-800 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={dmSearch}
            onChange={(e) => setDmSearch(e.target.value)}
            placeholder="Search people to message..."
            className="w-full pl-8 pr-7 py-1.5 rounded-sm bg-slate-950 border border-slate-700/80 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 outline-none"
          />
          {dmSearch && (
            <button
              type="button"
              onClick={() => setDmSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
        {/* General Chat entry in Full-Screen sidebar */}
        {!compactMode && !dmSearch.trim() && (
          <div className="p-2">
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500">
              Channels
            </div>
            <button
              type="button"
              onClick={openGeneralChat}
              className={`w-full px-2.5 py-2 rounded-sm flex items-center gap-2.5 text-left transition-colors cursor-pointer border ${
                activeConvId === GENERAL_CONVERSATION_ID
                  ? "bg-sky-600/15 border-sky-500/50 text-slate-100"
                  : "bg-transparent border-transparent hover:bg-slate-800/70 text-slate-300"
              }`}
            >
              <div className="w-8 h-8 rounded-sm bg-sky-600/20 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-bold text-white truncate">General Chat</span>
                  {lastGeneralMessage && (
                    <span className="text-[9px] font-mono text-slate-500 shrink-0">
                      {formatMessageTime(lastGeneralMessage.createdAt)}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1.5 mt-0.5">
                  <span className="text-[11px] text-slate-400 truncate">
                    {formatPreviewText(lastGeneralMessage)}
                  </span>
                  {generalUnread > 0 && (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-sm bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0">
                      {generalUnread > 99 ? "99+" : generalUnread}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>
        )}

        {/* Active Direct Message Threads */}
        {user && !dmSearch.trim() && (
          <div className="p-2">
            <div className="px-2 pb-1 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500">
                Direct Messages
              </span>
              {compactMode && activePeerEmail && (
                <button
                  type="button"
                  onClick={() => setShowNewDmPicker(false)}
                  className="text-[10px] text-sky-400 hover:underline cursor-pointer"
                >
                  Back to thread
                </button>
              )}
            </div>

            {dmConversations.length === 0 ? (
              <p className="px-2 py-2 text-[11px] text-slate-500">
                No direct messages yet. Pick a colleague below.
              </p>
            ) : (
              <div className="space-y-0.5">
                {dmConversations.map((conv) => {
                  const isActive = activeConvId === conv.conversationId && !showNewDmPicker;
                  const display = conv.profile.nickname || conv.profile.name;
                  return (
                    <button
                      key={conv.conversationId}
                      type="button"
                      onClick={() => openDirectChat(conv.peerEmail)}
                      className={`w-full px-2.5 py-2 rounded-sm flex items-center gap-2.5 text-left transition-colors cursor-pointer border ${
                        isActive
                          ? "bg-sky-600/15 border-sky-500/50 text-slate-100"
                          : "bg-transparent border-transparent hover:bg-slate-800/70 text-slate-300"
                      }`}
                    >
                      <ChatAvatar
                        name={conv.profile.name}
                        nickname={conv.profile.nickname}
                        picture={conv.profile.picture}
                        email={conv.peerEmail}
                        sizeClass="w-8 h-8"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-semibold text-white truncate">
                            {display}
                          </span>
                          <span className="text-[9px] font-mono text-slate-500 shrink-0">
                            {formatMessageTime(conv.lastMessage.createdAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 mt-0.5">
                          <span className="text-[11px] text-slate-400 truncate">
                            {formatPreviewText(conv.lastMessage)}
                          </span>
                          {conv.unread > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-sm bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0">
                              {conv.unread > 99 ? "99+" : conv.unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Employee Directory to Start New DM */}
        {user ? (
          <div className="p-2">
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500">
              {dmSearch.trim() ? "Matching Colleagues" : "Start a Personal Chat"}
            </div>
            {availableColleagues.length === 0 ? (
              <p className="px-2 py-2 text-[11px] text-slate-500">
                {dmSearch.trim()
                  ? "No matching colleagues found."
                  : "No other employee accounts yet."}
              </p>
            ) : (
              <div className="space-y-0.5">
                {availableColleagues.map((col) => {
                  const display = col.nickname || col.name;
                  return (
                    <button
                      key={col.email}
                      type="button"
                      onClick={() => openDirectChat(col.email)}
                      className="w-full px-2.5 py-1.5 rounded-sm flex items-center gap-2.5 text-left hover:bg-slate-800/70 transition-colors cursor-pointer"
                    >
                      <ChatAvatar
                        name={col.name}
                        nickname={col.nickname}
                        picture={col.picture}
                        email={col.email}
                        sizeClass="w-7 h-7"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-100 truncate">
                          {display}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {col.role || "Employee"} · {col.branchCode || "GELV-01"}
                        </div>
                      </div>
                      <Plus className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 text-center space-y-2">
            <Lock className="w-5 h-5 text-slate-500 mx-auto" />
            <p className="text-xs font-semibold text-slate-200">
              Sign in for personal messages
            </p>
            <p className="text-[11px] text-slate-400">
              Private 1-to-1 conversations are visible only to you and the colleague you message.
            </p>
            <button
              type="button"
              onClick={openSignInModal}
              className="mt-1 px-3 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogIn className="w-3 h-3" />
              <span>Sign In</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={
        isOpen && isExpanded
          ? "fixed inset-0 z-50"
          : "fixed bottom-4 left-4 z-50 flex flex-col items-start gap-2 pointer-events-none"
      }
    >
      {/* Expanded / Floating Chat Panel */}
      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Chat"
          onClick={() => {
            if (contextMenu) setContextMenu(null);
          }}
          className={
            isExpanded
              ? "pointer-events-auto relative w-screen h-screen rounded-none bg-slate-900 border-0 flex flex-col overflow-hidden animate-in fade-in duration-150"
              : "pointer-events-auto relative w-[calc(100vw-2rem)] sm:w-[372px] h-[496px] max-h-[calc(100vh-5.5rem)] rounded-sm bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-3 duration-150"
          }
        >
          {/* Header */}
          <div className="px-3.5 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-sm bg-sky-600/15 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
                <MessageSquare className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-white truncate">
                    Chat
                  </h2>
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isConnected ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                    title={isConnected ? "Live connection active" : "Syncing"}
                  />
                </div>
                <p className="text-[10px] text-slate-400 truncate">
                  {isExpanded
                    ? "General Chat & private direct messages · Click avatar for sender · Right-click message to edit/delete"
                    : "Click avatar for sender · Right-click message to edit/delete"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setIsExpanded((prev) => !prev);
                }}
                className="p-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title={isExpanded ? "Exit full screen" : "Expand to full screen"}
                aria-label={isExpanded ? "Exit full screen" : "Expand to full screen"}
              >
                {isExpanded ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsExpanded(false);
                  setIsOpen(false);
                }}
                className="p-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Minimize chat"
                aria-label="Minimize chat"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Compact Mode Conversation Switcher */}
          {!isExpanded && (
            <div className="px-2 py-1.5 bg-slate-950/70 border-b border-slate-800 flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={openGeneralChat}
                className={`flex-1 px-2.5 py-1.5 rounded-sm text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer border ${
                  compactTab === "general"
                    ? "bg-sky-600/15 border-sky-500/50 text-sky-400"
                    : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/70"
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>General</span>
                {generalUnread > 0 && (
                  <span className="min-w-[16px] h-[16px] px-1 rounded-sm bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {generalUnread > 99 ? "99+" : generalUnread}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCompactTab("direct");
                  setSelectedSenderMsgId(null);
                  setContextMenu(null);
                  if (!activePeerEmail) setShowNewDmPicker(true);
                }}
                className={`flex-1 px-2.5 py-1.5 rounded-sm text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer border ${
                  compactTab === "direct"
                    ? "bg-sky-600/15 border-sky-500/50 text-sky-400"
                    : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/70"
                }`}
              >
                <Lock className="w-3 h-3 shrink-0" />
                <span>Direct</span>
                {totalDmUnread > 0 && (
                  <span className="min-w-[16px] h-[16px] px-1 rounded-sm bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {totalDmUnread > 99 ? "99+" : totalDmUnread}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Main Workspace Area */}
          <div className="flex-1 min-h-0 flex overflow-hidden relative">
            {/* Full-Screen Left Sidebar */}
            {isExpanded && (
              <aside
                className={`${
                  mobileShowThread ? "hidden sm:flex" : "flex"
                } w-full sm:w-72 md:w-80 border-r border-slate-800 bg-slate-950/60 flex-col shrink-0 min-h-0`}
              >
                {renderDmDirectoryList(false)}
              </aside>
            )}

            {/* Right Thread Pane (or compact DM list) */}
            <div
              className={`${
                isExpanded && !mobileShowThread ? "hidden sm:flex" : "flex"
              } flex-1 min-w-0 min-h-0 flex-col relative`}
            >
              {showCompactDmList ? (
                renderDmDirectoryList(true)
              ) : (
                <>
                  {/* Active Conversation Header Bar */}
                  {(isExpanded || activeIsDirect) && (
                    <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        {isExpanded && (
                          <button
                            type="button"
                            onClick={() => setMobileShowThread(false)}
                            className="sm:hidden p-1 -ml-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                            aria-label="Back to conversations"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                        )}
                        {!isExpanded && activeIsDirect && (
                          <button
                            type="button"
                            onClick={() => setShowNewDmPicker(true)}
                            className="p-1 -ml-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                            title="All direct messages"
                            aria-label="All direct messages"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                        )}

                        {activeIsDirect && activePeerProfile ? (
                          <>
                            <ChatAvatar
                              name={activePeerProfile.name}
                              nickname={activePeerProfile.nickname}
                              picture={activePeerProfile.picture}
                              email={activePeerProfile.email}
                              sizeClass="w-7 h-7"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-white truncate">
                                  {activePeerProfile.nickname || activePeerProfile.name}
                                </span>
                                <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {activePeerProfile.role || "Employee"} · {activePeerProfile.branchName || activePeerProfile.branchCode}
                              </div>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="w-7 h-7 rounded-sm bg-sky-600/15 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
                              <Users className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-white truncate">
                                General Chat
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                Shared channel across HQ and all branches
                              </div>
                            </div>
                          </>
                        )}
                      </div>

                      {!isExpanded && activeIsDirect && (
                        <button
                          type="button"
                          onClick={() => setShowNewDmPicker(true)}
                          className="px-2 py-1 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                          <span>New</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Sender Identity Popover */}
                  {selectedSenderData && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute inset-x-3 top-3 z-30 max-w-[340px] rounded-sm bg-slate-900 border border-sky-500/60 shadow-2xl p-3.5 animate-in fade-in zoom-in-95 duration-150"
                    >
                      <div className="flex items-start justify-between gap-2 mb-2.5">
                        <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-sky-400">
                          Message Sender
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedSenderMsgId(null)}
                          className="p-0.5 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                          aria-label="Close sender details"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-3 pb-2.5 border-b border-slate-800">
                        <ChatAvatar
                          name={selectedSenderData.sender.name}
                          nickname={selectedSenderData.sender.nickname}
                          picture={selectedSenderData.sender.picture}
                          email={selectedSenderData.sender.email}
                          sizeClass="w-12 h-12"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">
                            {selectedSenderData.sender.nickname || selectedSenderData.sender.name}
                          </div>
                          {selectedSenderData.sender.nickname && (
                            <div className="text-[11px] text-slate-300 flex items-center gap-1 truncate">
                              <UserIcon className="w-3 h-3 text-slate-500 shrink-0" />
                              <span className="truncate">{selectedSenderData.sender.name}</span>
                            </div>
                          )}
                          <div className="text-[10px] font-mono text-sky-400 uppercase tracking-wider mt-0.5">
                            {selectedSenderData.sender.isSelf ? "You" : "Employee"}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1.5 text-[11px]">
                        <div className="flex items-center gap-2 text-slate-300">
                          <Briefcase className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <span className="truncate">{selectedSenderData.sender.role}</span>
                        </div>
                        <div className="flex items-center gap-2 text-slate-300">
                          <Building2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="truncate">
                            {selectedSenderData.sender.branchName}{" "}
                            <span className="font-mono text-slate-500">
                              ({selectedSenderData.sender.branchCode})
                            </span>
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-slate-300">
                          <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="font-mono text-[10px] truncate">
                            {selectedSenderData.sender.email}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-slate-400 pt-1 border-t border-slate-800/80">
                          <Clock className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="font-mono text-[10px]">
                            Sent {formatFullTimestamp(selectedSenderData.msg.createdAt)}
                          </span>
                        </div>
                      </div>

                      {user && !selectedSenderData.sender.isSelf && (
                        <button
                          type="button"
                          onClick={() => openDirectChat(selectedSenderData.sender.email)}
                          className="mt-3 w-full px-3 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Send Direct Message</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Message List */}
                  <div
                    ref={listContainerRef}
                    onClick={() => {
                      if (selectedSenderMsgId) setSelectedSenderMsgId(null);
                      if (contextMenu) setContextMenu(null);
                    }}
                    onScroll={() => {
                      if (contextMenu) setContextMenu(null);
                    }}
                    className="flex-1 overflow-y-auto px-3 py-3 space-y-3 bg-slate-950/60"
                  >
                    {visibleMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center px-4">
                        <div className="w-10 h-10 rounded-sm bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-500 mb-2.5">
                          {activeIsDirect ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <MessageSquare className="w-4 h-4" />
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-200">
                          {activeIsDirect && activePeerProfile
                            ? `Start a private chat with ${activePeerProfile.nickname || activePeerProfile.name}`
                            : "No messages yet"}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-1 max-w-[260px]">
                          {activeIsDirect
                            ? "Messages here are private between the two of you."
                            : "Start a conversation across HQ and branch teams."}
                        </p>
                      </div>
                    ) : (
                      visibleMessages.map((msg) => {
                        const sender = resolveSender(msg);
                        const isSelected = selectedSenderMsgId === msg.id;
                        const isEditing = editingMsgId === msg.id;
                        const isDeletedAll = Boolean(msg.deletedForEveryone);
                        const deletedDisplayText = getDeletedForEveryoneText(
                          sender.nickname || msg.deletedByName || sender.name
                        );

                        return (
                          <div
                            key={msg.id}
                            className={`flex items-end gap-2 ${
                              sender.isSelf ? "justify-end" : "justify-start"
                            }`}
                          >
                            {!sender.isSelf && (
                              <ChatAvatar
                                name={sender.name}
                                nickname={sender.nickname}
                                picture={sender.picture}
                                email={sender.email}
                                active={isSelected}
                                title={`Click to view ${sender.displayLabel}'s details`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setContextMenu(null);
                                  setSelectedSenderMsgId((prev) =>
                                    prev === msg.id ? null : msg.id
                                  );
                                }}
                              />
                            )}

                            <div
                              className={`${
                                isExpanded ? "max-w-[68%]" : "max-w-[76%]"
                              } flex flex-col ${sender.isSelf ? "items-end" : "items-start"}`}
                            >
                              <div className="flex items-center gap-1.5 mb-0.5 px-0.5">
                                <span className="text-[10px] font-semibold text-slate-300 truncate max-w-[160px]">
                                  {sender.isSelf ? "You" : sender.displayLabel}
                                  {sender.isSelf && sender.nickname ? ` (${sender.nickname})` : ""}
                                </span>
                                <span className="text-[9px] font-mono text-slate-500 shrink-0">
                                  {formatMessageTime(msg.createdAt)}
                                </span>
                                {!isDeletedAll && msg.editedAt && (
                                  <span className="text-[9px] text-slate-500 italic shrink-0">
                                    (edited)
                                  </span>
                                )}
                              </div>

                              {isEditing ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleSaveEdit(msg);
                                  }}
                                  className="w-full min-w-[200px] p-2 rounded-sm bg-slate-900 border border-sky-500/70 space-y-1.5"
                                >
                                  <input
                                    ref={editInputRef}
                                    type="text"
                                    value={editingText}
                                    onChange={(e) => setEditingText(e.target.value)}
                                    maxLength={MAX_CHAT_TEXT_LENGTH}
                                    className="w-full px-2 py-1 rounded-sm bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:border-sky-500 outline-none"
                                  />
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[9px] font-mono text-slate-400">
                                      {formatRemainingWindow(getRemainingEditMs(msg))}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingMsgId(null);
                                          setEditingText("");
                                        }}
                                        className="px-2 py-0.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-semibold cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="submit"
                                        disabled={isSavingEdit || !editingText.trim()}
                                        className="px-2 py-0.5 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                      >
                                        <Check className="w-3 h-3" />
                                        <span>Save</span>
                                      </button>
                                    </div>
                                  </div>
                                </form>
                              ) : isDeletedAll ? (
                                <div
                                  onContextMenu={(e) => handleOpenContextMenu(e, msg)}
                                  className="px-3 py-2 rounded-sm text-[11px] italic bg-slate-900/70 text-slate-400 border border-slate-800/80 flex items-center gap-1.5 select-none"
                                >
                                  <Ban className="w-3 h-3 shrink-0 text-slate-500" />
                                  <span>{deletedDisplayText}</span>
                                </div>
                              ) : (
                                <div
                                  onContextMenu={(e) => handleOpenContextMenu(e, msg)}
                                  title={user ? "Right-click for options" : undefined}
                                  className={`px-3 py-2 rounded-sm text-xs leading-relaxed break-words whitespace-pre-wrap ${
                                    sender.isSelf
                                      ? "bg-sky-600 text-white border border-sky-500/70"
                                      : "bg-slate-900 text-slate-100 border border-slate-800"
                                  }`}
                                >
                                  {msg.text}
                                </div>
                              )}
                            </div>

                            {sender.isSelf && (
                              <ChatAvatar
                                name={sender.name}
                                nickname={sender.nickname}
                                picture={sender.picture}
                                email={sender.email}
                                active={isSelected}
                                title="Click to view your sender card"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setContextMenu(null);
                                  setSelectedSenderMsgId((prev) =>
                                    prev === msg.id ? null : msg.id
                                  );
                                }}
                              />
                            )}
                          </div>
                        );
                      })
                    )}
                    <div ref={listEndRef} />
                  </div>

                  {/* Error Banner */}
                  {errorMsg && (
                    <div className="px-3 py-1.5 bg-rose-500/10 border-t border-rose-500/30 text-[11px] text-rose-300 flex items-center justify-between gap-2 shrink-0">
                      <span className="truncate">{errorMsg}</span>
                      <button
                        type="button"
                        onClick={() => setErrorMsg(null)}
                        className="text-rose-400 hover:text-rose-300 cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {/* Composer */}
                  {user ? (
                    <form
                      onSubmit={handleSend}
                      className="p-2.5 bg-slate-900 border-t border-slate-800 flex items-center gap-2 shrink-0"
                    >
                      <input
                        ref={inputRef}
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        maxLength={MAX_CHAT_TEXT_LENGTH}
                        placeholder={
                          activeIsDirect && activePeerProfile
                            ? `Message ${activePeerProfile.nickname || activePeerProfile.name}...`
                            : `Message General Chat as ${user.nickname || user.givenName || user.name}...`
                        }
                        className="flex-1 min-w-0 px-2.5 py-2 rounded-sm bg-slate-950 border border-slate-700/80 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isSending || !draft.trim()}
                        className="h-[34px] px-3 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer shrink-0"
                        title="Send message"
                        aria-label="Send message"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <div className="p-2.5 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[11px] text-slate-400 truncate">
                        Sign in to send messages
                      </span>
                      <button
                        type="button"
                        onClick={openSignInModal}
                        className="px-3 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                      >
                        <LogIn className="w-3 h-3" />
                        <span>Sign In</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right-Click Context Menu */}
          {contextMenu && contextMenuMsg && user && (() => {
            const isOwn = contextMenuMsg.senderEmail.toLowerCase() === userEmail;
            const isDeletedAll = Boolean(contextMenuMsg.deletedForEveryone);
            const remainingMs = getRemainingEditMs(contextMenuMsg);
            const editable = isOwn && !isDeletedAll && remainingMs > 0;

            return (
              <div
                role="menu"
                onClick={(e) => e.stopPropagation()}
                style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
                className="absolute z-40 w-[178px] rounded-sm bg-slate-900 border border-slate-700 shadow-2xl py-1 animate-in fade-in zoom-in-95 duration-100"
              >
                {isOwn && !isDeletedAll && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!editable}
                    onClick={() => handleStartEdit(contextMenuMsg)}
                    className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                      editable
                        ? "text-slate-200 hover:bg-slate-800 cursor-pointer"
                        : "text-slate-500 cursor-not-allowed"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Pencil className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>Edit</span>
                    </span>
                    <span className="text-[9px] font-mono text-slate-500">
                      {formatRemainingWindow(remainingMs)}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleOpenDeleteChoice(contextMenuMsg)}
                  className="w-full px-3 py-1.5 text-left text-xs text-rose-400 hover:bg-rose-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Delete</span>
                </button>
              </div>
            );
          })()}

          {/* Delete Choice Confirmation Modal (inside Chat panel) */}
          {deleteTargetMsg && user && (() => {
            const isOwn = deleteTargetMsg.senderEmail.toLowerCase() === userEmail;
            const canDeleteAll = isOwn && !deleteTargetMsg.deletedForEveryone;
            const targetSender = resolveSender(deleteTargetMsg);

            return (
              <div
                onClick={() => setDeleteTargetMsgId(null)}
                className="absolute inset-0 z-40 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4 animate-in fade-in duration-150"
              >
                <div
                  role="dialog"
                  aria-label="Delete message options"
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-[290px] rounded-sm bg-slate-900 border border-slate-700 shadow-2xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-white">
                        Delete Message
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Choose how you want to delete this message.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeleteTargetMsgId(null)}
                      className="p-0.5 rounded-sm text-slate-400 hover:text-white cursor-pointer"
                      aria-label="Cancel delete"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => handleDeleteForMe(deleteTargetMsg)}
                      className="w-full px-3 py-2 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold text-left transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div>Delete For Me</div>
                      <div className="text-[10px] font-normal text-slate-400">
                        Removes it from your screen only. Others can still see it.
                      </div>
                    </button>

                    {canDeleteAll && (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => handleDeleteForEveryone(deleteTargetMsg)}
                        className="w-full px-3 py-2 rounded-sm bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/40 text-rose-300 text-xs font-semibold text-left transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <div>Delete For Everyone</div>
                        <div className="text-[10px] font-normal text-rose-300/80">
                          Replaces with &ldquo;{getDeletedForEveryoneText(targetSender.nickname || targetSender.name)}&rdquo;
                        </div>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setDeleteTargetMsgId(null)}
                    className="w-full py-1.5 rounded-sm text-[11px] font-semibold text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Floating Toggle Button (Bottom-Left Corner) */}
      {!(isOpen && isExpanded) && (
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-label={isOpen ? "Close chat" : "Open chat"}
          className="pointer-events-auto relative h-11 px-3.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white border border-sky-500/80 shadow-2xl flex items-center gap-2 transition-all cursor-pointer group"
        >
          <div className="relative flex items-center justify-center">
            {isOpen ? (
              <X className="w-4 h-4" />
            ) : (
              <MessageSquare className="w-4 h-4" />
            )}
            {!isOpen && (
              <span
                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full border border-sky-600 ${
                  isConnected ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
            )}
          </div>
          <span className="text-xs font-bold uppercase tracking-[0.06em] whitespace-nowrap">
            Chat
          </span>
          {!isOpen && totalUnreadCount > 0 && (
            <span className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-sm bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
              {totalUnreadCount > 99 ? "99+" : totalUnreadCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
};
