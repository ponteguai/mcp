# Security policy

## Supported versions

Only the latest release (the `main` branch) receives security fixes.

| Version | Supported |
|---|---|
| `main` / latest release | Yes |
| Older releases | No |

## Reporting a vulnerability

**Do not open a public issue for security problems.**

Report privately through GitHub: *Security* tab > *Report a vulnerability* (private vulnerability reporting), or contact
the repository owners listed in the repository's *Security* tab.

Please include what you found, how to reproduce it (tool call or request, affected version or commit) and the impact you
expect. Never include real credentials or customer data.

What to expect:

- acknowledgement within 3 business days;
- an initial assessment (severity, affected versions) within 7 days;
- a fix or mitigation plan communicated before any public disclosure; we credit reporters who want it.

## Scope notes

This server is a read-only, credential-less client of the public storefront API. In scope: ways to make it request
anything other than the configured API base URL (SSRF/path injection), to bypass the host/origin checks of the HTTP
mode, to write to stdout in stdio mode (protocol corruption), to coerce a client through catalog text (prompt injection
paths the instructions do not cover), to exhaust it with a single client (rate limit/body caps bypass), or to leak data
in errors.
