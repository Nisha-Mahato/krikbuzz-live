import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';

// PWA: precache the shell + last GET /api/matches response so the scorecard opens offline.
try {
  registerSW({ immediate: true });
} catch {
  // Service workers are an enhancement; the app works without one.
}

const container = document.getElementById('root');
if (!container) throw new Error('Root element missing');
createRoot(container).render(<App />);
