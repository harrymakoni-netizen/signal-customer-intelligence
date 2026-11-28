-- Head Office (executive): the bank-wide portfolio picture. Aggregates only, never a customer.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('viewer', 'rm', 'supervisor', 'admin', 'executive'));
