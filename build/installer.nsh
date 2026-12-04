; Shown at the end of an interactive uninstall so users know their data was kept.
; Silent uninstalls (/S) skip the dialog so automated removal cannot block.
!macro customUnInstall
  IfSilent agentvault_uninstall_done
  MessageBox MB_OK|MB_ICONINFORMATION "AgentVault has been uninstalled.$\r$\n$\r$\nYour database, backups and settings were kept in:$\r$\n%APPDATA%\agentvault$\r$\n$\r$\nDelete that folder manually if you also want to remove all captured data." IDOK
  agentvault_uninstall_done:
!macroend
