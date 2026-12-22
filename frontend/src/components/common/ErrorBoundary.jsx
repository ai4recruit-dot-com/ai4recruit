import { Component } from 'react';
import { Button, Logo } from '../ui/index.jsx';
import { appPath } from '../../lib/deployment.js';

/**
 * Catches render errors so a single broken component shows a recoverable
 * screen instead of a blank white page.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="grid min-h-screen place-items-center bg-paper px-4">
        <div className="w-full max-w-md text-center">
          <Logo size="lg" className="mb-8 justify-center" />
          <h1 className="font-display text-2xl font-semibold text-ink-900">This page stopped responding</h1>
          <p className="mt-3 text-sm text-ink-500 text-pretty">
            The error has been logged. Reloading usually clears it - your data was not affected.
          </p>
          <pre className="mt-5 max-h-32 overflow-auto rounded-lg border border-ink-100 bg-ink-50 p-3 text-left font-mono text-xs text-ink-600">
            {this.state.error?.message || 'Unknown error'}
          </pre>
          <div className="mt-6 flex justify-center gap-3">
            <Button onClick={() => window.location.reload()}>Reload page</Button>
            <Button variant="secondary" onClick={() => { window.location.href = appPath('/'); }}>Go home</Button>
          </div>
        </div>
      </div>
    );
  }
}
