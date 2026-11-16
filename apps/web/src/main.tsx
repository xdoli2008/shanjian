import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { LocalRepository } from '@shanjian/platform-browser/storage/repository';
import { registerServiceWorker } from './pwa/register';
import './styles/tokens.css';
import './styles/app.css';

const container = document.getElementById('root');
if (!container) throw new Error('APP_ROOT_MISSING');
const repository = new LocalRepository();
createRoot(container).render(<App repository={repository} />);
if (import.meta.env.PROD) void registerServiceWorker('/service-worker.js');
