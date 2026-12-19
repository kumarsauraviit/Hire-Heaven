import express from "express";
import { isAuth } from "../middlewares/auth.js";
import {
  cancelMeeting,
  createMeeting,
  getCancelledMeetings,
  getMeetingById,
  getMeetingFormOptions,
  getPastMeetings,
  getUpcomingMeetings,
} from "../controllers/meeting.js";

const router = express.Router();

router.post("/", isAuth, createMeeting);
router.get("/form-options", isAuth, getMeetingFormOptions);
router.get("/upcoming", isAuth, getUpcomingMeetings);
router.get("/past", isAuth, getPastMeetings);
router.get("/cancelled", isAuth, getCancelledMeetings);
router.get("/:meetingId", isAuth, getMeetingById);
router.patch("/:meetingId/cancel", isAuth, cancelMeeting);

export default router;
