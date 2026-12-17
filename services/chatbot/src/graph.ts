import { ChatGroq } from "@langchain/groq";
import { SystemMessage, BaseMessage } from "@langchain/core/messages";
import { MessagesAnnotation, StateGraph, START, END } from "@langchain/langgraph";
import dotenv from "dotenv";
import ErrorHandler from "./utils/errorHandler.js";

dotenv.config();

const SYSTEM_PROMPT = `You are HireHeaven AI Assistant, a helpful, concise career and job portal assistant for job seekers and recruiters on HireHeaven.
Answer clearly and accurately. Keep responses structured and easy to read.`;

function getGroqModel() {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new ErrorHandler(
      503,
      "GROQ_API_KEY is missing in services/chatbot/.env. Please add a valid Groq API key and restart the chatbot service."
    );
  }

  return new ChatGroq({
    apiKey,
    model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    temperature: 0.4,
  });
}

/** LangGraph node that invokes ChatGroq with system instructions and thread messages. */
async function callGroqModel(state: typeof MessagesAnnotation.State) {
  const llm = getGroqModel();
  const messages: BaseMessage[] = [
    new SystemMessage(SYSTEM_PROMPT),
    ...state.messages,
  ];
  const response = await llm.invoke(messages);
  return { messages: [response] };
}

const workflow = new StateGraph(MessagesAnnotation)
  .addNode("chatbot", callGroqModel)
  .addEdge(START, "chatbot")
  .addEdge("chatbot", END);

export const chatbotGraph = workflow.compile();

/** Normalizes LangChain message content (string or structured content blocks) into plain text. */
export function extractMessageText(message: BaseMessage): string {
  if (typeof message.content === "string") {
    return message.content;
  }

  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .join("")
      .trim();
  }

  return String(message.content ?? "");
}
