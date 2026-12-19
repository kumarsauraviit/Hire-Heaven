import express from "express";
import jobRoutes from "./routes/job.js";
import meetingRoutes from "./routes/meeting.js";
import cors from "cors";

const app = express();

app.use(cors());

app.use(express.json());

app.use("/api/job", jobRoutes);
app.use("/api/meetings", meetingRoutes);

export default app;
