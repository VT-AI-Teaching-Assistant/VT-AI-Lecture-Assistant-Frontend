// Saved chats API (GET/PATCH/DELETE /chat/conversations)

import { apiService } from '../services/ApiService';
import { ApiResponse, SourceInfo } from './qa';

/** One row of the chat list. Times are ISO instants (UTC, ending in Z). */
export interface ConversationSummary {
  id: string;
  title: string | null;
  courseId: number;
  lastMessageAt: string;
  createdAt: string;
}

export interface ConversationListPage {
  conversations: ConversationSummary[];
  page: number;
  size: number;
  hasMore: boolean;
}

/**
 * One saved message. sources and logId are only set on assistant messages; logId is
 * null when the exchange wasn't logged (grade questions), so it can't be disputed.
 * redacted is true for an answer saved as a placeholder because it may include grades.
 */
export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: SourceInfo[] | null;
  logId: number | null;
  redacted?: boolean;
  thinking?: string | null;
  thinkingMs?: number | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  titleIsCustom: boolean;
  messages: ConversationMessage[];
}

function unwrap<T>(response: ApiResponse<T>, fallback: string): T {
  if (!response.success) {
    throw new Error(response.message || fallback);
  }
  return response.data;
}

export class ChatApiService {
  private static instance: ChatApiService;

  private constructor() {}

  public static getInstance(): ChatApiService {
    if (!ChatApiService.instance) {
      ChatApiService.instance = new ChatApiService();
    }
    return ChatApiService.instance;
  }

  /** The signed-in user's chats in a course, most recently active first. */
  async listConversations(courseId: number, page = 0, size = 50): Promise<ConversationListPage> {
    const response = await apiService.get<ApiResponse<ConversationListPage>>('/chat/conversations', {
      params: { courseId, page, size },
    });
    return unwrap(response, 'Failed to load chats');
  }

  /** One chat with all its messages, oldest first. Rejects with a 404 for unknown or other users' chats. */
  async getConversation(id: string): Promise<ConversationDetail> {
    const response = await apiService.get<ApiResponse<ConversationDetail>>(
      `/chat/conversations/${encodeURIComponent(id)}`
    );
    return unwrap(response, 'Failed to load chat');
  }

  async renameConversation(id: string, title: string): Promise<ConversationSummary> {
    const response = await apiService.patch<ApiResponse<ConversationSummary>>(
      `/chat/conversations/${encodeURIComponent(id)}`,
      { title }
    );
    return unwrap(response, 'Failed to rename chat');
  }

  async deleteConversation(id: string): Promise<void> {
    const response = await apiService.delete<ApiResponse<null>>(`/chat/conversations/${encodeURIComponent(id)}`);
    unwrap(response, 'Failed to delete chat');
  }
}

export const chatApiService = ChatApiService.getInstance();
