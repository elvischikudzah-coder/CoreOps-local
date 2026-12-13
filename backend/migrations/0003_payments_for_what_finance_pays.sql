-- Payments now holds only what Finance pays out: petty cash floats and garages' invoices.
-- Expense claims were already paid by the employee; their receipts stay in Finance → Receipts.
DELETE FROM payments WHERE source_type = 'expense';

-- Garage invoices already sent to Finance wait on Payments.
INSERT INTO payments (id, tenant_id, source_type, source_id, payee, amount, currency, status, created_at)
SELECT md5(random()::text || j.id), j.tenant_id, 'garage_invoice', j.id, COALESCE(g.name, 'Garage') || ' · ' || j.job_number,
       j.parts_total + j.labour_total, t.currency, 'Scheduled', COALESCE(j.completed_at, j.opened_at)
FROM garage_jobs j JOIN tenants t ON t.id = j.tenant_id LEFT JOIN garage_partners g ON g.id = j.garage_id
WHERE j.invoice_status = 'Submitted' AND j.parts_total + j.labour_total > 0
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.source_type = 'garage_invoice' AND p.source_id = j.id);
