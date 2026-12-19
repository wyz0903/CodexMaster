// Runs before the stylesheet is painted, including in the Android WebView.
;(() => {
  const media = matchMedia('(prefers-color-scheme: dark)')
  const refresh = () => {
    const mode = localStorage.getItem('cm.theme') || 'system'
    const dark =
      mode === 'dark' || (mode === 'system' && (window.NativeCM?.systemDark?.() ?? media.matches))
    const theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.mode = mode
    document.querySelector('meta[name="theme-color"]').content = dark ? '#0f141d' : '#f4f6fa'
    window.NativeCM?.appearance?.(mode, dark)
    window.dispatchEvent(new Event('cm-theme'))
  }
  media.addEventListener('change', refresh)
  window.addEventListener('storage', refresh)
  window.addEventListener('cm-system', refresh)
  window.changeTheme = (mode) => {
    localStorage.setItem('cm.theme', mode)
    refresh()
  }
  refresh()
})()
