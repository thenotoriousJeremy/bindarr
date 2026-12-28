import { useEffect, useState } from 'react';
import { getServerUrl } from '../apiBase';
import { fetchJson } from './request.js';

// Where links for others to open begin: the address the server says it has, else the one
// this app uses. In the phone apps the page's own address is the phone's.
export const originOf = (publicBaseUrl) => publicBaseUrl || getServerUrl() || window.location.origin;

export function useShareOrigin(on = true) {
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  useEffect(() => {
    if (!on) return undefined;
    let here = true;
    fetchJson('/api/settings')
      .then(({ data }) => { if (here) setPublicBaseUrl(data?.public_base_url || ''); })
      .catch(() => {});
    return () => { here = false; };
  }, [on]);
  return originOf(publicBaseUrl);
}
