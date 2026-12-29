const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** Converts spoken small numbers ("two", "twenty two") to digits so spoken arithmetic can be parsed. Limited vocabulary by design - not a general NLP number parser. */
export function wordsToDigits(text: string): string {
  let result = text;

  for (const [tenWord, tenVal] of Object.entries(TENS)) {
    for (const [oneWord, oneVal] of Object.entries(ONES)) {
      if (oneVal === 0 || oneVal >= 10) continue;
      const re = new RegExp(`\\b${tenWord}[\\s-]${oneWord}\\b`, "gi");
      result = result.replace(re, String(tenVal + oneVal));
    }
  }

  for (const [word, val] of Object.entries(TENS)) {
    result = result.replace(new RegExp(`\\b${word}\\b`, "gi"), String(val));
  }

  for (const [word, val] of Object.entries(ONES)) {
    result = result.replace(new RegExp(`\\b${word}\\b`, "gi"), String(val));
  }

  return result;
}
