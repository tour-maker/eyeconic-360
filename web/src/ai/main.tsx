import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AiStudio } from './AiStudio';
import '../styles.css';
import './ai.css';

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <AiStudio />
  </StrictMode>,
);
