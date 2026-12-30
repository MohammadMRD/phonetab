import { appId } from './format'

export interface AppInfo {
  name: string
  summary: string
  /** package on F-Droid, where the source code and the licence of the app are */
  pkg?: string
  icon?: string
}

// The apps that the build workflow puts into the bundle (apps.txt at the top of the repository).
const BUNDLED: Record<string, AppInfo> = {
  calculator: { name: 'OpenCalc', summary: 'Calculator with a history', pkg: 'com.darkempire78.opencalculator', icon: 'app-icons/calculator.png' },
  game2048: { name: '2048', summary: 'Slide tiles until one reads 2048', pkg: 'org.andstatus.game2048', icon: 'app-icons/game2048.png' },
  notes: { name: 'Notally', summary: 'Notes and lists', pkg: 'com.omgodse.notally', icon: 'app-icons/notes.png' },
  paint: { name: 'Pocket Paint', summary: 'Draw with brushes, shapes and layers', pkg: 'org.catrobat.paintroid', icon: 'app-icons/paint.png' },
  puzzles: { name: 'Puzzles', summary: "Simon Tatham's logic puzzles", pkg: 'name.boyle.chris.sgtpuzzles', icon: 'app-icons/puzzles.png' },
}

export function appInfo(path: string): AppInfo {
  const id = appId(path)
  return BUNDLED[id] ?? { name: id.replace(/[_-]+/g, ' '), summary: 'Installed from a file' }
}
