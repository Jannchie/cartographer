/**
 * 快捷键是否该让位：焦点在输入框、下拉、滑块这类自己处理按键的控件上时，全局快捷键不响应；
 * 控件已经用掉的按键（defaultPrevented）同样不响应；
 * 有浮层（世界库、插件）开着时也让位，按键不落到它后面的舞台上。
 * （界面里的滑块、下拉不是原生控件，用 role 标注）
 */
export function isTypingTarget(e: KeyboardEvent) {
  if (e.defaultPrevented) return true
  const el = e.target as HTMLElement | null
  if (el?.matches?.('input, select, textarea, [contenteditable], [role="slider"], [role="combobox"], [role="spinbutton"], [role="listbox"], [role="menu"]')) return true
  return typeof document !== 'undefined' && !!document.querySelector('[role="dialog"][aria-modal="true"]')
}

/** 撤销、重做的快捷键：Ctrl+Z 撤销，Ctrl+Shift+Z 或 Ctrl+Y 重做 */
export function undoKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  const key = e.key.toLowerCase()
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
  return key === 'y' ? 'redo' : null
}

/** 3D 视图的导航键 → 动作（大小写、Shift 改出的 + / _ 都算同一个键） */
const NAV_KEYS: Record<string, string> = {
  ArrowUp: 'forward',
  w: 'forward',
  ArrowDown: 'back',
  s: 'back',
  ArrowLeft: 'left',
  a: 'left',
  ArrowRight: 'right',
  d: 'right',
  q: 'turnLeft',
  e: 'turnRight',
  PageUp: 'tiltUp',
  PageDown: 'tiltDown',
  '+': 'zoomIn',
  '=': 'zoomIn',
  '-': 'zoomOut',
  _: 'zoomOut',
}
export const navKey = (e: KeyboardEvent): string | undefined => NAV_KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key]
