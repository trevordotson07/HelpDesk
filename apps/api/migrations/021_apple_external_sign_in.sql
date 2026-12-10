ALTER TABLE user_external_identities
  DROP CONSTRAINT user_external_identities_provider_check,
  ADD CONSTRAINT user_external_identities_provider_check
    CHECK (provider IN ('google', 'microsoft', 'apple'));

ALTER TABLE oidc_transactions
  DROP CONSTRAINT oidc_transactions_provider_check,
  ADD CONSTRAINT oidc_transactions_provider_check
    CHECK (provider IN ('google', 'microsoft', 'apple'));
