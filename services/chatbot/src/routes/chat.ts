import express from "express";
import {
  deleteThread,
  getThreadHistory,
  getThreads,
  sendMessage,
} from "../controllers/chat.js";

const router = express.Router();

router.post("/", sendMessage);
router.get("/threads", getThreads);
router.get("/threads/:threadId", getThreadHistory);
router.delete("/threads/:threadId", deleteThread);

export default router;
