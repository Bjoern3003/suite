; Zusätzliche Schritte des Windows-Installers der OpenKNX Suite (ARB-55.19): je Werkzeug eine eigene Startmenü-Verknüpfung mit dem Symbol des Werkzeugs
; und derselben AppUserModelID wie das Fenster (main.js: setAppDetails, `org.openknx.suite.<werkzeug>`), damit angeheftete Verknüpfung und offenes Fenster
; in der Taskleiste zusammengehören. Die Verknüpfung „OpenKNX Suite“ legt electron-builder selbst an (menuCategory „OpenKNX“, AUMID = appId).
; Namen nach der Windows-Oberflächensprache: Deutsch (Sprach-ID 0x07) „Gerätemanager“, sonst Englisch „Device Manager“.

!macro openknxToolNames
  System::Call 'kernel32::GetUserDefaultUILanguage() i .r0'
  IntOp $0 $0 & 0xFF
  ${If} $0 == 7
    StrCpy $R1 "OpenKNX Gerätemanager"
    StrCpy $R2 "Verwaltung der OpenKNX-Geräte"
  ${Else}
    StrCpy $R1 "OpenKNX Device Manager"
    StrCpy $R2 "Manage OpenKNX devices"
  ${EndIf}
!macroend

!macro openknxToolLink name args title description
  CreateShortCut "$SMPROGRAMS\${MENU_FILENAME}\${title}.lnk" "$appExe" "${args}" "$INSTDIR\resources\tools\${name}\icon.ico" 0 "" "" "${description}"
  ClearErrors
  WinShell::SetLnkAUMI "$SMPROGRAMS\${MENU_FILENAME}\${title}.lnk" "${APP_ID}.${name}"
!macroend

!macro customInstall
  Push $0
  Push $R1
  Push $R2
  !insertmacro openknxToolNames
  CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
  !insertmacro openknxToolLink "editor" "--editor" "OpenKNX Editor" "OpenKNX Editor"
  !insertmacro openknxToolLink "devices" "--devices" "$R1" "$R2"
  !insertmacro openknxToolLink "virtual" "--virtual" "OpenKNX Virtual" "OpenKNX Virtual"
  Pop $R2
  Pop $R1
  Pop $0
!macroend

!macro customUnInstall
  ; beide Sprachfassungen des Namens entfernen (die Sprache kann sich seit der Installation geändert haben); der Ordner nur, wenn er leer ist, Daten bleiben unberührt
  WinShell::UninstShortcut "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Editor.lnk"
  Delete "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Editor.lnk"
  WinShell::UninstShortcut "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Gerätemanager.lnk"
  Delete "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Gerätemanager.lnk"
  WinShell::UninstShortcut "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Device Manager.lnk"
  Delete "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Device Manager.lnk"
  WinShell::UninstShortcut "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Virtual.lnk"
  Delete "$SMPROGRAMS\${MENU_FILENAME}\OpenKNX Virtual.lnk"
  WinShell::UninstAppUserModelId "${APP_ID}.editor"
  WinShell::UninstAppUserModelId "${APP_ID}.devices"
  WinShell::UninstAppUserModelId "${APP_ID}.virtual"
!macroend
