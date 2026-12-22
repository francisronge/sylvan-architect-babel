import React from 'react';

/** A brief, quiet route to the privacy notice for someone arriving at Babel. */
const PrivacyPeek: React.FC<{ href: string }> = ({ href }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    aria-label="Privacy policy"
    className="privacy-peek"
    data-babel-privacy-peek="true"
  >
    <span className="privacy-peek-label">Privacy</span>
  </a>
);

export default PrivacyPeek;
