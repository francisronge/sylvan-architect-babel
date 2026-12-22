import React from 'react';
import ReactDOM from 'react-dom/client';

import PublicApp from './PublicApp';
import { Entry } from '../components/library/Entry';
import RootErrorBoundary from '../components/RootErrorBoundary';
import '../styles.css';
import '../components/library/library.css';
// Imported here, not by the lazy tree view, whose own stylesheet a build never loads.
import '../components/annotations/annotations.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

// public/browser-support.js has already shown a message in place of the app.
const unsupported = (window as Window & { __BABEL_UNSUPPORTED__?: string[] }).__BABEL_UNSUPPORTED__;
if (!unsupported?.length) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <RootErrorBoundary>
        <Entry>{library=><PublicApp startInLibrary={library}/>}</Entry>
      </RootErrorBoundary>
    </React.StrictMode>
  );
}
