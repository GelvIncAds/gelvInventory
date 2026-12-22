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
  User as UserIcon,
  Pencil,
  Trash2,
  Check,
  Ban,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ChatSenderProfile, TeamChatMessage } from "../types";
import {
  MAX_CHAT_TEXT_LENGTH,
  canEditChatMessage,
  deleteChatMessageForEveryoneWithFallback,
  deleteChatMessageForMeWithFallback,
  editTeamChatMessageWithFallback,
  fetchTeamChatWithFallback,
  getDeletedForEveryoneText,
  getRemainingEditMs,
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

export const FloatingTeamChat: React.FC = () => {
  const { user, firebaseUser, openSignInModal } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ChatSenderProfile>>({});
  const [hiddenIds, setHiddenIds] = useState<string[]>(() =>
    readLocalHiddenIds(user?.email)
  );
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedSenderMsgId, setSelectedSenderMsgId] = useState<string | null>(null);

  // Right-click context menu, edit & delete dialog states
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

  const isFirebaseAuthenticated = Boolean(firebaseUser);
  const userEmail = user?.email?.toLowerCase() || "";

  const hiddenIdSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);

  const visibleMessages = useMemo(
    () => messages.filter((m) => !hiddenIdSet.has(m.id)),
    [messages, hiddenIdSet]
  );

  // Reload per-user hidden IDs whenever signed-in user changes
  useEffect(() => {
    setHiddenIds(readLocalHiddenIds(userEmail));
    setContextMenu(null);
    setEditingMsgId(null);
    setDeleteTargetMsgId(null);
  }, [userEmail]);

  // Resolve latest sender profile info for a message
  const resolveSender = (msg: TeamChatMessage) => {
    const emailKey = (msg.senderEmail || "").toLowerCase();
    const live = emailKey ? profiles[emailKey] : undefined;
    const isSelf = Boolean(user && emailKey && user.email.toLowerCase() === emailKey);

    const name = (isSelf ? user?.name : live?.name) || msg.senderName || msg.senderEmail;
    const nickname = isSelf
      ? user?.nickname || ""
      : live && Object.prototype.hasOwnProperty.call(live, "nickname")
      ? live.nickname || ""
      : msg.senderNickname || "";
    const picture =
      (isSelf ? user?.picture : live?.picture) || msg.senderPicture || "";
    const branchName =
      (isSelf ? user?.branchName : live?.branchName) ||
      msg.senderBranchName ||
      "GELV INC Advertising";
    const branchCode =
      (isSelf ? user?.branchCode : live?.branchCode) || msg.senderBranchCode || "GELV-01";
    const role = (isSelf ? user?.role : live?.role) || msg.senderRole || "Employee";
    const displayLabel = nickname.trim() || name;

    return {
      isSelf,
      name,
      nickname: nickname.trim(),
      picture,
      email: msg.senderEmail,
      branchName,
      branchCode,
      role,
      displayLabel,
    };
  };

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

        const currentHidden = new Set(readLocalHiddenIds(userEmail));
        let newlyAdded = 0;
        for (const m of nextMsgs) {
          if (!seenIdsRef.current.has(m.id)) {
            seenIdsRef.current.add(m.id);
            if (!currentHidden.has(m.id)) newlyAdded++;
          }
        }

        if (isOpenRef.current) {
          setUnreadCount(0);
        } else if (newlyAdded > 0) {
          setUnreadCount((prev) => prev + newlyAdded);
        }
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isFirebaseAuthenticated, userEmail]);

  // Clear unread count and scroll to bottom when opened
  useEffect(() => {
    if (isOpen) {
      setUnreadCount(0);
      seenIdsRef.current = new Set(messages.map((m) => m.id));
      requestAnimationFrame(() => {
        listEndRef.current?.scrollIntoView({ behavior: "auto" });
      });
      if (user) {
        setTimeout(() => inputRef.current?.focus(), 60);
      }
    } else {
      setSelectedSenderMsgId(null);
      setContextMenu(null);
      setDeleteTargetMsgId(null);
      setEditingMsgId(null);
    }
  }, [isOpen, user]);

  // Auto-scroll when new messages arrive and panel is open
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

  // Close menus/cards/modals on Escape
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
        } else {
          setIsOpen(false);
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, contextMenu, deleteTargetMsgId, editingMsgId, selectedSenderMsgId]);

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

    setErrorMsg(null);
    setIsSending(true);
    setDraft("");

    try {
      const sent = await sendTeamChatMessageWithFallback(text, user);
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

  return (
    <div className="fixed bottom-4 left-4 z-50 flex flex-col items-start gap-2 pointer-events-none">
      {/* Expanded Floating Chat Panel */}
      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Chat"
          onClick={() => {
            if (contextMenu) setContextMenu(null);
          }}
          className="pointer-events-auto relative w-[calc(100vw-2rem)] sm:w-[356px] h-[460px] max-h-[calc(100vh-5.5rem)] rounded-sm bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-3 duration-150"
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
                  Click avatar for sender · Right-click message to edit/delete
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              title="Minimize chat"
              aria-label="Minimize chat"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>

          {/* Sender Identity Popover */}
          {selectedSenderData && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-3 top-14 z-30 rounded-sm bg-slate-900 border border-sky-500/60 shadow-2xl p-3.5 animate-in fade-in zoom-in-95 duration-150"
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
            </div>
          )}

          {/* Right-Click Context Menu */}
          {contextMenu && contextMenuMsg && user && (() => {
            const isOwn = contextMenuMsg.senderEmail.toLowerCase() === user.email.toLowerCase();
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
            const isOwn = deleteTargetMsg.senderEmail.toLowerCase() === user.email.toLowerCase();
            const canDeleteAll = isOwn && !deleteTargetMsg.deletedForEveryone;
            const targetSender = resolveSender(deleteTargetMsg);

            return (
              <div
                onClick={() => setDeleteTargetMsgId(null)}
                className="absolute inset-0 z-40 bg-slate-950/75 backdrop-blur-[1px] flex items-center justify-center p-4 animate-in fade-in duration-150"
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
                  <MessageSquare className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-slate-200">
                  No messages yet
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Start a conversation across HQ and branch teams.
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
                      className={`max-w-[76%] flex flex-col ${
                        sender.isSelf ? "items-end" : "items-start"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 mb-0.5 px-0.5">
                        <span className="text-[10px] font-semibold text-slate-300 truncate max-w-[140px]">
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
            <div className="px-3 py-1.5 bg-rose-500/10 border-t border-rose-500/30 text-[11px] text-rose-300 flex items-center justify-between gap-2">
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
                placeholder={`Message as ${user.nickname || user.givenName || user.name}...`}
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
        </div>
      )}

      {/* Floating Toggle Button (Bottom-Left Corner) */}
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
        {!isOpen && unreadCount > 0 && (
          <span className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-sm bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
    </div>
  );
};
