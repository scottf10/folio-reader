import { Component, type ReactNode } from 'react';
import { logEvent } from './log';

/** If part of the app fails to draw, say so and offer a reload instead of leaving a blank screen. */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    logEvent(
      'crash',
      `The screen failed to draw: ${error.name}: ${error.message}\n${(info.componentStack ?? '').trim().split('\n').slice(0, 6).join('\n')}`,
    );
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <h1>Something went wrong</h1>
        <p>Folio ran into a problem and saved the details to its error log (Settings → Diagnostics). Your books and place are safe.</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Reload Folio
        </button>
      </div>
    );
  }
}
