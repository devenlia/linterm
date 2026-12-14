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

; Installation directory page: same as electron-builder's page for
; allowToChangeInstallationDirectory, which is turned off in electron-builder.yml.
; With that option, electron-builder only keeps the existing shortcuts when the setup
; runs with --updated (in-app updates). A manual update with a new setup then removes
; the shortcuts and creates new ones, and Windows drops the user's taskbar and Start
; pins together with the old shortcut. Without the option, the shortcuts are kept
; whenever the new version goes into the folder of the installed one; a different
; folder still gets new shortcuts.
!macro customPageAfterChangeDir
  !include StrContains.nsh

  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_DIRECTORY

  ; Runs before the files page: make sure the folder ends with the application name.
  !define MUI_PAGE_CUSTOMFUNCTION_PRE instFilesPre

  Function instFilesPre
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${If} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endIf}
  FunctionEnd
!macroend
