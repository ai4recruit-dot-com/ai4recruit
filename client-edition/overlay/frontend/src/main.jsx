import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { appPath, isInsideBase } from './lib/basePath.js';

if (isInsideBase()) {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
} else {
  // This site lives under VITE_BASE_PATH. Anything else on the host leads there.
  window.location.replace(appPath('/'));
}
