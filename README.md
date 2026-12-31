# pi-quebragalho

[![npm](https://img.shields.io/npm/v/pi-quebragalho.svg?color=red&logo=npm)](https://www.npmjs.com/package/pi-quebragalho)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?logo=apache)](https://www.apache.org/licenses/LICENSE-2.0)
[![GitHub](https://img.shields.io/badge/joeljuca/pi--quebragalho-white?logo=github&logoColor=black)](https://github.com/joeljuca/pi-quebragalho)
[![Codeberg](https://img.shields.io/badge/joeljuca/pi--quebragalho-blue?logo=codeberg&logoColor=white)](https://codeberg.org/joeljuca/pi-quebragalho)
[![Author](https://img.shields.io/badge/joeljuca.com-white?logo=google-chrome)](https://joeljuca.com)

[Quebra-Galho](https://www.quebragalho.dev) provider extension for the [pi coding agent](https://pi.dev), featuring **dynamic model discovery** — models are fetched from the Quebra-Galho API whenever pi refreshes the model list.

## Features

- 🔍 **Dynamic model discovery** — models are fetched live from the Quebra-Galho API
- 🔄 **Auto-refresh** — model list updates when you open `/model` in pi
- 🛠️ **Zero configuration** — just set your API key and go
- 🔑 **Flexible credentials** — read your key from pi's `auth.json`, or set an environment variable
- 💰 **Explicit costs** — pricing comes from the API's `pricing` field (per-million tokens), never hardcoded
- 🧠 **Reasoning effort mapping** — per-model `reasoning_efforts` published by the API map to pi's thinking levels
- 🔌 **Multiple API formats** — supports Chat Completions, Responses, and Anthropic Messages APIs

## Set up

First, you'll obviously need pi installed in your system. Instructions at [pi.dev](https://pi.dev).

Then, installing the extension is trivial:

```
pi install npm:pi-quebragalho
```

You'll need an API key to authenticate. Get one at [app.quebragalho.dev](https://app.quebragalho.dev).

### Option 1: pi's credential store (recommended)

The easiest way: open pi and run `/login quebragalho`. pi prompts for the key and stores it in its credential store (`~/.pi/agent/auth.json`).

You can also add the `quebragalho` entry by hand — useful for non-interactive setups. If you keep secrets in a password manager, point `key` at a command prefixed with `!` and the key is resolved on demand instead of being written to disk in plain text:

```json
{
  "quebragalho": {
    "type": "api_key",
    "key": "<Your API key here>"
  }
}
```

```json
{
  "quebragalho": {
    "type": "api_key",
    "key": "!secret-tool lookup service quebragalho"
  }
}
```

Values may also reference an environment variable, like `$QUEBRAGALHO_API_KEY`.

### Option 2: environment variable (fallback)

When `auth.json` has no `quebragalho` entry, pi falls back to the `QUEBRAGALHO_API_KEY` environment variable. I use and recommend [direnv](https://direnv.net), but any method will do.

```sh
QUEBRAGALHO_API_KEY='<Your API key here>'
```

`auth.json` wins when both are set: a stored credential always takes priority, and the environment variable is only consulted when nothing is stored — the same rule pi applies to every provider.

You're ready. Run pi normally, the extension should be automatically:

```
pi
```

## Use

Usage is mostly automatic. The extension will make your pi integrate seamlessly with Quebra-Galho, so you should be able to see their models when you `/model`, the list will be reloaded when you `/reload`, etc.

Here's what the extension will do:

1. It registers `quebragalho` as a model provider in pi
1. It resolves your API key through pi's credential store: the `quebragalho` entry in `auth.json` first, `QUEBRAGALHO_API_KEY` as the fallback
1. Fetches a fresh list of available models from the Quebra-Galho `/v1/models` endpoint
1. Refresh the list of models when you open `/model` — a live fetch; `/reload` and pi startup restore the cached list first, then the next `/model` re-fetches
1. Keeps only chat-usable models (`type` of `chat`, empty, or missing — `image`, `video`, and `decision` entries are skipped), requiring a usable `context_length`
1. Maps each model's `capabilities`, `pricing`, and `reasoning_efforts` to pi's model metadata, thinking levels, and per-million token costs

### API format

The default format is `openai-completions` (Chat Completions at `https://api.quebragalho.dev/v1`). Quebra-Galho also exposes the Responses API and an Anthropic-compatible Messages endpoint, so you can switch:

```sh
QUEBRAGALHO_API_FORMAT=openai-responses pi
# or
QUEBRAGALHO_API_FORMAT=anthropic-messages pi
```

When `anthropic-messages` is selected, the base URL drops the `/v1` suffix automatically, since the Anthropic endpoint lives at the API root.

### Model provider config

If you need to override the base URL (a proxy, for example):

```sh
QUEBRAGALHO_BASE_URL='https://proxy.example.com/v1' pi
```

> 💡 Troubleshoot
>
> If something is not working properly, you're not seeing Quebra-Galho's models when you `/model`, etc., the first place to check is your API key. Run pi with `DEBUG=pi-quebragalho` to see which key source the extension registered and which credential pi resolved for the model refresh — the key itself is never logged.
>
> If you're using `auth.json`, check the entry:
>
> ```sh
> cat ~/.pi/agent/auth.json
> ```
>
> If you're relying on the environment variable:
>
> ```sh
> echo $QUEBRAGALHO_API_KEY
> ```
>
> Test it against the API:
>
> ```bash
> curl https://api.quebragalho.dev/v1/models -H "Authorization: Bearer $QUEBRAGALHO_API_KEY"
> ```
>
> Reload pi (while in pi, run `/reload`). Check pi's console output for error messages, you'll most certainly find insights on what's wrong.
>
> If nothing works and you believe it's a bug in the extension itself, open an issue at [https://github.com/joeljuca/pi-quebragalho/issues](https://github.com/joeljuca/pi-quebragalho/issues).

## Contribute

See: [CONTRIBUTING.md](CONTRIBUTING.md)

## License

Copyright 2026 [Joel Jucá](https://joeljuca.com)

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
