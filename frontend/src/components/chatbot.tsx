"use client";

import React, { FormEvent, useEffect, useRef, useState } from "react";
import axios from "axios";
import {
  Bot,
  History,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { chatbot_service, useAppData } from "@/context/AppContext";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface ChatMessage {
  message_id?: number;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
}

interface ChatThread {
  thread_id: string;
  title: string | null;
  message_count: number;
  updated_at: string;
}

const STORAGE_KEY = "hireheaven_chat_thread_id";

function createThreadId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `thread-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const Chatbot = () => {
  const { user } = useAppData();

  const [isOpen, setIsOpen] = useState(false);
  const [showThreads, setShowThreads] = useState(false);
  const [threadId, setThreadId] = useState<string>("");
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const saved =
      typeof window !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    if (saved) {
      setThreadId(saved);
    } else {
      const id = createThreadId();
      setThreadId(id);
      if (typeof window !== "undefined") {
        localStorage.setItem(STORAGE_KEY, id);
      }
    }
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending, isOpen]);

  async function fetchThreadHistory(targetThreadId: string) {
    if (!targetThreadId) return;
    setLoadingHistory(true);
    try {
      const { data } = await axios.get(
        `${chatbot_service}/api/chat/threads/${encodeURIComponent(targetThreadId)}`
      );
      setMessages(data.messages || []);
    } catch (error) {
      console.error("Failed to load chat history:", error);
    } finally {
      setLoadingHistory(false);
    }
  }

  async function fetchThreads() {
    try {
      const query = user?.user_id ? `?userId=${user.user_id}` : "";
      const { data } = await axios.get(
        `${chatbot_service}/api/chat/threads${query}`
      );
      setThreads(data || []);
    } catch (error) {
      console.error("Failed to load threads:", error);
    }
  }

  useEffect(() => {
    if (isOpen && threadId) {
      fetchThreadHistory(threadId);
      fetchThreads();
    }
  }, [isOpen, threadId]);

  const startNewChat = () => {
    const newId = createThreadId();
    setThreadId(newId);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, newId);
    }
    setMessages([]);
    setShowThreads(false);
  };

  const selectThread = (id: string) => {
    setThreadId(id);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, id);
    }
    setShowThreads(false);
  };

  const handleDeleteThread = async (
    e: React.MouseEvent,
    targetId: string
  ) => {
    e.stopPropagation();
    try {
      await axios.delete(
        `${chatbot_service}/api/chat/threads/${encodeURIComponent(targetId)}`
      );
      setThreads((prev) => prev.filter((t) => t.thread_id !== targetId));
      if (targetId === threadId) {
        startNewChat();
      }
      toast.success("Thread deleted");
    } catch (error: any) {
      toast.error(error?.response?.data?.message || "Failed to delete thread");
    }
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    const activeThreadId = threadId || createThreadId();
    if (!threadId) {
      setThreadId(activeThreadId);
      localStorage.setItem(STORAGE_KEY, activeThreadId);
    }

    const optimisticUserMsg: ChatMessage = {
      role: "user",
      content: trimmed,
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setInput("");
    setSending(true);

    try {
      const { data } = await axios.post(`${chatbot_service}/api/chat`, {
        message: trimmed,
        threadId: activeThreadId,
        userId: user?.user_id ?? null,
      });

      if (data.threadId && data.threadId !== activeThreadId) {
        setThreadId(data.threadId);
        localStorage.setItem(STORAGE_KEY, data.threadId);
      }

      setMessages((prev) => [
        ...prev,
        {
          message_id: data.assistantMessage?.message_id,
          role: "assistant",
          content: data.reply,
          created_at: data.assistantMessage?.created_at,
        },
      ]);
      fetchThreads();
    } catch (error: any) {
      const errMsg =
        error?.response?.data?.message ||
        "Could not reach chatbot service (port 5005).";
      toast.error(errMsg);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Error: ${errMsg}`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-50">
      {!isOpen ? (
        <Button
          onClick={() => setIsOpen(true)}
          size="lg"
          className="rounded-full h-14 px-5 shadow-xl bg-blue-600 hover:bg-blue-700 text-white gap-2"
          aria-label="Open AI Chatbot"
        >
          <MessageSquare size={20} />
          <span className="font-medium">AI Assistant</span>
        </Button>
      ) : (
        <div className="w-[360px] sm:w-[400px] h-[540px] rounded-2xl border-2 bg-background shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="bg-blue-600 text-white px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                <Bot size={20} />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm leading-tight">
                  HireHeaven Chatbot
                </h3>
                <p className="text-[11px] text-blue-100 truncate">
                  Groq + LangGraph • Thread {threadId.slice(0, 8)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-white hover:bg-white/20 hover:text-white"
                onClick={() => setShowThreads((prev) => !prev)}
                title="Conversation Threads"
              >
                <History size={16} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-white hover:bg-white/20 hover:text-white"
                onClick={startNewChat}
                title="New Conversation"
              >
                <Plus size={16} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-white hover:bg-white/20 hover:text-white"
                onClick={() => setIsOpen(false)}
                title="Close Chat"
              >
                <X size={16} />
              </Button>
            </div>
          </div>

          {/* Body: Thread History List or Active Messages */}
          {showThreads ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-secondary/20">
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="text-xs font-semibold uppercase tracking-wider opacity-70">
                  Saved Threads
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1"
                  onClick={startNewChat}
                >
                  <Plus size={12} /> New Chat
                </Button>
              </div>

              {threads.length === 0 ? (
                <p className="text-xs opacity-60 text-center py-8">
                  No saved conversations yet.
                </p>
              ) : (
                threads.map((t) => (
                  <div
                    key={t.thread_id}
                    onClick={() => selectThread(t.thread_id)}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      t.thread_id === threadId
                        ? "border-blue-500 bg-blue-50 dark:bg-blue-950/30"
                        : "bg-background hover:border-blue-400"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">
                        {t.title || "Untitled conversation"}
                      </p>
                      <p className="text-[11px] opacity-60">
                        {t.message_count} messages
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-red-500 hover:text-red-600 shrink-0"
                      onClick={(e) => handleDeleteThread(e, t.thread_id)}
                      title="Delete thread"
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-secondary/20">
              {loadingHistory ? (
                <div className="flex items-center justify-center h-full text-sm opacity-70 gap-2">
                  <Loader2 size={16} className="animate-spin" />
                  Loading conversation...
                </div>
              ) : messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 opacity-75">
                  <div className="h-12 w-12 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-600 flex items-center justify-center mb-3">
                    <Bot size={24} />
                  </div>
                  <p className="text-sm font-semibold mb-1">
                    Ask HireHeaven Assistant
                  </p>
                  <p className="text-xs opacity-75">
                    Powered by LangGraph + Groq. Your conversation history is
                    saved automatically by thread ID.
                  </p>
                </div>
              ) : (
                messages.map((m, idx) => (
                  <div
                    key={m.message_id ?? idx}
                    className={`flex items-start gap-2 ${
                      m.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    {m.role === "assistant" && (
                      <div className="h-7 w-7 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                        <Bot size={15} />
                      </div>
                    )}

                    <div
                      className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap leading-relaxed ${
                        m.role === "user"
                          ? "bg-blue-600 text-white rounded-br-sm"
                          : "bg-background border rounded-bl-sm"
                      }`}
                    >
                      {m.content}
                    </div>

                    {m.role === "user" && (
                      <div className="h-7 w-7 rounded-full bg-secondary flex items-center justify-center shrink-0 mt-0.5">
                        <UserIcon size={15} />
                      </div>
                    )}
                  </div>
                ))
              )}

              {sending && (
                <div className="flex items-start gap-2">
                  <div className="h-7 w-7 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 flex items-center justify-center shrink-0">
                    <Bot size={15} />
                  </div>
                  <div className="bg-background border rounded-2xl rounded-bl-sm px-3.5 py-2 text-sm flex items-center gap-2 opacity-75">
                    <Loader2 size={14} className="animate-spin" />
                    Thinking...
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}

          {/* Input */}
          <form
            onSubmit={handleSend}
            className="p-3 border-t bg-background flex items-center gap-2"
          >
            <Input
              type="text"
              placeholder="Ask a question..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              className="h-10"
            />
            <Button
              type="submit"
              size="icon"
              disabled={sending || !input.trim()}
              className="h-10 w-10 shrink-0 bg-blue-600 hover:bg-blue-700 text-white"
              aria-label="Send message"
            >
              <Send size={16} />
            </Button>
          </form>
        </div>
      )}
    </div>
  );
};

export default Chatbot;
