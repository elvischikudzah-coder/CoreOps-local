-- Notifications are switched off (bell, phone pop-ups and service-done calls). Clear the old ones
-- so nothing is left that nobody can see or act on.
DELETE FROM notifications;
