-- Kitchen staff are managed by the Company Admin (Groups), no longer in the kitchen portal:
-- the "Kitchen staff and roles" permission goes, and the role descriptions say so.
DELETE FROM group_permissions WHERE feature = 'kit.staff';
DELETE FROM user_overrides WHERE feature = 'kit.staff';
UPDATE groups SET description = 'Runs the kitchen: dashboard, kitchen settings, meal marking. The Company Admin adds and removes kitchen staff.'
 WHERE id IN (SELECT group_id FROM kitchen_roles WHERE role_key = 'manager')
   AND description = 'Runs the kitchen: dashboard, kitchen staff and roles, kitchen settings, meal marking.';
UPDATE groups SET description = 'Supervises daily service: dashboard, kitchen settings (view), meal marking.'
 WHERE id IN (SELECT group_id FROM kitchen_roles WHERE role_key = 'supervisor')
   AND description = 'Supervises daily service: dashboard, kitchen staff list and settings (view), meal marking.';
