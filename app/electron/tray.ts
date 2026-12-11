import { app, Menu, nativeImage, Tray } from "electron"
import path from "node:path"
import { t } from "../shared/i18n"
import type { SettingsStore } from "./services/settings"
import type { WindowManager } from "./windows/WindowManager"

let tray: Tray | null = null

interface TrayActions {
  openLogs: () => void
  /** The folder with every finished session as a text file. */
  openTranscripts: () => void
  /** The panel with the API key form. */
  ownKey: () => void
}

export function createTray(windows: WindowManager, settings: SettingsStore, actions: TrayActions): Tray {
  // macOS: a black glyph the menu bar tints for light and dark ("Template" in the name; @2x is picked up too).
  const file = process.platform === "darwin" ? "trayTemplate.png" : "tray.png"
  const iconPath = app.isPackaged ? path.join(process.resourcesPath, file) : path.join(app.getAppPath(), "build", file)
  let icon = nativeImage.createFromPath(iconPath)
  if (icon.isEmpty()) icon = nativeImage.createEmpty()

  tray = new Tray(icon)
  // Tooltip and menu follow the shortcut and the interface language, so rebuild them on settings changes.
  const refresh = () => {
    const key = settings.get().shortcuts.showToolbar.replace("CommandOrControl", process.platform === "darwin" ? "Cmd" : "Ctrl")
    tray?.setToolTip(t("Transcript AI ({key} shows the toolbar)", { key }))
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: t("Show toolbar"), click: () => windows.centerMain() },
        { label: t("Show / hide all windows"), click: () => windows.toggleAll() },
        { label: t("Live transcript"), click: () => windows.showPanel("transcript") },
        { label: t("Open saved transcripts"), click: () => actions.openTranscripts() },
        { type: "separator" },
        { label: t("API key…"), click: () => actions.ownKey() },
        { label: t("Open the log folder"), click: () => actions.openLogs() },
        { type: "separator" },
        { label: t("Quit Transcript AI"), click: () => app.quit() }
      ])
    )
  }
  refresh()
  settings.onChange(refresh)
  tray.on("double-click", () => windows.centerMain())
  // Windows: a left click on a notification-area icon opens its app; the menu is on the right click.
  if (process.platform === "win32") tray.on("click", () => windows.centerMain())
  return tray
}
