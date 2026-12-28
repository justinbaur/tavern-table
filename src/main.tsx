import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { useStore } from './store';
import './styles.css';
import './ui/mobile.css';

// a reload mid-game goes straight back to the table this tab was at
useStore.getState().rejoin('reload');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
