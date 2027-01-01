/** Matches user input literally, so a search box cannot run arbitrary (or very slow) patterns. */
export const containsText = (text: string) => ({ $regex: text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });
