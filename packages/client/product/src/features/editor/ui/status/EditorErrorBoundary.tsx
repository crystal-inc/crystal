import { Component, type ErrorInfo, type ReactNode } from 'react';
import { EditorFailureScreen } from './EditorFailureScreen';

interface EditorErrorBoundaryProps {
  readonly children: ReactNode;
  readonly onBack: () => void;
}

/** Keep the editor's exit available after an unexpected render or lifecycle error. */
export class EditorErrorBoundary extends Component<
  EditorErrorBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Editor failed to render', error, info.componentStack);
    // The dev server forwards only uncaught errors to its terminal.
    if (import.meta.env.DEV)
      setTimeout(() => {
        throw error;
      });
  }

  render() {
    if (this.state.failed)
      return (
        <EditorFailureScreen
          title='Canvas unavailable'
          message='This canvas could not be displayed. Go back and try opening it again.'
          onBack={this.props.onBack}
        />
      );
    return this.props.children;
  }
}
