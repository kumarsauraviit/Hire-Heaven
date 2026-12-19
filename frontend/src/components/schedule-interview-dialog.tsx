"use client";

import React, { FormEvent, useEffect, useState } from "react";
import axios from "axios";
import Cookies from "js-cookie";
import toast from "react-hot-toast";
import { CalendarPlus, Clock, Loader2, User, Briefcase } from "lucide-react";
import { job_service } from "@/context/AppContext";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface JobOption {
  job_id: number;
  title: string;
  company_name: string;
  is_active: boolean;
}

interface ApplicantOption {
  job_id: number;
  candidate_id: number;
  name: string;
  email: string;
  application_status: string;
}

interface ScheduleInterviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScheduled?: () => void;
  defaultJobId?: number;
  defaultJobTitle?: string;
  defaultCandidateId?: number;
  defaultCandidateLabel?: string;
}

function getDefaultDateTimeLocal(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(Math.ceil(date.getMinutes() / 15) * 15, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const ScheduleInterviewDialog: React.FC<ScheduleInterviewDialogProps> = ({
  open,
  onOpenChange,
  onScheduled,
  defaultJobId,
  defaultJobTitle,
  defaultCandidateId,
  defaultCandidateLabel,
}) => {
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [applicants, setApplicants] = useState<ApplicantOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);

  const [jobId, setJobId] = useState<string>(
    defaultJobId ? String(defaultJobId) : ""
  );
  const [candidateId, setCandidateId] = useState<string>(
    defaultCandidateId ? String(defaultCandidateId) : ""
  );
  const [scheduledAt, setScheduledAt] = useState<string>(
    getDefaultDateTimeLocal()
  );
  const [duration, setDuration] = useState<string>("45");
  const [submitting, setSubmitting] = useState(false);

  const isLocked = Boolean(defaultJobId && defaultCandidateId);

  useEffect(() => {
    if (!open) return;

    setJobId(defaultJobId ? String(defaultJobId) : "");
    setCandidateId(defaultCandidateId ? String(defaultCandidateId) : "");
    setScheduledAt(getDefaultDateTimeLocal());
    setDuration("45");

    if (isLocked) return;

    const token = Cookies.get("token");
    setLoadingOptions(true);
    axios
      .get(`${job_service}/api/meetings/form-options`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      .then(({ data }) => {
        setJobs(data.jobs || []);
        setApplicants(data.applicants || []);
      })
      .catch((error) => {
        toast.error(
          error?.response?.data?.message || "Failed to load jobs and applicants"
        );
      })
      .finally(() => setLoadingOptions(false));
  }, [open, defaultJobId, defaultCandidateId, isLocked]);

  const filteredApplicants = jobId
    ? applicants.filter((a) => String(a.job_id) === jobId)
    : [];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!jobId || !candidateId || !scheduledAt || !duration) {
      toast.error("Please fill in all required fields");
      return;
    }

    const parsedDate = new Date(scheduledAt);
    if (Number.isNaN(parsedDate.getTime())) {
      toast.error("Please select a valid date and time");
      return;
    }

    if (parsedDate.getTime() <= Date.now()) {
      toast.error("Cannot schedule a meeting in the past");
      return;
    }

    const durationNum = Number(duration);
    if (
      !Number.isInteger(durationNum) ||
      durationNum < 15 ||
      durationNum > 480
    ) {
      toast.error("Duration must be between 15 and 480 minutes");
      return;
    }

    const token = Cookies.get("token");
    setSubmitting(true);
    try {
      const { data } = await axios.post(
        `${job_service}/api/meetings`,
        {
          job_id: Number(jobId),
          candidate_id: Number(candidateId),
          scheduled_at: parsedDate.toISOString(), // Always stored in UTC
          duration: durationNum,
        },
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      toast.success(data.message || "Interview scheduled successfully");
      onOpenChange(false);
      onScheduled?.();
    } catch (error: any) {
      toast.error(
        error?.response?.data?.message || "Failed to schedule interview"
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <CalendarPlus className="text-blue-600" size={22} />
            Schedule Interview
          </DialogTitle>
          <DialogDescription>
            Choose a job, candidate, date, time (in your local timezone), and
            duration. A unique meeting link will be generated automatically.
          </DialogDescription>
        </DialogHeader>

        {loadingOptions ? (
          <div className="flex items-center justify-center py-8 gap-2 text-sm opacity-70">
            <Loader2 className="animate-spin" size={18} />
            Loading your jobs and applicants...
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 py-2">
            <div className="space-y-2">
              <Label
                htmlFor="meeting-job"
                className="text-sm font-medium flex items-center gap-2"
              >
                <Briefcase size={15} /> Job Posting
              </Label>
              {isLocked ? (
                <Input
                  id="meeting-job"
                  value={defaultJobTitle || `Job #${defaultJobId}`}
                  disabled
                  className="h-11"
                />
              ) : (
                <select
                  id="meeting-job"
                  value={jobId}
                  onChange={(e) => {
                    setJobId(e.target.value);
                    setCandidateId("");
                  }}
                  required
                  className="w-full h-11 px-3 border rounded-md bg-background text-sm"
                >
                  <option value="">Select a job posting</option>
                  {jobs.map((j) => (
                    <option key={j.job_id} value={String(j.job_id)}>
                      {j.title} — {j.company_name}
                      {j.is_active ? "" : " (Closed)"}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="meeting-candidate"
                className="text-sm font-medium flex items-center gap-2"
              >
                <User size={15} /> Candidate
              </Label>
              {isLocked ? (
                <Input
                  id="meeting-candidate"
                  value={
                    defaultCandidateLabel || `Candidate #${defaultCandidateId}`
                  }
                  disabled
                  className="h-11"
                />
              ) : (
                <select
                  id="meeting-candidate"
                  value={candidateId}
                  onChange={(e) => setCandidateId(e.target.value)}
                  disabled={!jobId}
                  required
                  className="w-full h-11 px-3 border rounded-md bg-background text-sm disabled:opacity-50"
                >
                  <option value="">
                    {jobId
                      ? filteredApplicants.length > 0
                        ? "Select an applicant"
                        : "No applicants for this job yet"
                      : "Select a job posting first"}
                  </option>
                  {filteredApplicants.map((a) => (
                    <option key={a.candidate_id} value={String(a.candidate_id)}>
                      {a.name} ({a.email}) — {a.application_status}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="meeting-datetime" className="text-sm font-medium">
                  Date &amp; Time
                </Label>
                <Input
                  id="meeting-datetime"
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  required
                  className="h-11"
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="meeting-duration"
                  className="text-sm font-medium flex items-center gap-1.5"
                >
                  <Clock size={14} /> Duration (minutes)
                </Label>
                <Input
                  id="meeting-duration"
                  type="number"
                  min={15}
                  max={480}
                  step={5}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  required
                  className="h-11"
                />
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting || !jobId || !candidateId}
                className="bg-blue-600 hover:bg-blue-700 text-white gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Scheduling...
                  </>
                ) : (
                  <>
                    <CalendarPlus size={16} />
                    Schedule Interview
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ScheduleInterviewDialog;
