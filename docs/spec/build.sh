#!/bin/sh
# Rebuild the PDF: sh build.sh
cd "$(dirname "$0")" || exit 1
T=$(ls "$LOCALAPPDATA"/Microsoft/WinGet/Packages/Typst.Typst*/typst-*/typst.exe | head -1)
"$T" compile --font-path fonts --font-path "$HOME/.claude/skills/folio/fonts" build-spec.typ "../EndoCare build spec.pdf"
