# Changelog

Based on [Keep a Changelog](https://keepachangelog.com).

<!--
Templates:

    ## [Unreleased]

    ### Added

    ### Changed

    ### Fixed

    ### Removed

    ## [X.Y.Z] - 1970-01-01

    ### Added

    ### Changed

    ### Fixed

    ### Removed
-->

## [Unreleased]

### Changed

- `/login quebragalho` now runs pi's built-in API-key login instead of showing a hand-edit-auth.json notice; pi prompts for the key and stores it itself

## [0.1.0] - 2026-12-30

### Added

- Quebra-Galho provider for pi: registers `quebragalho` with dynamic model discovery from `GET /v1/models`
- Three API formats: OpenAI Chat Completions (default), OpenAI Responses and Anthropic Messages (`QUEBRAGALHO_API_FORMAT`)
- Per-model reasoning effort mapping from `reasoning_efforts` / `supported_reasoning_levels` to pi's thinking levels
- Cost rates from the API's `pricing` field (USD per million tokens); models with absent, partial or non-USD pricing are flagged `price: unknown` instead of reading as $0
- API-key credentials from `auth.json`, environment variables (`QUEBRAGALHO_API_KEY`), or config, including `$VAR` and `!command` forms
- Offline restore of the last catalog when the network is off or credentials are missing
- `/login quebragalho` hint for key-based authentication

### Changed

### Fixed

### Removed

[Unreleased]: https://github.com/joeljuca/pi-quebragalho/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/joeljuca/pi-quebragalho/releases/tag/v0.1.0
