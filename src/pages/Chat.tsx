import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { useCourse } from '../context/CourseContext';
import { qaApiService, QaConversationFields, QaImage, QaStreamError, SourceInfo } from '../api/qa';
import { chatApiService, ConversationMessage } from '../api/chat';
import ChatHistoryPanel from '../components/ChatHistoryPanel';
import { ChatBubbleLeftRightIcon, PaperClipIcon, PhotoIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { formatMarkdown } from '../utils/markdownFormatter';
import { useAuth } from '../context/AuthContext';
import {
  ACCEPTED_IMAGE_TYPES,
  AttachedImage,
  checkImageFile,
  MAX_IMAGES,
  prepareImage,
  splitImagePlaceholders,
} from '../utils/imageAttachments';

// Stream answers as they're generated (POST /qa/ask/stream). Off unless set to "true".
const QA_STREAMING = process.env.REACT_APP_QA_STREAMING === 'true';

// Same limit as the backend (QaRequest.MAX_QUESTION_CHARS) and the QA service
const MAX_QUESTION_CHARS = 1000;

// The Think toggle is remembered per browser.
const THINKING_STORAGE_KEY = 'chat.thinking';
const loadThinkingPreference = (): boolean => {
  try {
    return window.localStorage.getItem(THINKING_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
};
const saveThinkingPreference = (on: boolean): void => {
  try {
    window.localStorage.setItem(THINKING_STORAGE_KEY, String(on));
  } catch {
    // Not remembered; the toggle still works for this page
  }
};

type ChatMessage = {
  id: string;
  text: string;
  isUser: boolean;
  timestamp: string;
  sources?: SourceInfo[] | null;
  /** A saved question whose answer never arrived (cancelled or failed). */
  unanswered?: boolean;
  /** A live answer the chat didn't save, because it may include grade information. */
  notSaved?: boolean;
  /** A saved answer replaced by a placeholder (grade information): the question to ask again. */
  redactedQuestion?: string;
  /** The model's reasoning for this answer (Think toggle), shown in a collapsible panel. */
  thinking?: string;
  /** How long it thought, in ms, for the "Thought for Ns" label. */
  thinkingMs?: number | null;
  /** Previews of the images attached to a question sent in this session (images aren't saved). */
  imagePreviews?: string[];
  /** A saved question's images, which weren't kept: each one's description, or null. */
  unsavedImages?: (string | null)[];
};

/** Question text sent when images are attached without any typed text. */
const imageOnlyQuestion = (count: number): string =>
  count === 1 ? "What's in this image?" : "What's in these images?";

const formatThinkingTime = (ms: number): string => `Thought for ${Math.max(1, Math.round(ms / 1000))}s`;

const newMessageId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Time for today's messages; date and time for older ones. */
const formatTimestamp = (date: Date): string => {
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
};

/**
 * Saved messages as shown in the chat; a question not followed by an answer is marked.
 * Saved reasoning shows as a collapsed panel (redacted answers have none). A question's
 * "[Image not saved: ...]" lines become placeholder tiles above it.
 */
const toChatMessages = (saved: ConversationMessage[]): ChatMessage[] =>
  saved.map((m, i) => ({
    id: m.id,
    ...(m.role === 'user' ? (() => {
      const { descriptions, question } = splitImagePlaceholders(m.content);
      return { text: question, unsavedImages: descriptions.length > 0 ? descriptions : undefined };
    })() : { text: m.content }),
    isUser: m.role === 'user',
    timestamp: formatTimestamp(new Date(m.createdAt)),
    sources: m.sources,
    thinking: m.role === 'assistant' && m.thinking ? m.thinking : undefined,
    thinkingMs: m.thinkingMs ?? null,
    unanswered: m.role === 'user' && saved[i + 1]?.role !== 'assistant',
    redactedQuestion:
      m.redacted && saved[i - 1]?.role === 'user' ? splitImagePlaceholders(saved[i - 1].content).question : undefined,
  }));

// Sparkle icon for AI
const SparkleIcon = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M12 3v2m0 14v2M5.636 5.636l1.414 1.414m9.9 9.9l1.414 1.414M3 12h2m14 0h2M5.636 18.364l1.414-1.414m9.9-9.9l1.414-1.414" strokeLinecap="round" />
    <circle cx="12" cy="12" r="3" fill="currentColor" opacity="0.2" />
  </svg>
);

// Send icon
const SendIcon = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none">
    <path d="M22 2L11 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M22 2L15 22L11 13L2 9L22 2Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

// Book icon for sources
const BookIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

// Chevron icon
const ChevronIcon = ({ className = "w-4 h-4", direction = "down" }: { className?: string; direction?: "up" | "down" }) => (
  <svg className={`${className} transition-transform ${direction === "up" ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

// Lightbulb icon for the Think toggle
const LightbulbIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
    <path d="M9 18h6M10 21h4" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M12 3a6 6 0 0 0-3.6 10.8c.6.45 1.1 1.2 1.1 2V16h5v-.2c0-.8.5-1.55 1.1-2A6 6 0 0 0 12 3Z" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

/**
 * The model's reasoning above an answer: open while it streams in, then collapsed to
 * "Thought for Ns" once the answer starts; click to expand it again.
 */
const ThinkingPanel = ({
  thinking,
  thinkingMs,
  live,
  open,
  onToggle,
}: {
  thinking: string;
  thinkingMs?: number | null;
  live: boolean;
  open: boolean;
  onToggle: () => void;
}) => (
  <div className="mb-2 w-full">
    <button
      type="button"
      onClick={onToggle}
      disabled={live}
      aria-expanded={open}
      className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 disabled:hover:text-gray-500 transition-colors group"
    >
      <LightbulbIcon className={`w-4 h-4 ${live ? 'animate-pulse text-[#630031]' : ''}`} />
      <span>{live ? 'Thinking…' : thinkingMs ? formatThinkingTime(thinkingMs) : 'Thought process'}</span>
      {!live && (
        <ChevronIcon className="w-3 h-3 text-gray-400 group-hover:text-gray-600" direction={open ? 'up' : 'down'} />
      )}
    </button>
    {open && (
      <div className="mt-2 border-l-2 border-gray-200 pl-3 max-h-72 overflow-y-auto animate-fadeIn">
        <div className="prose prose-sm max-w-none text-gray-500 prose-p:text-gray-500 prose-li:text-gray-500 prose-headings:text-gray-600 prose-strong:text-gray-600">
          {formatMarkdown(thinking)}
        </div>
      </div>
    )}
  </div>
);

// External link icon for clickable sources
const ExternalLinkIcon = ({ className = "w-3.5 h-3.5" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M15 3h6v6" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M10 14 21 3" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const Chat = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [expandedSources, setExpandedSources] = useState<Set<string>>(new Set());
  // Answers whose reasoning panel the user opened
  const [expandedThinking, setExpandedThinking] = useState<Set<string>>(new Set());
  // Id of the AI message currently being streamed in, if any
  const [streamingId, setStreamingId] = useState<string | null>(null);
  // Opening a saved chat from the URL
  const [isLoadingConversation, setIsLoadingConversation] = useState<boolean>(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  // Chat list: reloaded after each answer; a drawer below the lg breakpoint
  const [historyRefreshKey, setHistoryRefreshKey] = useState<number>(0);
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  // Think toggle: the model reasons before answering (streamed answers only)
  const [thinkingOn, setThinkingOn] = useState<boolean>(loadThinkingPreference);
  // Images attached to the next question
  const [attachments, setAttachments] = useState<AttachedImage[]>([]);
  const [preparingImages, setPreparingImages] = useState<number>(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Live count for checks made while earlier images are still being prepared
  const attachedCountRef = useRef<number>(0);
  attachedCountRef.current = attachments.length + preparingImages;
  const { user } = useAuth();
  const canAttachImages = user?.role === 'student' || user?.role === 'instructor';
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const renderFrameRef = useRef<number | null>(null);
  // The saved chat on screen (null = a new chat not saved yet); sent with each question
  const activeConversationRef = useRef<string | null>(null);
  // Set when the first answer creates a chat, so the URL catching up to /chat/:id
  // doesn't reload (and wipe) the chat already on screen
  const justCreatedConversationRef = useRef<string | null>(null);
  // Bumped whenever a different chat is shown. A non-streamed answer (which can't be
  // aborted) that arrives after the user switched chats is dropped, not appended.
  const chatViewRef = useRef<number>(0);
  const { conversationId: routeConversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const { selectedCourse } = useCourse();
  const courseId = selectedCourse?.course_id;
  const courseIdRef = useRef<number | undefined>(courseId);
  courseIdRef.current = courseId;
  const previousCourseIdRef = useRef<number | undefined>(courseId);

  const scrollToBottom = (): void => {
    // Smooth scrolling on every streamed chunk stutters; jump instead while streaming
    messagesEndRef.current?.scrollIntoView({ behavior: streamingId !== null ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Stop any in-flight stream when leaving the page
  useEffect(() => () => {
    streamAbortRef.current?.abort();
    if (renderFrameRef.current !== null) {
      cancelAnimationFrame(renderFrameRef.current);
    }
  }, []);

  // Show the chat named in the URL: /chat is a new chat, /chat/:id a saved one
  useEffect(() => {
    const id = routeConversationId ?? null;
    if (id !== null && id === justCreatedConversationRef.current) {
      justCreatedConversationRef.current = null;
      return; // the URL caught up with the chat the first answer just created
    }
    streamAbortRef.current?.abort();
    chatViewRef.current += 1;
    activeConversationRef.current = id;
    setMessages([]);
    setExpandedSources(new Set());
    setExpandedThinking(new Set());
    setAttachments([]);
    setAttachError(null);
    setConversationError(null);
    if (!id) {
      setIsLoadingConversation(false);
      return;
    }

    let cancelled = false;
    setIsLoadingConversation(true);
    chatApiService.getConversation(id)
      .then((conversation) => {
        if (cancelled) return;
        const currentCourseId = courseIdRef.current;
        if (currentCourseId !== undefined && conversation.courseId !== currentCourseId) {
          setConversationError('This chat belongs to a different course. Switch to that course to open it.');
          return;
        }
        setMessages(toChatMessages(conversation.messages));
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('Failed to load chat:', error);
        setConversationError(axios.isAxiosError(error) && error.response?.status === 404
          ? "This chat doesn't exist, or it isn't yours."
          : "Couldn't load this chat. Please try again.");
      })
      .finally(() => {
        if (!cancelled) setIsLoadingConversation(false);
      });
    return () => { cancelled = true; };
  }, [routeConversationId]);

  // Switching course starts a new chat (a chat belongs to one course)
  useEffect(() => {
    if (previousCourseIdRef.current !== undefined && courseId !== previousCourseIdRef.current) {
      navigate('/chat');
    }
    previousCourseIdRef.current = courseId;
  }, [courseId, navigate]);

  /** Clear the page for a new chat (also when the URL is already /chat). */
  const startNewChat = (): void => {
    if (routeConversationId) {
      navigate('/chat');
      return;
    }
    streamAbortRef.current?.abort();
    chatViewRef.current += 1;
    activeConversationRef.current = null;
    setMessages([]);
    setExpandedSources(new Set());
    setExpandedThinking(new Set());
    setAttachments([]);
    setAttachError(null);
    setConversationError(null);
    setInputValue('');
  };

  /** After an answer: remember the chat it was saved to, and put its ID in the URL. */
  const handleSavedTurn = (saved: QaConversationFields): void => {
    const id = saved.conversationId;
    if (id && id !== activeConversationRef.current) {
      activeConversationRef.current = id;
      justCreatedConversationRef.current = id;
      navigate(`/chat/${id}`, { replace: true });
    }
  };

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + 'px';
    }
  }, [inputValue]);

  const getAIResponse = async (userMessage: string, images: QaImage[] = []): Promise<void> => {
    setIsLoading(true);
    const view = chatViewRef.current;

    try {
      if (!selectedCourse) {
        throw new Error('Please select a course first to ask questions');
      }

      const response = await qaApiService.askQuestion(
        userMessage,
        selectedCourse.course_id,
        selectedCourse.title || undefined,
        activeConversationRef.current ?? undefined,
        images
      );
      if (view !== chatViewRef.current) return; // the user opened another chat meanwhile

      const aiMessage: ChatMessage = {
        id: newMessageId(),
        text: response.answer,
        isUser: false,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        sources: response.sources,
        notSaved: response.redacted === true
      };

      setMessages((prev) => [...prev, aiMessage]);
      handleSavedTurn(response);
    } catch (error) {
      console.error('QA API error:', error);
      if (view !== chatViewRef.current) return;

      const errorMessage: ChatMessage = {
        id: newMessageId(),
        text: error instanceof Error
          ? error.message
          : 'Sorry, I encountered an error. Please try again.',
        isUser: false,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };

      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Streamed variant of getAIResponse: shows the answer as it's generated.
   * If the stream fails before any text arrives, falls back to getAIResponse.
   */
  const getStreamedAIResponse = async (userMessage: string, images: QaImage[] = []): Promise<void> => {
    if (!selectedCourse) {
      // getAIResponse shows the "select a course" message
      return getAIResponse(userMessage, images);
    }

    setIsLoading(true);
    const id = newMessageId();
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    let text = '';
    let sources: SourceInfo[] | null = null;
    let notSaved = false;
    let shown = false;
    // Reasoning streams before the answer; timed here for "Thought for Ns" until the
    // server's thinkingMs arrives with done
    let thinking = '';
    let thinkingStartedAt: number | null = null;
    let thinkingMs: number | null = null;

    // Re-render at most once per animation frame, however fast chunks arrive
    const render = () => {
      renderFrameRef.current = null;
      const message: ChatMessage = {
        id, text, isUser: false, timestamp, sources, notSaved,
        thinking: thinking || undefined,
        thinkingMs,
      };
      if (!shown) {
        shown = true;
        setStreamingId(id);
        setMessages((prev) => [...prev, message]);
      } else {
        setMessages((prev) => prev.map((m) => (m.id === id ? message : m)));
      }
    };
    const scheduleRender = () => {
      if (renderFrameRef.current === null) {
        renderFrameRef.current = requestAnimationFrame(render);
      }
    };
    const renderNow = () => {
      if (renderFrameRef.current !== null) {
        cancelAnimationFrame(renderFrameRef.current);
      }
      render();
    };

    const controller = new AbortController();
    streamAbortRef.current = controller;

    try {
      await qaApiService.askQuestionStream(
        userMessage,
        selectedCourse.course_id,
        selectedCourse.title || undefined,
        {
          onMeta: (meta) => {
            sources = meta.sources.length > 0 ? meta.sources : null;
            if (shown) scheduleRender();
          },
          onThinking: (chunk) => {
            if (thinkingStartedAt === null) {
              thinkingStartedAt = performance.now();
            }
            thinking += chunk;
            scheduleRender();
          },
          onDelta: (chunk) => {
            if (thinkingStartedAt !== null && thinkingMs === null) {
              thinkingMs = performance.now() - thinkingStartedAt;
            }
            text += chunk;
            scheduleRender();
          },
          onDone: (done) => {
            notSaved = done.redacted === true;
            if (typeof done.thinkingMs === 'number' && done.thinkingMs > 0) {
              thinkingMs = done.thinkingMs;
            }
            handleSavedTurn(done);
          },
          onError: (message) => {
            // Don't cite sources for an answer that failed
            sources = null;
            text = text ? `${text}\n\n*${message}*` : message;
          },
        },
        controller.signal,
        activeConversationRef.current ?? undefined,
        thinkingOn,
        images
      );
      if (!text) {
        text = 'Sorry, I encountered an error. Please try again.';
      }
      renderNow();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return; // left the page
      }
      if (!shown && !(error instanceof QaStreamError && error.textReceived)) {
        console.warn('Streaming failed before any text arrived; retrying without streaming:', error);
        await getAIResponse(userMessage, images);
        return;
      }
      console.error('QA stream error:', error);
      sources = null;
      text += '\n\n*The answer was cut off. Please try again.*';
      renderNow();
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
      }
      setStreamingId(null);
      setIsLoading(false);
    }
  };

  const toggleThinkingPanel = (messageId: string) => {
    setExpandedThinking(prev => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  };

  const toggleSources = (messageId: string) => {
    setExpandedSources(prev => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  };

  const getSourceLabel = (sourceType: string) => {
    const labels: Record<string, string> = {
      notes: 'Lecture Notes',
      syllabus: 'Syllabus',
      assignment: 'Assignment',
      announcement: 'Announcement',
      module: 'Module',
      page: 'Page'
    };
    return labels[sourceType?.toLowerCase()] || 'Source';
  };

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const images = canAttachImages ? attachments : [];
    if ((!inputValue.trim() && images.length === 0) || isLoading || preparingImages > 0) return;

    const query = inputValue.trim() || imageOnlyQuestion(images.length);
    const userMessage: ChatMessage = {
      id: newMessageId(),
      text: query,
      isUser: true,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      imagePreviews: images.length > 0 ? images.map((i) => i.previewUrl) : undefined,
    };
    setMessages((prev) => [...prev, userMessage]);
    setInputValue('');
    setAttachments([]);
    setAttachError(null);
    const qaImages: QaImage[] = images.map(({ mediaType, data }) => ({ mediaType, data }));
    await (QA_STREAMING ? getStreamedAIResponse(query, qaImages) : getAIResponse(query, qaImages));
    // New chat, new title or new order: refresh the list (also after a failed answer,
    // whose question was still saved)
    setHistoryRefreshKey((k) => k + 1);
  };

  const toggleThinking = (): void => {
    const next = !thinkingOn;
    setThinkingOn(next);
    saveThinkingPreference(next);
  };

  /** Checks, scales and attaches image files (from the picker, a paste or a drop). */
  const attachImageFiles = (files: File[]): void => {
    if (!canAttachImages || files.length === 0) return;
    setAttachError(null);
    for (const file of files) {
      const problem = checkImageFile(file, attachedCountRef.current);
      if (problem) {
        setAttachError(problem);
        if (attachedCountRef.current >= MAX_IMAGES) break;
        continue;
      }
      attachedCountRef.current += 1;
      setPreparingImages((n) => n + 1);
      prepareImage(file)
        .then((image) => setAttachments((prev) => (prev.length < MAX_IMAGES ? [...prev, image] : prev)))
        .catch((error) => setAttachError(error instanceof Error ? error.message : "That image couldn't be attached."))
        .finally(() => setPreparingImages((n) => n - 1));
    }
  };

  const removeAttachment = (id: string): void => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setAttachError(null);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    if (!canAttachImages) return;
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) {
      e.preventDefault();
      attachImageFiles(files);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!canAttachImages || !Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    setIsDraggingImage(true);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    setIsDraggingImage(false);
    // Only file drops; dropped text goes into the textarea as usual
    if (!canAttachImages || !Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    attachImageFiles(Array.from(e.dataTransfer.files));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e as unknown as React.FormEvent);
    }
  };

  const suggestions = [
    "What topics are covered in this course?",
    "Explain the main concepts from the last lecture",
    "What are the assignment deadlines?",
    "Help me prepare for the exam"
  ];

  const hasMessages = messages.length > 0;
  const showWelcome = !hasMessages && !isLoadingConversation && !conversationError;

  return (
    <div className="chat-modern -mx-4 sm:-mx-6 lg:-mx-8 -my-8 h-[calc(100vh-4rem)] lg:h-screen bg-[#fafafa] flex">
      <ChatHistoryPanel
        courseId={courseId}
        activeConversationId={routeConversationId ?? null}
        refreshKey={historyRefreshKey}
        onNewChat={startNewChat}
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
      />

      {/* Chat column: messages scroll, the input stays below them */}
      <div className="flex-1 min-w-0 flex flex-col">
      {/* Small screens: open the chat list, or start a new chat */}
      <div className="lg:hidden flex items-center justify-between px-4 py-2 border-b border-gray-100">
        <button
          onClick={() => setIsHistoryOpen(true)}
          className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900"
        >
          <ChatBubbleLeftRightIcon className="w-5 h-5" />
          Chats
        </button>
        <button
          onClick={startNewChat}
          className="flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900"
          aria-label="New chat"
        >
          <PlusIcon className="w-5 h-5" />
          New
        </button>
      </div>
      {/* Messages Area - scrollable */}
      <div className="flex-1 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-4 py-6 min-h-full flex flex-col">

        {/* Opening a saved chat */}
        {isLoadingConversation && (
          <div className="flex-1 flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#630031]" />
          </div>
        )}

        {/* Saved chat couldn't be opened */}
        {conversationError && (
          <div className="flex-1 flex flex-col items-center justify-center text-center">
            <p className="text-gray-700 mb-4">{conversationError}</p>
            <button
              onClick={() => navigate('/chat')}
              className="px-4 py-2 bg-[#630031] text-white rounded-xl text-sm hover:bg-[#7a003d] transition-colors"
            >
              Start a new chat
            </button>
          </div>
        )}

        {/* Welcome State */}
        {showWelcome && (
          <div className="flex-1 flex flex-col items-center justify-center text-center">
              {/* Logo/Icon */}
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#630031] to-[#8a1145] flex items-center justify-center mb-6 shadow-lg shadow-[#630031]/20">
                <SparkleIcon className="w-8 h-8 text-white" />
              </div>

              <h1 className="text-2xl font-semibold text-gray-900 mb-2">
                How can I help you today?
              </h1>

              <p className="text-gray-500 mb-8 max-w-md">
                {selectedCourse ? (
                  <>Ask me anything about <span className="font-medium text-gray-700">{selectedCourse.code}: {selectedCourse.title}</span></>
                ) : (
                  'Select a course to get started with your AI learning assistant'
                )}
              </p>

              {/* Suggestion chips */}
              {selectedCourse && (
                <div className="flex flex-wrap justify-center gap-2 max-w-xl">
                  {suggestions.map((suggestion, index) => (
                    <button
                      key={index}
                      onClick={() => setInputValue(suggestion)}
                      className="px-4 py-2.5 bg-white border border-gray-200 rounded-full text-sm text-gray-600 hover:bg-gray-50 hover:border-gray-300 hover:text-gray-900 transition-all duration-200 shadow-sm"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Messages */}
          {hasMessages && (
            <div className="space-y-6 pb-4">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex gap-4 ${message.isUser ? 'justify-end' : 'justify-start'} animate-fadeIn`}
                >
                  {/* AI Avatar */}
                  {!message.isUser && (
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-gradient-to-br from-[#630031] to-[#8a1145] flex items-center justify-center shadow-md">
                      <SparkleIcon className="w-4 h-4 text-white" />
                    </div>
                  )}

                  {/* Message Content */}
                  <div className={`flex flex-col ${message.isUser ? 'items-end' : 'items-start'} max-w-[85%]`}>
                    {/* Reasoning: open while it streams in, collapsed once the answer starts */}
                    {!message.isUser && message.thinking && (() => {
                      const live = message.id === streamingId && !message.text;
                      return (
                        <ThinkingPanel
                          thinking={message.thinking}
                          thinkingMs={message.thinkingMs}
                          live={live}
                          open={live || expandedThinking.has(message.id)}
                          onToggle={() => toggleThinkingPanel(message.id)}
                        />
                      );
                    })()}

                    {/* The answer (hidden while only reasoning has arrived) */}
                    {(message.isUser || message.text || !message.thinking) && (
                    <div
                      className={`rounded-2xl px-4 py-3 ${
                        message.isUser
                          ? 'bg-[#630031] text-white rounded-br-md'
                          : 'bg-white border border-gray-100 text-gray-800 rounded-bl-md shadow-sm'
                      }`}
                    >
                      {message.isUser ? (
                        <>
                          {/* Images from a saved chat: not kept, shown with their descriptions */}
                          {message.unsavedImages && (
                            <div className="flex flex-wrap gap-2 mb-2">
                              {message.unsavedImages.map((description, idx) => (
                                <div
                                  key={idx}
                                  title={description ?? "This image wasn't saved with the chat."}
                                  className="w-40 rounded-lg bg-white/15 border border-white/25 px-2.5 py-2 text-left"
                                >
                                  <div className="flex items-center gap-1.5 text-xs font-medium text-white/90">
                                    <PhotoIcon className="w-4 h-4 flex-shrink-0" />
                                    Image not saved
                                  </div>
                                  {description && (
                                    <p className="mt-1 text-xs leading-snug text-white/75 line-clamp-3">{description}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          {message.imagePreviews && message.imagePreviews.length > 0 && (
                            <div className="flex flex-wrap gap-2 mb-2">
                              {message.imagePreviews.map((src, idx) => (
                                <img
                                  key={idx}
                                  src={src}
                                  alt={`Attached image ${idx + 1}`}
                                  className="max-h-40 max-w-[10rem] rounded-lg border border-white/30 object-cover"
                                />
                              ))}
                            </div>
                          )}
                          <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{message.text}</p>
                        </>
                      ) : (
                        <div className="prose prose-sm max-w-none prose-headings:font-semibold prose-headings:text-gray-900 prose-p:text-gray-700 prose-a:text-[#630031] prose-code:text-[#630031] prose-code:bg-gray-100 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:before:content-none prose-code:after:content-none">
                          {formatMarkdown(message.text)}
                        </div>
                      )}
                    </div>
                    )}

                    {/* Saved question that never got an answer */}
                    {message.isUser && message.unanswered && (
                      <p className="mt-1 text-xs text-gray-500">
                        No answer —{' '}
                        <button
                          onClick={() => setInputValue(message.text)}
                          className="text-[#630031] hover:underline"
                        >
                          ask again
                        </button>
                      </p>
                    )}

                    {/* Live answer that the chat didn't save */}
                    {!message.isUser && message.notSaved && (
                      <p className="mt-1 text-xs text-gray-500">
                        Not saved: may include grade information.
                      </p>
                    )}

                    {/* Saved placeholder for a grade answer */}
                    {!message.isUser && message.redactedQuestion && (
                      <p className="mt-1 text-xs text-gray-500">
                        <button
                          onClick={() => setInputValue(message.redactedQuestion ?? '')}
                          className="text-[#630031] hover:underline"
                        >
                          Ask again
                        </button>
                      </p>
                    )}

                    {/* Sources Section */}
                    {!message.isUser && message.sources && message.sources.length > 0 && (
                      <div className="mt-2 w-full">
                        <button
                          onClick={() => toggleSources(message.id)}
                          className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700 transition-colors group"
                        >
                          <BookIcon className="w-4 h-4" />
                          <span>{message.sources.length} source{message.sources.length !== 1 ? 's' : ''}</span>
                          <ChevronIcon
                            className="w-3 h-3 text-gray-400 group-hover:text-gray-600"
                            direction={expandedSources.has(message.id) ? "up" : "down"}
                          />
                        </button>

                        {/* Expanded sources */}
                        {expandedSources.has(message.id) && (
                          <div className="mt-3 space-y-2 animate-fadeIn">
                            {message.sources.map((source, idx) => (
                              <div
                                key={idx}
                                className="bg-gray-50 border border-gray-100 rounded-xl p-3 hover:bg-gray-100/80 transition-colors"
                              >
                                <div className="flex items-start gap-3">
                                  <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-xs font-medium text-gray-500">
                                    {idx + 1}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className="text-xs font-medium text-[#630031] bg-[#630031]/10 px-2 py-0.5 rounded-full">
                                        {getSourceLabel(source.sourceType)}
                                      </span>
                                    </div>
                                    {source.url ? (
                                      <a
                                        href={source.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-sm font-medium text-[#630031] hover:underline truncate flex items-center gap-1"
                                      >
                                        <span className="truncate">
                                          {source.title || source.fileName || `${source.sourceType} ${source.sourceId}`}
                                        </span>
                                        <ExternalLinkIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                      </a>
                                    ) : (
                                      <p className="text-sm font-medium text-gray-900 truncate">
                                        {source.title || source.fileName || `${source.sourceType} ${source.sourceId}`}
                                      </p>
                                    )}
                                    {source.excerpt && (
                                      <p className="text-xs text-gray-500 mt-1 line-clamp-2">
                                        {source.excerpt}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* User Avatar */}
                  {message.isUser && (
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-gray-200 flex items-center justify-center">
                      <span className="text-sm font-medium text-gray-600">You</span>
                    </div>
                  )}
                </div>
              ))}

              {/* Loading State (until a streamed answer starts showing) */}
              {isLoading && streamingId === null && (
                <div className="flex gap-4 animate-fadeIn">
                  <div className="flex-shrink-0 w-8 h-8 rounded-full bg-gradient-to-br from-[#630031] to-[#8a1145] flex items-center justify-center shadow-md">
                    <SparkleIcon className="w-4 h-4 text-white animate-pulse" />
                  </div>
                  <div className="bg-white border border-gray-100 rounded-2xl rounded-bl-md px-4 py-3 shadow-sm">
                    <div className="flex items-center gap-1">
                      <div className="w-2 h-2 bg-gray-300 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                      <div className="w-2 h-2 bg-gray-300 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                      <div className="w-2 h-2 bg-gray-300 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Input Area - below the messages */}
      <div className="relative flex-shrink-0 bg-[#fafafa]">
        {/* Fade the last lines of the conversation into the input area */}
        <div className="pointer-events-none absolute -top-8 left-0 right-0 h-8 bg-gradient-to-t from-[#fafafa] to-transparent" />
        <div className="max-w-3xl mx-auto px-4 pb-4 pt-2">
          <form onSubmit={handleSubmit}>
            <div
              onDragOver={handleDragOver}
              onDragLeave={() => setIsDraggingImage(false)}
              onDrop={handleDrop}
              className={`relative bg-white border rounded-2xl shadow-lg shadow-gray-200/50 focus-within:border-[#630031]/30 focus-within:shadow-xl focus-within:shadow-gray-300/50 transition-all duration-200 ${
                isDraggingImage ? 'border-[#630031] border-dashed bg-[#630031]/5' : 'border-gray-200'
              }`}
            >
              {/* Images attached to the next question */}
              {(attachments.length > 0 || preparingImages > 0) && (
                <div className="flex flex-wrap gap-2 px-3 pt-3">
                  {attachments.map((image) => (
                    <div key={image.id} className="relative w-16 h-16 rounded-lg overflow-hidden border border-gray-200 bg-gray-50">
                      <img src={image.previewUrl} alt={image.name} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeAttachment(image.id)}
                        aria-label={`Remove ${image.name}`}
                        className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/60 text-white hover:bg-black/80"
                      >
                        <XMarkIcon className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {Array.from({ length: preparingImages }).map((_, i) => (
                    <div key={`preparing-${i}`} className="w-16 h-16 rounded-lg border border-gray-200 bg-gray-100 animate-pulse" />
                  ))}
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder="Ask anything..."
                maxLength={MAX_QUESTION_CHARS}
                className="w-full px-4 pt-3 pb-1 bg-transparent resize-none focus:outline-none text-gray-900 placeholder-gray-400 text-[15px] leading-relaxed"
                rows={1}
                style={{ maxHeight: '200px' }}
                disabled={isLoading || isLoadingConversation || Boolean(conversationError)}
              />
              <div className="flex items-center justify-between gap-2 px-2 pb-2">
                <div className="flex items-center gap-1">
                {/* Attach images (students and instructors): also by pasting or dropping them on the box */}
                {canAttachImages && (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={attachments.length + preparingImages >= MAX_IMAGES || isLoading}
                      aria-label="Attach images"
                      title={`Attach up to ${MAX_IMAGES} images (or paste or drop them here). Images aren't saved with the chat.`}
                      className="p-2 rounded-full text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-transparent transition-colors"
                    >
                      <PaperClipIcon className="w-5 h-5" />
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={ACCEPTED_IMAGE_TYPES.join(',')}
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        attachImageFiles(Array.from(e.target.files ?? []));
                        e.target.value = ''; // so the same file can be picked again
                      }}
                    />
                  </>
                )}
                {/* Think toggle: thinking is only shown on streamed answers */}
                {QA_STREAMING ? (
                  <button
                    type="button"
                    onClick={toggleThinking}
                    aria-pressed={thinkingOn}
                    title={thinkingOn ? 'Thinking is on: reasons step by step before answering' : 'Turn on thinking for harder questions'}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm border transition-colors ${
                      thinkingOn
                        ? 'bg-[#630031]/10 border-[#630031]/30 text-[#630031]'
                        : 'bg-white border-gray-200 text-gray-500 hover:text-gray-800 hover:border-gray-300'
                    }`}
                  >
                    <LightbulbIcon className="w-4 h-4" />
                    Think
                  </button>
                ) : <span />}
                </div>
                <button
                  type="submit"
                  aria-label="Send"
                  disabled={(!inputValue.trim() && attachments.length === 0) || isLoading || preparingImages > 0}
                  className={`p-2 rounded-xl transition-all duration-200 ${
                    (inputValue.trim() || attachments.length > 0) && !isLoading && preparingImages === 0
                      ? 'bg-[#630031] text-white hover:bg-[#7a003d] shadow-md hover:shadow-lg'
                      : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                  }`}
                >
                  <SendIcon className="w-5 h-5" />
                </button>
              </div>
            </div>
          </form>
          {attachError && (
            <p className="text-xs text-red-600 mt-2 px-1" role="alert">{attachError}</p>
          )}

          <p className="text-xs text-gray-400 text-center mt-3 pb-2">
            AI can make mistakes. Please verify important information with course materials.
          </p>
        </div>
      </div>
      </div>
    </div>
  );
};

export default Chat;
