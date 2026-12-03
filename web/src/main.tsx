import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startOffline } from './offline';
import { useStore } from './store';
import './styles.css';

// test hook: lets the automated checks drive the store and read render timings
((window as any).__agneya ??= {}).store = useStore;

startOffline();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
