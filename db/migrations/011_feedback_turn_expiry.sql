-- Apply before deploying Feedback queries that read the current turn deadline.
BEGIN;
GRANT SELECT (expires_at) ON public.conversation_turn_retention TO xiaoan_feedback_web;
COMMIT;
