---
name: setup
description: Check the Wafermap wallet and walk through setup
---

Check whether the Wafermap wallet is ready, without asking for or handling the password.

1. Run `npx -y @wafermapxyz/cli@0.5 doctor`. It checks the version, the wallet, the password, the caps, the funds and the service, and pays nothing. Pass on each `fix:` line it prints.
2. Run `npx -y @wafermapxyz/cli@0.5 address`. If it says there is no wallet, give the user the setup commands from the wafermap skill and stop. They must run `init` themselves, because it asks for a password.
3. Run `npx -y @wafermapxyz/cli@0.5 keychain`. If the password is not in the keychain, ask the user to run `npx -y @wafermapxyz/cli@0.5 keychain on` in their terminal.
4. Run `npx -y @wafermapxyz/cli@0.5 balance`. If every balance is zero, show the addresses to fund.
5. If the local `wafermap` MCP server is connected, call `wafermap_wallet` and report the caps and today's spend. Otherwise ask the user to run `/mcp` and reconnect `wafermap`.

End with one line: ready, or the single next step.
