import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { initDeployment } from './lib/deployment.js';
import { DeploymentNotConfigured, DeploymentPreviewBar } from './components/common/DeploymentStatus.jsx';

// On our own site initDeployment() settles at once. On a client's domain it
// first loads that client's config, so the router's basename and the branding
// are right on the very first render rather than flickering into place.
initDeployment().then((mode) => {
  const root = ReactDOM.createRoot(document.getElementById('root'));
  if (mode === 'unconfigured' || mode === 'unreachable') {
    root.render(
      <React.StrictMode>
        <DeploymentNotConfigured reason={mode} />
      </React.StrictMode>
    );
    return;
  }
  root.render(
    <React.StrictMode>
      <App />
      <DeploymentPreviewBar />
    </React.StrictMode>
  );
});
