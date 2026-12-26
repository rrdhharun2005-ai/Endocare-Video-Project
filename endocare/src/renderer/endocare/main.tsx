import { createRoot } from 'react-dom/client';

import { App } from './App.tsx';
import { ToastProvider } from './ui/toast.tsx';
import './theme.css';
import './ui/ui.css';
import './app.css';

createRoot(document.querySelector('#root')!).render(<ToastProvider><App /></ToastProvider>);
