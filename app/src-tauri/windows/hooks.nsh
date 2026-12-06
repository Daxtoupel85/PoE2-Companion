; Before 0.1.15 the program file was pob-studio.exe: Windows showed that name in the run-as-administrator prompt.
; It is now "PoE 2 Companion.exe"; the old file is removed so only one copy stays.
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\pob-studio.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\pob-studio.exe"
!macroend
