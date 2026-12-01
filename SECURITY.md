# Security policy

## Supported versions

This repository is pre-release until a tagged version and support window are declared.

## Reporting a vulnerability

Do not open public issues for suspected vulnerabilities. Report them privately through
GitHub's private vulnerability reporting:
<https://github.com/marcohost33-maker/golhex-3d/security/advisories/new>
(repository tab "Security" -> "Report a vulnerability").

Include affected version or commit, reproduction steps, impact, and any known workaround.
Do not include production secrets or personal data.

## Security boundaries

The project-specific threat model must identify trust boundaries, privileged operations,
untrusted inputs, credential storage, network destinations, and release-signing controls.
A draft (not ratified) lives in `compliance/THREAT_MODEL.md`. It is not evidence that the controls
are sufficient.
