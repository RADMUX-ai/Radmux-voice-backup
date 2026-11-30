# Gitleaks historical baseline — 2026-11-30

## Scope

The baseline contains **76 fingerprints** from Gitleaks run [46408748775](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/46408748775). Every finding was reviewed against the exact file and historical commit. The findings are covering 43 historical matches and 33 current-tree/archive matches. The current-tree matches are limited to the public Firebase web configuration key, the public widget identifier, synthetic JWT test data, and test-only idempotency identifiers.

## Reviewed non-secret classes

- Firebase Web API key in `firebase-applet-config.json`: public client configuration, not a Firebase service-account private key. Its Google Cloud API restrictions and authorized HTTP referrers have **not** been independently verified and remain a configuration follow-up.
- Public RADMUX widget identifier used in the embeddable loader, runbook examples, and widget tests. It is designed to be present in browser code and is not an authentication secret.
- Synthetic worker/cron/webhook and Supabase key-shaped values used only in historical tests.
- Synthetic JWT and PEM fixtures used by security/redaction tests; no production signing key or service-account private key was present in the reviewed source.
- Test idempotency identifiers, UUID fixtures, and SHA-256 QA integrity checksums.

## Security conclusion

No production Gemini API key, Supabase service-role credential, RADMUX worker/cron secret, Firebase service-account private key, or live user access token was confirmed among these findings. The public Firebase Web API key's Google Cloud API restrictions and authorized HTTP referrers remain unverified and must be checked in the Firebase/Google Cloud console.

The ignore file stores only Gitleaks fingerprints, not secret values. A newly introduced value produces a new finding and continues to fail CI unless it is separately reviewed and explicitly baselined.
