import { useCallback, useEffect, useRef, useState } from "react";

export const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : "Something went wrong. Please try again.");

/**
 * Loads data for `key` and ignores answers that arrive after the key has changed.
 * The previous data stays available while the next is loading.
 */
export function useQuery<T>(key: string, load: () => Promise<T>) {
    const [state, setState] = useState<{ key: string | null; data?: T; error?: string }>({ key: null });
    const [version, setVersion] = useState(0);
    const latest = useRef(load);
    useEffect(() => { latest.current = load; });

    useEffect(() => {
        let current = true;
        latest.current().then(
            (data) => { if (current) setState({ key, data }); },
            (error) => { if (current) setState((previous) => ({ key, error: errorText(error), data: previous.key === key ? previous.data : undefined })); },
        );
        return () => { current = false; };
    }, [key, version]);

    const reload = useCallback(() => setVersion((v) => v + 1), []);
    return { data: state.data, error: state.key === key ? state.error : undefined, loading: state.key !== key, reload };
}
