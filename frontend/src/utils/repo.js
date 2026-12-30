// Where Bindarr lives, and how the app hands the user a prefilled issue.
//
// Prefilled, never submitted: these build a URL that opens GitHub's new-issue
// form with the boilerplate already typed in. The user still reads it and presses
// Submit themselves, which is the point — nothing leaves the browser until they
// decide it should.

export const REPO_URL = 'https://github.com/thenotoriousJeremy/bindarr';
// PRIVACY.md and TERMS.md, as website/build.mjs publishes them.
export const PRIVACY_URL = 'https://bindarr.dev/privacy/';
export const TERMS_URL = 'https://bindarr.dev/terms/';
// For what does not belong on a public page, such as a report about somebody.
export const CONTACT_EMAIL = 'support@bindarr.dev';

export const issueUrl = ({ labels = '', title = '', body = '' }) =>
  `${REPO_URL}/issues/new?labels=${encodeURIComponent(labels)}`
  + `&title=${encodeURIComponent(title)}`
  + `&body=${encodeURIComponent(body)}`;
