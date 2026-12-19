import crypto from "node:crypto";
import { AuthenticatedRequest } from "../middlewares/auth.js";
import { sql } from "../utils/db.js";
import ErrorHandler from "../utils/errorHandler.js";
import { TryCatch } from "../utils/TryCatch.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MEETING_SELECT = `
  SELECT
    m.meeting_id,
    m.job_id,
    m.candidate_id,
    m.interviewer_id,
    m.scheduled_at,
    m.duration,
    m.meet_link,
    m.status,
    m.created_at,
    m.updated_at,
    j.title AS job_title,
    j.role AS job_role,
    c.name AS company_name,
    c.logo AS company_logo,
    cand.name AS candidate_name,
    cand.email AS candidate_email,
    intr.name AS interviewer_name,
    intr.email AS interviewer_email
  FROM meetings m
  JOIN jobs j ON j.job_id = m.job_id
  JOIN companies c ON c.company_id = j.company_id
  JOIN users cand ON cand.user_id = m.candidate_id
  JOIN users intr ON intr.user_id = m.interviewer_id
`;

function generateUniqueMeetLink(): string {
  const token = crypto.randomBytes(6).toString("hex");
  return `https://meet.jit.si/hireheaven-${token}`;
}

export const getMeetingFormOptions = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    if (user.role !== "recruiter") {
      throw new ErrorHandler(
        403,
        "Forbidden: Only recruiters can schedule interviews"
      );
    }

    const jobs = await sql`
      SELECT j.job_id, j.title, c.name AS company_name, j.is_active
      FROM jobs j
      JOIN companies c ON c.company_id = j.company_id
      WHERE j.posted_by_recuriter_id = ${user.user_id}
      ORDER BY j.created_at DESC
    `;

    const applicants = await sql`
      SELECT
        a.job_id,
        u.user_id AS candidate_id,
        u.name,
        u.email,
        a.status AS application_status
      FROM applications a
      JOIN jobs j ON j.job_id = a.job_id
      JOIN users u ON u.user_id = a.applicant_id
      WHERE j.posted_by_recuriter_id = ${user.user_id}
      ORDER BY a.applied_at DESC
    `;

    res.json({ jobs, applicants });
  }
);

export const createMeeting = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    if (user.role !== "recruiter") {
      throw new ErrorHandler(
        403,
        "Forbidden: Only authorized recruiters can create meetings"
      );
    }

    const { job_id, candidate_id, scheduled_at, duration } = req.body;

    const jobIdNum = Number(job_id);
    const candidateIdNum = Number(candidate_id);
    const durationNum = Number(duration);

    if (!Number.isInteger(jobIdNum) || jobIdNum <= 0) {
      throw new ErrorHandler(400, "A valid job_id is required");
    }

    if (!Number.isInteger(candidateIdNum) || candidateIdNum <= 0) {
      throw new ErrorHandler(400, "A valid candidate_id is required");
    }

    if (!scheduled_at || typeof scheduled_at !== "string") {
      throw new ErrorHandler(400, "A valid scheduled_at timestamp is required");
    }

    const scheduledDate = new Date(scheduled_at);
    if (Number.isNaN(scheduledDate.getTime())) {
      throw new ErrorHandler(400, "scheduled_at must be a valid date/time");
    }

    if (scheduledDate.getTime() <= Date.now()) {
      throw new ErrorHandler(
        400,
        "Cannot schedule a meeting in the past. Please choose a future date and time."
      );
    }

    if (
      !Number.isInteger(durationNum) ||
      durationNum < 15 ||
      durationNum > 480
    ) {
      throw new ErrorHandler(
        400,
        "Duration must be an integer between 15 and 480 minutes"
      );
    }

    // Verify recruiter owns the job
    const [job] = await sql`
      SELECT job_id, posted_by_recuriter_id
      FROM jobs
      WHERE job_id = ${jobIdNum}
    `;

    if (!job) {
      throw new ErrorHandler(404, "Job not found");
    }

    if (job.posted_by_recuriter_id !== user.user_id) {
      throw new ErrorHandler(
        403,
        "Forbidden: You can only schedule interviews for your own job postings"
      );
    }

    // Verify candidate exists and is a jobseeker
    const [candidate] = await sql`
      SELECT user_id, role
      FROM users
      WHERE user_id = ${candidateIdNum}
    `;

    if (!candidate) {
      throw new ErrorHandler(404, "Candidate not found");
    }

    if (candidate.role !== "jobseeker") {
      throw new ErrorHandler(
        400,
        "Selected candidate must have a jobseeker account"
      );
    }

    const meetingId = crypto.randomUUID();
    const meetLink = generateUniqueMeetLink();
    const scheduledAtUtc = scheduledDate.toISOString();

    await sql`
      INSERT INTO meetings (
        meeting_id,
        job_id,
        candidate_id,
        interviewer_id,
        scheduled_at,
        duration,
        meet_link,
        status
      )
      VALUES (
        ${meetingId},
        ${jobIdNum},
        ${candidateIdNum},
        ${user.user_id},
        ${scheduledAtUtc},
        ${durationNum},
        ${meetLink},
        'scheduled'
      )
    `;

    const [meeting] = await sql.query(
      `${MEETING_SELECT} WHERE m.meeting_id = $1`,
      [meetingId]
    );

    res.status(201).json({
      message: "Interview scheduled successfully",
      meeting,
    });
  }
);

