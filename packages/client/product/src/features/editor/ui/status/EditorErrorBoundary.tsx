import { Component, type ReactNode } from 'react';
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
