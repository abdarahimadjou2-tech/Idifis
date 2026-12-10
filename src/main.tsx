import { registerSW } from 'virtual:pwa-register';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator && !(window as unknown as { edificeDesktop?: { isElectron?: boolean } }).edificeDesktop?.isElectron) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(<App />);
