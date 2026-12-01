import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PencilIcon, PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { chatApiService, ConversationSummary } from '../api/chat';

type ChatHistoryPanelProps = {
  courseId: number | undefined;
  /** The chat on screen, highlighted in the list. */
  activeConversationId: string | null;
  /** Bump to reload the list (e.g. after an answer was saved). */
  refreshKey: number;
  onNewChat: () => void;
  /** Drawer state below the lg breakpoint; the panel is always shown on wider screens. */
  isOpen: boolean;
  onClose: () => void;
};

const GROUPS = ['Today', 'Yesterday', 'Previous 7 days', 'Older'] as const;

/** Which date group a chat falls in, by its last message in the user's time zone. */
const groupOf = (lastMessageAt: string): typeof GROUPS[number] => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const days = (startOfToday.getTime() - new Date(lastMessageAt).getTime()) / 86_400_000;
  if (days <= 0) return 'Today';
  if (days <= 1) return 'Yesterday';
  if (days <= 7) return 'Previous 7 days';
  return 'Older';
};

/**
 * The signed-in user's saved chats for the selected course: open, start, rename and delete.
 */
const ChatHistoryPanel = ({
  courseId, activeConversationId, refreshKey, onNewChat, isOpen, onClose,
}: ChatHistoryPanelProps) => {
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const editInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (pageToLoad: number) => {
    if (courseId === undefined) return;
    setIsLoading(true);
    setError(null);
    try {
      const result = await chatApiService.listConversations(courseId, pageToLoad);
      setConversations((prev) => (pageToLoad === 0 ? result.conversations : [...prev, ...result.conversations]));
      setPage(result.page);
      setHasMore(result.hasMore);
    } catch (e) {
      console.error('Failed to load chats:', e);
      setError("Couldn't load your chats.");
    } finally {
      setIsLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    load(0);
  }, [load, refreshKey]);

  useEffect(() => {
    if (editingId) editInputRef.current?.focus();
  }, [editingId]);

  const open = (id: string) => {
    navigate(`/chat/${id}`);
    onClose();
  };

  const startRename = (conversation: ConversationSummary) => {
    setEditingId(conversation.id);
    setEditTitle(conversation.title || '');
  };

  const saveRename = async () => {
    const id = editingId;
    const title = editTitle.trim();
    setEditingId(null);
    const current = conversations.find((c) => c.id === id);
    if (!id || !title || title === current?.title) return;
    try {
      const updated = await chatApiService.renameConversation(id, title);
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title: updated.title } : c)));
    } catch (e) {
      console.error('Failed to rename chat:', e);
      setError("Couldn't rename that chat.");
    }
  };

  const remove = async (conversation: ConversationSummary) => {
    if (!window.confirm(`Delete "${conversation.title || 'Untitled chat'}"? This can't be undone.`)) return;
    try {
      await chatApiService.deleteConversation(conversation.id);
      setConversations((prev) => prev.filter((c) => c.id !== conversation.id));
      if (conversation.id === activeConversationId) {
        navigate('/chat');
      }
    } catch (e) {
      console.error('Failed to delete chat:', e);
      setError("Couldn't delete that chat.");
    }
  };

  const grouped = GROUPS
    .map((label) => ({ label, items: conversations.filter((c) => groupOf(c.lastMessageAt) === label) }))
    .filter((g) => g.items.length > 0);

  return (
    <>
      {/* Backdrop for the drawer on small screens */}
      {isOpen && (
        <div className="fixed inset-0 z-40 bg-black bg-opacity-50 lg:hidden" onClick={onClose} />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-white shadow-lg transform transition-transform duration-300 ease-in-out
          lg:static lg:z-auto lg:w-64 lg:shadow-none lg:translate-x-0 lg:border-r lg:border-gray-200 flex flex-col
          ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}
        aria-label="Chat history"
      >
        <div className="flex items-center gap-2 p-3 border-b border-gray-100">
          <button
            onClick={() => { onNewChat(); onClose(); }}
            className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:border-gray-300 transition-colors"
          >
            <PlusIcon className="w-4 h-4" />
            New chat
          </button>
          <button
            onClick={onClose}
            className="lg:hidden p-2 rounded-md text-gray-400 hover:text-gray-600"
            aria-label="Close chat history"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-3">
          {error && <p className="px-2 pb-2 text-xs text-red-600">{error}</p>}

          {!isLoading && !error && conversations.length === 0 && (
            <p className="px-2 py-6 text-sm text-gray-500 text-center">No chats yet. Ask a question to start one.</p>
          )}

          {grouped.map((group) => (
            <div key={group.label} className="mb-4">
              <p className="px-2 pb-1 text-xs font-medium text-gray-400">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((conversation) => {
                  const isActive = conversation.id === activeConversationId;
                  return (
                    <li key={conversation.id}>
                      {editingId === conversation.id ? (
                        <input
                          ref={editInputRef}
                          value={editTitle}
                          maxLength={200}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveRename();
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          onBlur={saveRename}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#630031]/40 focus:outline-none focus:ring-1 focus:ring-[#630031]/40"
                          aria-label="Chat title"
                        />
                      ) : (
                        <div
                          className={`group flex items-center rounded-lg transition-colors ${
                            isActive ? 'bg-vt-maroon text-white' : 'text-gray-700 hover:bg-vt-light-gray hover:text-vt-maroon'
                          }`}
                        >
                          <button
                            onClick={() => open(conversation.id)}
                            className="flex-1 min-w-0 text-left px-3 py-2 text-sm truncate"
                            title={conversation.title || 'Untitled chat'}
                          >
                            {conversation.title || 'Untitled chat'}
                          </button>
                          <div className={`items-center pr-1 ${isActive ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'}`}>
                            <button
                              onClick={() => startRename(conversation)}
                              className="p-1.5 rounded-md hover:bg-black/10"
                              aria-label="Rename chat"
                              title="Rename"
                            >
                              <PencilIcon className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => remove(conversation)}
                              className="p-1.5 rounded-md hover:bg-black/10"
                              aria-label="Delete chat"
                              title="Delete"
                            >
                              <TrashIcon className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}

          {isLoading && (
            <div className="flex justify-center py-4">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-[#630031]" />
            </div>
          )}

          {!isLoading && hasMore && (
            <button
              onClick={() => load(page + 1)}
              className="w-full py-2 text-xs text-gray-500 hover:text-gray-700"
            >
              Load more
            </button>
          )}
        </div>
      </aside>
    </>
  );
};

export default ChatHistoryPanel;
