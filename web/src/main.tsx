import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ScoreSheet } from './components/StaffHome';
import { UpdateBar } from './components/UpdateBar';
import { Guide } from './components/Guide';
import { startGlassWatch } from './glass';
import { startOffline } from './offline';
import { useStore } from './store';
import { startSkin } from './skin';
import { startSync } from './sync';
import './styles.css';
import './skins/neu.css'; // after styles.css; every rule is scoped to html[data-skin="neu"]

// test hook: lets the automated checks drive the store and read render timings
((window as any).__agneya ??= {}).store = useStore;

startSkin();
startGlassWatch();
startOffline();
startSync();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <ScoreSheet />
    <Guide />
    <UpdateBar />
  </StrictMode>,
);
