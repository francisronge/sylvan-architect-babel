import React from 'react';
import ViewErrorBoundary from './ViewErrorBoundary';

/**
 * Last resort above App: a failure that escapes every view boundary replaces the
 * page with this notice instead of a blank screen. App's own state is gone by
 * then, so retry starts it again; the Library lives in this browser's storage
 * and is untouched.
 */
const RootErrorBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ViewErrorBoundary
    title="Babel stopped displaying."
    message="Your saved trees are unchanged in this browser. Restarting reopens Babel; any unsaved tree may need to be grown again."
    retryLabel="Restart Babel"
    className="w-full h-screen"
  >
    {children}
  </ViewErrorBoundary>
);

export default RootErrorBoundary;
