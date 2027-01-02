# Tooling summary

Raw counts only. Severity and exploitability are judged in the findings phase.

| Tool | Status | Detail | Counts |
|---|---|---|---|
| audit-api | ran | pnpm audit in . | critical 0, high 0, moderate 4, low 3 |
| semgrep | ran | docker semgrep/semgrep | 0 results; 0 scan errors |
| gitleaks | ran | docker zricethezav/gitleaks, full git history | 1 leaks (generic-api-key 1) |
| tenant-scan | ran | keys organizationId,organization_id | 25 candidates, 15 review-first (unguarded-route 3, orm-call 7, tenant-from-request 1, raw-sql 1, raw-sql-interpolation 1, cache-key 2) |
