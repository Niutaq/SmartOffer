-- Synthetic credentials for the isolated Docker test stack only.
ALTER ROLE smartoffer_authenticator
  PASSWORD 'security-test-only-authenticator-password';
ALTER ROLE smartoffer_migrator_login
  PASSWORD 'security-test-only-migrator-password';
