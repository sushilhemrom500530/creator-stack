/** An address without its query string, which can hold secrets. */
export const pathOnly = (url = ''): string => url.split('?')[0];
