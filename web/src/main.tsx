import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ScoreSheet } from './components/StaffHome';
import { UpdateBar } from './components/UpdateBar';
import { startGlassWatch } from './glass';
import { startOffline } from './offline';
import { useStore } from './store';
import { startSync } from './sync';
import './styles.css';

// test hook: lets the automated checks drive the store and read render timings
((window as any).__agneya ??= {}).store = useStore;

startGlassWatch();
startOffline();
startSync();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <ScoreSheet />
    <UpdateBar />
  </StrictMode>,
);
