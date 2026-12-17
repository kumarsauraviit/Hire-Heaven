import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import chatRoutes from "./routes/chat.js";
import { sql } from "./utils/db.js";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "chatbot" });
});

app.use("/api/chat", chatRoutes);

async function initDb() {
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS chat_threads (
        thread_id VARCHAR(128) PRIMARY KEY,
        user_id INTEGER,
        title VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS chat_messages (
        message_id SERIAL PRIMARY KEY,
        thread_id VARCHAR(128) NOT NULL REFERENCES chat_threads(thread_id) ON DELETE CASCADE,
        role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_chat_messages_thread_created
      ON chat_messages (thread_id, created_at, message_id)
    `;

    console.log("✅ Chatbot database tables checked/created successfully");
  } catch (error) {
    console.error("❌ Error initializing chatbot database", error);
    process.exit(1);
  }
}

const port = process.env.PORT || 5005;

initDb().then(() => {
  app.listen(port, () => {
    console.log(`Chatbot service is running on http://localhost:${port}`);
  });
});
