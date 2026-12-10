-- Separate database for integration tests, so `pnpm test` never touches development data.
-- The name matches the database the CI workflow uses. Runs only on first volume initialisation.
CREATE DATABASE gymsys_test;
