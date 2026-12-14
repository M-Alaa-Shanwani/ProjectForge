import { screen, type BrowserWindow, type Rectangle } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

const DEFAULT: WindowState = { width: 1200, height: 800 };

function statePath(userData: string): string {
  return join(userData, 'window-state.json');
}

export function loadWindowState(userData: string): WindowState {
  try {
    const raw = JSON.parse(readFileSync(statePath(userData), 'utf8')) as WindowState;
    if (!raw.width || !raw.height) return { ...DEFAULT };
    if (typeof raw.x === 'number' && typeof raw.y === 'number') {
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.bounds;
        return raw.x! >= b.x - 50 && raw.y! >= b.y - 50 && raw.x! < b.x + b.width && raw.y! < b.y + b.height;
      });
      if (!visible) return { width: raw.width, height: raw.height };
    }
    return { ...DEFAULT, ...raw };
  } catch {
    return { ...DEFAULT };
  }
}

export function persistWindowState(userData: string, win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  const isMaximized = win.isMaximized();
  const bounds: Rectangle = isMaximized ? win.getNormalBounds() : win.getBounds();
  const state: WindowState = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized,
  };
  writeFileSync(statePath(userData), JSON.stringify(state), 'utf8');
}

export function trackWindowState(userData: string, win: BrowserWindow): void {
  const save = (): void => persistWindowState(userData, win);
  win.on('resize', save);
  win.on('move', save);
  win.on('close', save);
  if (existsSync(statePath(userData))) {
    const state = loadWindowState(userData);
    if (state.isMaximized) win.maximize();
  }
}
