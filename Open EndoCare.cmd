@echo off
rem Opens EndoCare with its own demo cases, kept in the demo folder.
start "" "%~dp0endocare\node_modules\electron\dist\electron.exe" "%~dp0endocare" --user-data-dir="%~dp0demo\profile"
