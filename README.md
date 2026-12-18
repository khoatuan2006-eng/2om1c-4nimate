# 2om1c 4nimate · Motion Comic Studio

[Hướng dẫn tiếng Việt](README.vi.md) · [Agent instructions](AGENTS.md) · [Project map](PROJECT-MAP.md)

Break down an episode once, then cast, time, direct and review one scene at a time. A person approves the result. EP09 uses [automated API production](story_workflow_ui/visual-editor/DIRECTOR-V3C.md) through an Anthropic-compatible gateway. [IDE mode](story_workflow_ui/visual-editor/pipeline/README.md) uses the current agent without a separate model API key.

Story → Episode beats → Casting → Resource approval → Timing → Direction → Review and revisions → Human approval

After [setup](README.vi.md#setup), run from the repository root in PowerShell.

```powershell
cd story_workflow_ui
npm.cmd start
```

This lists local episodes and the next command. IDE mode needs no separate model API key. To open Studio, run `npm.cmd run video:edit:dev` and visit [localhost:3022](http://127.0.0.1:3022).

[Example frames](docs/assets/showcase/)
