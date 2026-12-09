; Custom NSIS script for the Windows installer (included automatically by electron-builder).

; Finish page: same as electron-builder's default, except that the setup window is hidden
; before LinTerm is started. Starting the freshly installed executable can take several
; seconds (for example while antivirus software scans it), and during that time the setup
; window would otherwise stay open after "Finish" and look frozen.
!macro customFinishPage
  Function StartApp
    HideWindow
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend
