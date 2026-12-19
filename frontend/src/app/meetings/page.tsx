"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import Cookies from "js-cookie";
import toast from "react-hot-toast";
import {
  Briefcase,
  Building2,
  Calendar,
  CalendarPlus,
  Clock,
  ExternalLink,
  Loader2,
  User,
  Video,
  XCircle,
} from "lucide-react";
import { job_service, useAppData } from "@/context/AppContext";
import { Meeting } from "@/type";
import Loading from "@/components/loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import ScheduleInterviewDialog from "@/components/schedule-interview-dialog";

type MeetingTab = "upcoming" | "past" | "cancelled";

function formatLocalDate(isoString: string): string {
  return new Date(isoString).toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatLocalTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

const MeetingsPage = () => {
  const { user, isAuth, loading: authLoading } = useAppData();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<MeetingTab>("upcoming");
  const [upcoming, setUpcoming] = useState<Meeting[]>([]);
  const [past, setPast] = useState<Meeting[]>([]);
  const [cancelled, setCancelled] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  useEffect(() => {
    if (!authLoading && !isAuth) {
      router.push("/login");
    }
  }, [authLoading, isAuth, router]);

  const fetchAllMeetings = useCallback(async () => {
    const token = Cookies.get("token");
    if (!token) return;

    setLoading(true);
    setError(null);

    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [upcomingRes, pastRes, cancelledRes] = await Promise.all([
        axios.get(`${job_service}/api/meetings/upcoming`, { headers }),
        axios.get(`${job_service}/api/meetings/past`, { headers }),
        axios.get(`${job_service}/api/meetings/cancelled`, { headers }),
      ]);

      setUpcoming(upcomingRes.data || []);
      setPast(pastRes.data || []);
      setCancelled(cancelledRes.data || []);
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        "Failed to load meetings. Please try again.";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAuth && user) {
      fetchAllMeetings();
    }
  }, [isAuth, user, fetchAllMeetings]);

  const handleCancel = async (meetingId: string) => {
    if (!confirm("Are you sure you want to cancel this meeting?")) return;

    const token = Cookies.get("token");
    setCancellingId(meetingId);
    try {
      const { data } = await axios.patch(
        `${job_service}/api/meetings/${meetingId}/cancel`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      toast.success(data.message || "Meeting cancelled");
      fetchAllMeetings();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to cancel meeting");
    } finally {
      setCancellingId(null);
    }
  };

  if (authLoading || (!isAuth && !authLoading)) {
    return <Loading />;
  }

  const tabs: Array<{ key: MeetingTab; label: string; count: number }> = [
    { key: "upcoming", label: "Upcoming Meetings", count: upcoming.length },
    { key: "past", label: "Past Meetings", count: past.length },
    { key: "cancelled", label: "Cancelled Meetings", count: cancelled.length },
  ];

  const activeList =
    activeTab === "upcoming"
      ? upcoming
      : activeTab === "past"
      ? past
      : cancelled;

  const isRecruiter = user?.role === "recruiter";

  const getStatusStyle = (meeting: Meeting) => {
    if (meeting.status === "cancelled") {
      return "bg-red-100 dark:bg-red-900/30 text-red-600";
    }
    if (
      meeting.status === "completed" ||
      new Date(meeting.scheduled_at).getTime() < Date.now()
    ) {
      return "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300";
    }
    return "bg-green-100 dark:bg-green-900/30 text-green-600";
  };

  const getStatusLabel = (meeting: Meeting) => {
    if (meeting.status === "cancelled") return "Cancelled";
    if (
      meeting.status === "completed" ||
      new Date(meeting.scheduled_at).getTime() < Date.now()
    ) {
      return "Completed";
    }
    return "Scheduled";
  };

  return (
    <div className="min-h-screen bg-secondary/30 py-8 px-4">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold flex items-center gap-3">
              <Video className="text-blue-600" size={32} />
              Meetings
            </h1>
            <p className="text-sm opacity-70 mt-1">
              Manage your {isRecruiter ? "scheduled interviews" : "interviews"}.
              All dates and times are shown in your local timezone.
            </p>
          </div>

          {isRecruiter && (
            <Button
              onClick={() => setScheduleOpen(true)}
              className="gap-2 h-11 bg-blue-600 hover:bg-blue-700 text-white self-start sm:self-auto"
            >
              <CalendarPlus size={18} />
              Schedule Interview
            </Button>
          )}
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b pb-3">
          {tabs.map((tab) => (
            <Button
              key={tab.key}
              type="button"
              variant={activeTab === tab.key ? "default" : "outline"}
              className={`gap-2 ${
                activeTab === tab.key
                  ? "bg-blue-600 hover:bg-blue-700 text-white"
                  : ""
              }`}
              onClick={() => setActiveTab(tab.key)}
            >
              <span>{tab.label}</span>
              <span
                className={`px-2 py-0.5 rounded-full text-xs ${
                  activeTab === tab.key
                    ? "bg-white/20 text-white"
                    : "bg-secondary text-foreground"
                }`}
              >
                {tab.count}
              </span>
            </Button>
          ))}
        </div>

        {/* Error state */}
        {error && (
          <Card className="p-6 border-red-300 bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-300 flex items-center justify-between flex-wrap gap-3">
            <span className="text-sm">{error}</span>
            <Button variant="outline" size="sm" onClick={fetchAllMeetings}>
              Retry
            </Button>
          </Card>
        )}

        {/* Loading / Content */}
        {loading ? (
          <Loading />
        ) : activeList.length === 0 ? (
          <Card className="p-12 text-center border-2">
            <div className="inline-flex items-center justify-center h-16 w-16 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-600 mb-4">
              <Calendar size={30} />
            </div>
            <h2 className="text-lg font-semibold mb-1">
              No {activeTab} meetings
            </h2>
            <p className="text-sm opacity-70 max-w-md mx-auto">
              {activeTab === "upcoming"
                ? isRecruiter
                  ? "Click Schedule Interview above to book a session with a candidate."
                  : "When a recruiter schedules an interview with you, it will appear here."
                : activeTab === "past"
                ? "Completed and past interviews will be listed here."
                : "Cancelled interviews will appear here."}
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {activeList.map((meeting) => {
              const otherPartyLabel = isRecruiter ? "Candidate" : "Interviewer";
              const otherPartyName = isRecruiter
                ? meeting.candidate_name
                : meeting.interviewer_name;
              const otherPartyEmail = isRecruiter
                ? meeting.candidate_email
                : meeting.interviewer_email;
              const isUpcoming =
                meeting.status === "scheduled" &&
                new Date(meeting.scheduled_at).getTime() >= Date.now();

              return (
                <Card
                  key={meeting.meeting_id}
                  className="p-5 border-2 hover:border-blue-500 transition-all flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-lg font-bold flex items-center gap-2 truncate">
                          <Briefcase
                            size={18}
                            className="text-blue-600 shrink-0"
                          />
                          <span className="truncate">{meeting.job_title}</span>
                        </h3>
                        <p className="text-sm opacity-70 flex items-center gap-1.5 mt-0.5">
                          <Building2 size={14} />
                          <span>{meeting.company_name}</span>
                        </p>
                      </div>

                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 ${getStatusStyle(
                          meeting
                        )}`}
                      >
                        {getStatusLabel(meeting)}
                      </span>
                    </div>

                    <div className="p-3 rounded-lg bg-secondary/50 border space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <User size={15} className="text-blue-600 shrink-0" />
                        <span className="opacity-70">{otherPartyLabel}:</span>
                        <span className="font-medium truncate">
                          {otherPartyName}
                        </span>
                        <span className="text-xs opacity-60 truncate hidden sm:inline">
                          ({otherPartyEmail})
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <Calendar size={14} className="text-blue-600" />
                          <span>{formatLocalDate(meeting.scheduled_at)}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Clock size={14} className="text-blue-600" />
                          <span>
                            {formatLocalTime(meeting.scheduled_at)} •{" "}
                            {meeting.duration} min
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
                    {isUpcoming && (
                      <>
                        <a
                          href={meeting.meet_link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1"
                        >
                          <Button className="w-full gap-2 bg-blue-600 hover:bg-blue-700 text-white">
                            <Video size={16} />
                            Join Meeting
                            <ExternalLink size={13} />
                          </Button>
                        </a>

                        <Button
                          type="button"
                          variant="outline"
                          disabled={cancellingId === meeting.meeting_id}
                          onClick={() => handleCancel(meeting.meeting_id)}
                          className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          {cancellingId === meeting.meeting_id ? (
                            <Loader2 size={15} className="animate-spin" />
                          ) : (
                            <XCircle size={15} />
                          )}
                          Cancel
                        </Button>
                      </>
                    )}

                    {!isUpcoming && (
                      <a
                        href={meeting.meet_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-blue-600 hover:underline flex items-center gap-1"
                      >
                        <ExternalLink size={12} />
                        Meeting Link
                      </a>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {isRecruiter && (
        <ScheduleInterviewDialog
          open={scheduleOpen}
          onOpenChange={setScheduleOpen}
          onScheduled={fetchAllMeetings}
        />
      )}
    </div>
  );
};

export default MeetingsPage;
