; MinuteMind's NSIS additions (electron-builder includes this file).
;
; Everything the app keeps (recordings, transcripts, minutes, downloaded
; models, settings, the encrypted Anthropic key, Electron's own caches) lives
; in one folder: %APPDATA%\MinuteMind. The backend uses it (paths.data_dir) and
; so does Electron, whose userData folder is named after productName.

!macro customUnInstall
  ; An update runs the old uninstaller silently first: never touch data then.
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    ${if} ${FileExists} "$APPDATA\MinuteMind\*.*"
      ; Silent uninstalls (/S) answer No and keep the data.
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
        "Also delete your MinuteMind data?$\r$\n$\r$\nThis removes every recording, transcript and set of minutes, the downloaded AI models, your settings and your saved Anthropic key from:$\r$\n$APPDATA\MinuteMind$\r$\n$\r$\nIt can't be undone. Choose No to keep them for a later install." \
        /SD IDNO IDNO minutemind_keep_data
      RMDir /r "$APPDATA\MinuteMind"
      minutemind_keep_data:
    ${endIf}
  ${endIf}
!macroend
