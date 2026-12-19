GRANT USAGE ON SCHEMA public TO vira_backup, vira_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO vira_backup;
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace, users, logins, integration_tokens, invites, images, factors, challenges, identities TO vira_app;
GRANT SELECT, INSERT ON security_meta,audit_log TO vira_app;
REVOKE UPDATE, DELETE, TRUNCATE ON security_meta,audit_log FROM vira_app;
