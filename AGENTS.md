# AGENTS.md - Totoro Playground #

Repository:

```
totoro-playground/
- shell/            # Environment simulation
  - README.md
- backend/          # Backend emulation
  - README.md
- client/           # Remote control interface
  - README.md
- docs/
  - api.md          # HTTP APIs of the three services
  - raw.md          # Pages, interfaces, and risk control logic description
  - shell.md        # Simulation environment coverage
- scripts/
  - extract.py      # Unpacking script
- AGENTS.md
- README.md         # Fake README
- index.js
- package.json
```

Unpacked:

```
- app/          # Decrypted and unpacked original mini-program source code
- packages/     # Original encrypted .wxapkg files
```

This projects contains more things other than a simple mini-game.

## Original code

> AppID: `wx8e8598deed63f9b1` Current version: `75`

After the mini-program is updated, the module hashes and code in the package may change, and the shell needs to be adjusted or verified again based on the newly unpacked source code.

## Environment simulation: shell

Simulates a real mobile WeChat environment, using APIs to modify phone status.

## Backend emulation: backend

Receives requests, maintains running sessions, and returns simulated responses; the debug API can read the received data.

## Remote control interface: client

The main entry point for status checking and control, providing a Web UI interface for global control.