# falcon Agent

Self-hosted dual-agent workspace with session memory and isolated execution.

- **Agent 1** talks directly with you in a persistent session, tracks Agent 2, and writes detailed `Confirmations` files into `workstation/confirmations/`.
- **Agent 2** runs in the background without seeing raw user chat. It reads only the `Confirmations` file, structured notes on the `agent1_agent2` channel, and crawled public pages.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/new22000111-ux/FALCON/main/install.sh | bash
```

## Usage

Terminal only:

```bash
flacon
```

Server + browser gateway:

```bash
flacon gateway
```

Terminal config wizard:

```bash
flacon setup
```

`falcon` works as an alias for `flacon`.

## Layout

- `python_backend/` — API server, session core, terminal CLI
- `rust_core/` — crawling and extraction binary
- `workstation/` — sessions, confirmations, crawls, reports, config

## Env

- `GEMINI_API_KEY` — Gemini provider key (server-side)
- `FALCON_ADMIN_PASSWORD` — optional remote gateway password
- `FALCON_PORT` — gateway port (default `8080`)
