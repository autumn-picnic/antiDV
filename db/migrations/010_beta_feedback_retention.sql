-- Apply before deploying Feedback's beta eligibility query.
BEGIN;
GRANT SELECT (response_id, completed_at) ON public.conversation_turn_retention TO xiaoan_feedback_web;
COMMIT;
