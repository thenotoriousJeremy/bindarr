// Test-only, never imported by the app: just enough of React's hooks to run a hook of the
// scanner under node:test with its effects, which server rendering never runs.
let current = null;

export function useState(initial) {
  const host = current;
  const i = host.at++;
  if (!(i in host.slots)) host.slots[i] = typeof initial === 'function' ? initial() : initial;
  return [host.slots[i], (next) => {
    host.slots[i] = typeof next === 'function' ? next(host.slots[i]) : next;
  }];
}

export function useRef(initial) {
  const [ref] = useState(() => ({ current: initial }));
  return ref;
}

export function useEffect(run, deps) {
  current.effects.push({ i: current.at++, run, deps });
}

// render() runs the hook once and then the effects whose dependencies changed, as a commit does.
export function mountHook(hook) {
  const host = { slots: {}, at: 0, effects: [], done: {} };
  return {
    render() {
      current = host;
      host.at = 0;
      host.effects = [];
      const result = hook();
      for (const { i, run, deps } of host.effects) {
        const last = host.done[i];
        if (last && deps && deps.every((d, n) => Object.is(d, last.deps[n]))) continue;
        last?.cleanup?.();
        host.done[i] = { deps, cleanup: run() };
      }
      return result;
    },
    unmount() {
      for (const { cleanup } of Object.values(host.done)) cleanup?.();
    },
  };
}
