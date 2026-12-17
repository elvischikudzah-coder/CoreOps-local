-- A person can add and complete receipts for a colleague. The receipt belongs to the colleague
-- (it is their petty cash); this says who added it when that was someone else.
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS uploaded_by TEXT;
CREATE INDEX IF NOT EXISTS idx_receipts_uploaded_by ON receipts (tenant_id, uploaded_by) WHERE uploaded_by IS NOT NULL;

-- Expense limits (per claim, monthly, auto-approve amount, receipt needed above) are gone.
DELETE FROM group_permissions WHERE feature = 'adm.policies';
DELETE FROM user_overrides WHERE feature = 'adm.policies';
UPDATE expenses SET exception_reason = NULL WHERE status = 'Pending approval' AND exception_reason IN ('Over limit per claim', 'Over monthly limit');
