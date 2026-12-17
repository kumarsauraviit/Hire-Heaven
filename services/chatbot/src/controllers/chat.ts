import crypto from "node:crypto";
import { AIMessage, BaseMessage, HumanMessage } from "@langchain/core/messages";
import { chatbotGraph, extractMessageText } from "../graph.js";
import { pool, sql } from "../utils/db.js";
import ErrorHandler from "../utils/errorHandler.js";
import { TryCatch } from "../utils/TryCatch.js";

interface StoredMessageRow {
  message_id: number;
  thread_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

/** Converts PostgreSQL chat rows into LangChain BaseMessage objects for LangGraph. */
function toLangChainMessages(rows: StoredMessageRow[]): BaseMessage[] {
  return rows.map((row) =>
    row.role === "user"
      ? new HumanMessage(row.content)
      : new AIMessage(row.content)
  );
}

export const sendMessage = TryCatch(async (req, res) => {
  const { message, threadId: rawThreadId, userId } = req.body as {
    message?: string;
    threadId?: string;
    userId?: number | null;
  };

  const trimmedMessage = message?.trim();
  if (!trimmedMessage) {
    throw new ErrorHandler(400, "Message is required");
  }

  const threadId =
    rawThreadId && rawThreadId.trim().length > 0
      ? rawThreadId.trim()
      : crypto.randomUUID();

  // Ensure thread exists before loading history
  const threadTitle = trimmedMessage.slice(0, 80);
  await sql`
    INSERT INTO chat_threads (thread_id, user_id, title)
    VALUES (${threadId}, ${userId ?? null}, ${threadTitle})
    ON CONFLICT (thread_id) DO NOTHING
  `;

  // 1. Load Thread History from PostgreSQL
  const historyRows = (await sql`
    SELECT message_id, thread_id, role, content, created_at
    FROM chat_messages
    WHERE thread_id = ${threadId}
    ORDER BY created_at ASC, message_id ASC
  `) as StoredMessageRow[];

  const historyMessages = toLangChainMessages(historyRows);

  // 2. Run LangGraph StateGraph with loaded history + new user message
  const result = await chatbotGraph.invoke({
    messages: [...historyMessages, new HumanMessage(trimmedMessage)],
  });

  const lastMessage = result.messages[result.messages.length - 1];
  const reply = lastMessage ? extractMessageText(lastMessage) : "";

  if (!reply) {
    throw new ErrorHandler(502, "Empty response returned from Groq model");
  }

  // 3. Save both user and assistant messages in PostgreSQL atomically
  const client = await pool.connect();
  let savedUserMessage: StoredMessageRow;
  let savedAssistantMessage: StoredMessageRow;

  try {
    await client.query("BEGIN");

    const userInsert = await client.query(
      `INSERT INTO chat_messages (thread_id, role, content)
       VALUES ($1, 'user', $2)
       RETURNING message_id, thread_id, role, content, created_at`,
      [threadId, trimmedMessage]
    );
    savedUserMessage = userInsert.rows[0];

    const assistantInsert = await client.query(
      `INSERT INTO chat_messages (thread_id, role, content)
       VALUES ($1, 'assistant', $2)
       RETURNING message_id, thread_id, role, content, created_at`,
      [threadId, reply]
    );
    savedAssistantMessage = assistantInsert.rows[0];

    await client.query(
      `UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE thread_id = $1`,
      [threadId]
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  res.json({
    threadId,
    reply,
    userMessage: savedUserMessage,
    assistantMessage: savedAssistantMessage,
  });
});

export const getThreads = TryCatch(async (req, res) => {
  const userIdParam = req.query.userId as string | undefined;

  const threads = userIdParam
    ? await sql`
        SELECT t.thread_id, t.user_id, t.title, t.created_at, t.updated_at,
               COUNT(m.message_id)::int AS message_count
        FROM chat_threads t
        LEFT JOIN chat_messages m ON t.thread_id = m.thread_id
        WHERE t.user_id = ${Number(userIdParam)}
        GROUP BY t.thread_id
        ORDER BY t.updated_at DESC
        LIMIT 30
      `
    : await sql`
        SELECT t.thread_id, t.user_id, t.title, t.created_at, t.updated_at,
               COUNT(m.message_id)::int AS message_count
        FROM chat_threads t
        LEFT JOIN chat_messages m ON t.thread_id = m.thread_id
        GROUP BY t.thread_id
        ORDER BY t.updated_at DESC
        LIMIT 30
      `;

  res.json(threads);
});

export const getThreadHistory = TryCatch(async (req, res) => {
  const threadId = Array.isArray(req.params.threadId)
    ? req.params.threadId[0]
    : req.params.threadId;

  if (!threadId) {
    throw new ErrorHandler(400, "threadId is required");
  }

  const [thread] = await sql`
    SELECT thread_id, user_id, title, created_at, updated_at
    FROM chat_threads
    WHERE thread_id = ${threadId}
  `;

  if (!thread) {
    return res.json({
      threadId,
      thread: null,
      messages: [],
    });
  }

  const messages = await sql`
    SELECT message_id, thread_id, role, content, created_at
    FROM chat_messages
    WHERE thread_id = ${threadId}
    ORDER BY created_at ASC, message_id ASC
  `;

  res.json({
    threadId,
    thread,
    messages,
  });
});

export const deleteThread = TryCatch(async (req, res) => {
  const threadId = Array.isArray(req.params.threadId)
    ? req.params.threadId[0]
    : req.params.threadId;

  if (!threadId) {
    throw new ErrorHandler(400, "threadId is required");
  }

  await sql`DELETE FROM chat_threads WHERE thread_id = ${threadId}`;

  res.json({ message: "Conversation thread deleted" });
});
