export const X_MAX_LENGTH = 280;
const URL_LENGTH = 23;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const isSingleWidth = (point: number) => point <= 4351 || (point >= 8192 && point <= 8205) || (point >= 8208 && point <= 8223) || (point >= 8242 && point <= 8247);

/** Length as X counts it: every link is 23, an emoji is 2, and most non-Latin characters are 2. */
export function xTextLength(text: string): number {
  let length = 0;
  const rest = text.normalize('NFC').replace(/https?:\/\/\S+/gi, () => {
    length += URL_LENGTH;
    return '';
  });
  for (const { segment } of graphemes.segment(rest)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment) && !/^[\d#*©®]$/u.test(segment)) length += 2;
    else for (const char of segment) length += isSingleWidth(char.codePointAt(0)!) ? 1 : 2;
  }
  return length;
}
