-- Public synthetic login fixtures for loopback use only.
ALTER ROLE smartoffer_sessions PASSWORD 'local-demo-only-session-store-password';
INSERT INTO smartoffer_auth.accounts (username, password_hash, local_only)
VALUES
  ('tester-a', '999311908bafaf597136ab823a64408d:c040b246e9619daed866c6afb763d45b1c1b6206f3200bbb899c59e05f032af7', true),
  ('tester-b', '0e1b05c8a9af4ac9c6ccfb4b83be34aa:f154cddf9c82debb0b1afbf0389175feca363b90bfe367b5a9e1452c66ed2013', true)
ON CONFLICT (username) DO UPDATE SET local_only = true
WHERE smartoffer_auth.accounts.password_hash = EXCLUDED.password_hash;
