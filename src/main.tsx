import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Theme faces, self-hosted (SIL OFL). Browsers only download the files a theme actually uses.
import '@fontsource/nunito/500.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import '@fontsource/gowun-dodum/400.css';
import '@fontsource/bungee/400.css';
import '@fontsource/black-han-sans/400.css';
import '@fontsource/chivo/400.css';
import '@fontsource/chivo/700.css';
import '@fontsource/chivo/900.css';
import '@fontsource/silkscreen/700.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/500.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/gowun-batang/400.css';
import './ui/styles.css';
import { App } from './ui/App.tsx';
import { applyTheme } from './ui/theme.ts';

// index.html already set the theme before the first paint; this also matches the theme-color to it.
applyTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
