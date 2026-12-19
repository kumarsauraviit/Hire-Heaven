Column	Data type	Description
meeting_id	UUID	Primary key
job_id	UUID	Reference to job
candidate_id	UUID	Reference to candidate
interviewer_id	UUID	Reference to recruiter/interviewer
scheduled_at	TIMESTAMPTZ	Meeting date and time
duration	INT	Meeting duration in minutes
meet_link	VARCHAR	Random meeting link for now
status	VARCHAR	scheduled, completed, cancelled
created_at	TIMESTAMPTZ	Record creation time
updated_at	TIMESTAMPTZ	Last update time