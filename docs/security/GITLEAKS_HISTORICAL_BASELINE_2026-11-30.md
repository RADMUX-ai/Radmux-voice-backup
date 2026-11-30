# Gitleaks historical baseline — 2026-11-30

## Scope

The baseline contains **43 fingerprints** from Gitleaks run [46408748775](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/46408748775). Every finding was reviewed against the exact file and historical commit. The findings are historical-only; the current source/archive scan completed with zero findings after synthetic test fixtures were made non-secret-shaped or generated at test runtime.

## Reviewed non-secret classes

- Firebase Web API key in `firebase-applet-config.json`: public client configuration, not a Firebase service-account private key. Its Google Cloud API restrictions and authorized HTTP referrers have **not** been independently verified and remain a configuration follow-up.
- Public RADMUX widget identifier used in the embeddable loader, runbook examples, and widget tests. It is designed to be present in browser code and is not an authentication secret.
- Synthetic worker/cron/webhook and Supabase key-shaped values used only in historical tests.
- Synthetic JWT and PEM fixtures used by security/redaction tests; no production signing key or service-account private key was present in the reviewed source.
- Test idempotency identifiers, UUID fixtures, and SHA-256 QA integrity checksums.

## Security conclusion

No production Gemini API key, Supabase service-role credential, RADMUX worker/cron secret, Firebase service-account private key, or live user access token was confirmed among these findings.

The ignore file stores only Gitleaks fingerprints, not secret values. A newly introduced value produces a new finding and continues to fail CI unless it is separately reviewed and explicitly baselined.
