import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/300.css'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import './index.css'
import './utils/portalPush'
import App from './App.tsx'

// Apply stored theme immediately to prevent flash of wrong theme (mirrors themeSlice.ts)
const storedTheme = localStorage.getItem('pms-theme');
const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
const initialTheme = storedTheme === 'light' || storedTheme === 'dark'
  ? storedTheme
  : prefersLight ? 'light' : 'dark';
document.documentElement.setAttribute('data-theme', initialTheme);

// Keep Android status bar / gesture bar theme-color synced with dark/light theme
const syncThemeColor = () => {
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isLight ? '#ffffff' : '#080f0d');
};
syncThemeColor();
new MutationObserver(syncThemeColor).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
