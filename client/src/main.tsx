import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './utils/portalPush'
import App from './App.tsx'

// Apply stored theme immediately to prevent flash of wrong theme
const storedTheme = localStorage.getItem('pms-theme');
const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
const initialTheme = storedTheme === 'light' || storedTheme === 'dark'
  ? storedTheme
  : prefersDark ? 'dark' : 'dark';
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