export const getUpcomingMeetings = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    const ownerColumn =
      user.role === "recruiter" ? "m.interviewer_id" : "m.candidate_id";

    const meetings = await sql.query(
      `${MEETING_SELECT}
       WHERE ${ownerColumn} = $1
         AND m.status = 'scheduled'
         AND m.scheduled_at >= NOW()
       ORDER BY m.scheduled_at ASC`,
      [user.user_id]
    );

    res.json(meetings);
  }
);

export const getPastMeetings = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    const ownerColumn =
      user.role === "recruiter" ? "m.interviewer_id" : "m.candidate_id";

    const meetings = await sql.query(
      `${MEETING_SELECT}
       WHERE ${ownerColumn} = $1
         AND (
           m.status = 'completed'
           OR (m.status = 'scheduled' AND m.scheduled_at < NOW())
         )
       ORDER BY m.scheduled_at DESC`,
      [user.user_id]
    );

    res.json(meetings);
  }
);

export const getCancelledMeetings = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    const ownerColumn =
      user.role === "recruiter" ? "m.interviewer_id" : "m.candidate_id";

    const meetings = await sql.query(
      `${MEETING_SELECT}
       WHERE ${ownerColumn} = $1
         AND m.status = 'cancelled'
       ORDER BY m.scheduled_at DESC`,
      [user.user_id]
    );

    res.json(meetings);
  }
);

export const getMeetingById = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    const meetingId = Array.isArray(req.params.meetingId)
      ? req.params.meetingId[0]
      : req.params.meetingId;

    if (!meetingId || !UUID_REGEX.test(meetingId)) {
      throw new ErrorHandler(400, "Invalid meeting ID format");
    }

    const [meeting] = await sql.query(
      `${MEETING_SELECT} WHERE m.meeting_id = $1`,
      [meetingId]
    );

    if (!meeting) {
      throw new ErrorHandler(404, "Meeting not found");
    }

    if (
      meeting.interviewer_id !== user.user_id &&
      meeting.candidate_id !== user.user_id
    ) {
      throw new ErrorHandler(
        403,
        "Forbidden: You are not authorized to view this meeting"
      );
    }

    res.json(meeting);
  }
);

export const cancelMeeting = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;
    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    const meetingId = Array.isArray(req.params.meetingId)
      ? req.params.meetingId[0]
      : req.params.meetingId;

    if (!meetingId || !UUID_REGEX.test(meetingId)) {
      throw new ErrorHandler(400, "Invalid meeting ID format");
    }

    const [existing] = await sql`
      SELECT meeting_id, interviewer_id, candidate_id, status
      FROM meetings
      WHERE meeting_id = ${meetingId}
    `;

    if (!existing) {
      throw new ErrorHandler(404, "Meeting not found");
    }

    if (
      existing.interviewer_id !== user.user_id &&
      existing.candidate_id !== user.user_id
    ) {
      throw new ErrorHandler(
        403,
        "Forbidden: You are not authorized to cancel this meeting"
      );
    }

    if (existing.status !== "scheduled") {
      throw new ErrorHandler(
        400,
        `Cannot cancel a meeting that is already ${existing.status}`
      );
    }

    await sql`
      UPDATE meetings
      SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
      WHERE meeting_id = ${meetingId}
    `;

    const [meeting] = await sql.query(
      `${MEETING_SELECT} WHERE m.meeting_id = $1`,
      [meetingId]
    );

    res.json({
      message: "Meeting cancelled successfully",
      meeting,
    });
  }
);
