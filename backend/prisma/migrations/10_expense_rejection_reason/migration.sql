-- Managers give a reason when they reject an expense, shown to the employee
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;
