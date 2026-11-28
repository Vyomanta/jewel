# Local Colab MCP setup status

Configured and locally verified 2026-11-18. Server name: `colab`. Transport: stdio. Official package: `git+https://github.com/googlecolab/colab-mcp`.

Windows Application Control blocks the generated `colab-mcp` launcher here. Use the tested Python entry point instead:

```powershell
python -m uv tool run --python 3.13 --from git+https://github.com/googlecolab/colab-mcp python -c "from colab_mcp import main; main()" --help
```

Codex is configured to invoke that entry point through the absolute existing Python 3.13 executable. Startup timeout is 120 seconds; tool timeout is 600 seconds. No Windows security setting was changed.

Local protocol check: `scripts/utilities/probe_colab_mcp.py` initialized the official server and discovered `open_colab_browser_connection`. The check did not open a browser, authenticate an account, allocate a GPU or run remote code.

Next: fully close/reopen Codex and request connection to Colab. When the browser connection flow opens, use the new project Google account. Verify a harmless print operation and runtime inventory before executing setup or inference. Existing Drive checkpoint cache is user-reported as verified (19 files).

Configuration readback is not evidence that the active chat has loaded the MCP or can control a notebook. Dynamic tool discovery and the browser connection still need verification after restart.

## Notebook selected by user (2026-11-18)

Target: https://colab.research.google.com/drive/1MX3_-hkd8Wmk_Od8iRHfXDimiyUCwSEB?usp=sharing

The sharing URL identifies a notebook but does not establish the authenticated local-browser MCP connection. The official browser-connection tool opens a Colab page carrying an ephemeral local bridge token. The browser and local MCP process must remain connected. Do not treat the sharing URL, local server registration or the previously verified Drive checkpoint as evidence of remote notebook execution.

The first local-client browser connection attempt timed out. A second attempt was triggered after receiving the target notebook URL; browser-side confirmation and a harmless remote-code test remain pending. No notebook cells or runtime were changed by this retry.

## Browser/remote execution verified (2026-11-18)

The user approved the connection prompt and authorized work in the new scratchpad. A fresh official client session connected successfully and discovered notebook tools. Added and ran one diagnostic cell remotely; observed the expected arithmetic print and runtime report. Remote editing, execution and output reading are now verified through that live client.

The new scratchpad currently uses a CPU runtime. Original Drive notebook remains untouched. GPU runtime selection, Drive mounting and TRELLIS runtime preparation are still required. The persistent model cache should be rechecked after mounting Drive; it was not deleted by the MCP test. Keep the live MCP browser tab open.
