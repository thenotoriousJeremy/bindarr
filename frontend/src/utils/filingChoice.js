// How the owner last filed their Unsorted cards: shown where each one goes, or
// all at once.
const KEY = 'bindarr_file_how';

export const lastFilingChoice = () => (localStorage.getItem(KEY) === 'all' ? 'all' : 'guided');
export const rememberFilingChoice = (how) => localStorage.setItem(KEY, how);
